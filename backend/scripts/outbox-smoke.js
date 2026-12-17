// Dedicated test database and Kafka port. Never load credentials from .env.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { ensureRepairIndexes } from '../src/config/repairIndexes.js';
import { createKafkaClient, ensureTopics } from '../src/kafka/client.js';
import { decodeEvent, topics } from '../src/kafka/events.js';
import { createEventProducer } from '../src/kafka/producer.js';
import User from '../src/models/User.js';
import Repair from '../src/models/Repair.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import { claimNext, publishNext, settleClaim } from '../src/services/outboxPublisher.js';

const uri = 'mongodb://127.0.0.1:27018/mechmitra_phase3_test?replicaSet=rs0&directConnection=true';
const broker = '127.0.0.1:19092';
const secret = randomUUID();
process.env.ACCESS_TOKEN_SECRET = secret;

test('repair creation, rollback, racing submissions, lease recovery and acknowledged Kafka delivery', async (t) => {
  const server = createServer(app);
  const ids = Array.from({ length: 4 }, () => new mongoose.Types.ObjectId().toString());
  const [customer, other, mechanic, unverified] = ids;
  const kafka = createKafkaClient({ clientId: 'outbox-smoke', brokers: [broker] });
  const admin = kafka.admin();
  const consumer = kafka.consumer({ groupId: 'outbox-smoke-' + randomUUID(), allowAutoTopicCreation: false });
  const producer = createEventProducer(kafka);

  t.after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await Promise.allSettled([producer.disconnect(), consumer.disconnect(), admin.disconnect()]);
    if (mongoose.connection.readyState === 1) {
      const repairs = await Repair.find({ customer: { $in: ids } }).select('_id').lean();
      await OutboxEvent.deleteMany({ 'event.aggregateId': { $in: repairs.map((r) => String(r._id)) } });
      await Repair.deleteMany({ customer: { $in: ids } });
      await User.deleteMany({ _id: { $in: ids } });
    }
    await mongoose.disconnect();
  });

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await ensureRepairIndexes();
  await ensureRepairIndexes();
  assert.equal(await OutboxEvent.countDocuments(), 0, 'The isolated test outbox must start empty.');
  assert.ok((await Repair.listIndexes()).some((i) => i.unique && i.key.idempotencyKey === 1));
  for (const _id of ids) {
    await User.create({
      _id, name: 'Test user', passwordHash: 'unusable', email: _id + '@example.invalid',
      emailVerified: _id !== unverified,
      mechanicProfile: _id === mechanic ? { serviceArea: 'Test', vehicleTypes: ['Bike'] } : undefined,
    });
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/repairs';
  const body = {
    vehicleType: 'Bike', problem: 'Tyre Puncture', serviceType: 'Tyre Puncture',
    preference: 'Normal', position: [77.2, 28.6], photos: [],
  };
  const key = randomUUID();
  async function api(subject, idempotencyKey, payload = body, path = '', method = 'POST') {
    const headers = { 'Content-Type': 'application/json' };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    if (subject) {
      const token = jwt.sign({ tokenUse: 'access' }, secret, {
        algorithm: 'HS256', issuer: 'mechmitra-api', audience: 'mechmitra-client', expiresIn: 120, subject,
      });
      headers.Authorization = 'Bearer ' + token;
    }
    const response = await fetch(url + path, { headers, method, body: method === 'GET' ? undefined : JSON.stringify(payload) });
    return {
      status: response.status, replay: response.headers.get('Idempotency-Replayed'),
      data: response.status === 204 ? null : await response.json(),
    };
  }

  assert.equal((await api(null, key)).status, 401);
  assert.equal((await api(mechanic, key)).status, 403);
  assert.equal((await api(unverified, key)).status, 403);
  assert.equal((await api(customer)).status, 400);
  assert.equal((await api(customer, key, { ...body, customer: other })).status, 400);
  assert.equal((await api(customer, key, { ...body, position: [12, 95] })).status, 400);
  app.locals.repairOptions = { standalone: true };
  assert.equal((await api(customer, key)).status, 503);
  assert.equal((await api(customer, null, null, '/mine', 'GET')).data.transactionalRepairs, false);
  app.locals.repairOptions = { standalone: false };

  const original = OutboxEvent.create.bind(OutboxEvent);
  const injected = t.mock.method(OutboxEvent, 'create', async (...args) => {
    await original(...args);
    throw new Error('Simulated failure before commit');
  });
  assert.equal((await api(customer, key)).status, 503);
  injected.mock.restore();
  assert.equal(await Repair.countDocuments({ customer }), 0);
  assert.equal(await OutboxEvent.countDocuments(), 0);

  const results = await Promise.all(Array.from({ length: 8 }, () => api(customer, key)));
  assert.deepEqual(results.map((r) => r.status), Array(8).fill(201));
  assert.equal(new Set(results.map((r) => r.data.id)).size, 1);
  assert.equal(results.filter((r) => r.replay === 'true').length, 7);
  assert.equal(await Repair.countDocuments({ customer }), 1);
  assert.equal(await OutboxEvent.countDocuments(), 1);
  const id = results[0].data.id;
  assert.equal((await api(customer, key, { ...body, preference: 'Urgent' })).status, 409);
  assert.equal((await api(customer, randomUUID())).status, 409);
  const repair = await Repair.findById(id).select('+location').lean();
  assert.deepEqual(repair.location, { type: 'Point', coordinates: body.position });
  assert.equal(repair.status, 'requested');
  assert.equal(repair.version, 1);
  assert.ok(repair.expiresAt > new Date());
  const mine = async () => (await api(customer, null, null, '/mine', 'GET')).data.job;
  const job = await mine();
  assert.equal(job.dispatchStatus, 'SEARCHING');
  assert.deepEqual(job.position, body.position);
  for (const field of ['idempotencyKey', 'requestHash', 'location']) assert.equal(field in job, false);
  const row = await OutboxEvent.findOne().lean();
  assert.equal(row.event.eventType, 'REQUEST_CREATED');
  assert.equal(row.event.aggregateId, id);
  assert.deepEqual(row.event.payload, { requestId: id });
  await assert.rejects(OutboxEvent.create({ event: row.event }), { code: 11000 });
  console.log('Verified auth, rollback, eight concurrent requests, GeoJSON and private fields.');

  const claims = await Promise.all([claimNext(60000), claimNext(60000)]);
  assert.equal(claims.filter(Boolean).length, 1);
  const abandoned = claims.find(Boolean);
  assert.equal(await claimNext(60000), null);
  await OutboxEvent.updateOne({ _id: row._id }, { $set: { leaseUntil: new Date(0) } });
  const replacement = await claimNext(60000);
  assert.notEqual(replacement.leaseToken, abandoned.leaseToken);
  assert.equal(await settleClaim(abandoned, true), false);
  assert.equal(await settleClaim(replacement, false), true);
  const read = () => OutboxEvent.findById(row._id).lean();
  assert.equal(await claimNext(60000), null);
  const due = () => OutboxEvent.updateOne({ _id: row._id }, { $set: { nextAttemptAt: new Date(0) } });
  await due();
  let attempted;
  const failure = publishNext({ async publish(event) {
    attempted = event;
    await delay(1200);
    throw new Error('Simulated Kafka outage');
  } }, { leaseMs: 600 });
  await delay(900);
  assert.deepEqual(attempted, row.event);
  assert.equal(await claimNext(60000), null, 'Slow delivery must renew its lease');
  assert.equal(await failure, 'retry');
  const failed = await read();
  assert.equal(failed.status, 'pending');
  assert.equal(failed.publishedAt, undefined);
  assert.equal(failed.attempts, 3);
  assert.ok(failed.nextAttemptAt > new Date());
  console.log('Verified exclusive claims, expired lease recovery, stale owner rejection and durable retries.');

  await admin.connect();
  await ensureTopics(admin, { partitions: 3, replicationFactor: 1, minISR: 1 });
  await consumer.connect();
  await consumer.subscribe({ topic: topics.requests, fromBeginning: true });
  let received;
  await consumer.run({ eachMessage: async ({ topic, message }) => {
    const event = decodeEvent(topic, message);
    if (event.eventId === row.event.eventId) received = { key: message.key.toString(), event };
  } });
  await due();
  await promisify(execFile)(process.execPath, ['src/workers/outbox.js', '--once'], {
    env: {
      ...process.env, NODE_ENV: 'test', DOTENV_CONFIG_PATH: '.no-outbox-test-env',
      MONGODB_URI: uri, KAFKA_BROKERS: broker, KAFKA_SSL: 'false',
      KAFKA_SASL_MECHANISM: '', KAFKA_SASL_USERNAME: '', KAFKA_SASL_PASSWORD: '',
      KAFKA_REPLICATION_FACTOR: '1', KAFKA_MIN_IN_SYNC_REPLICAS: '1',
    }, timeout: 45000, windowsHide: true,
  });
  for (let i = 0; i < 100 && !received; i++) await delay(100);
  assert.deepEqual(received, { key: id, event: row.event });
  const published = await read();
  assert.equal(published.status, 'published');
  assert.ok(published.publishedAt);
  assert.equal(await claimNext(60000), null);
  console.log('Independent worker published the unchanged event to Kafka with the request ID key.');

  assert.equal((await api(other, key)).status, 201);
  assert.equal((await api(other, null, {}, '/' + id + '/cancel')).status, 409);
  assert.equal((await api(customer, null, {}, '/' + id + '/cancel')).status, 204);
  assert.equal((await mine()).dispatchStatus, 'CANCELLED');
  assert.equal((await Repair.findById(id).select('+location').lean()).location, undefined);
  assert.equal((await api(customer, key)).data.id, id);
  const created = await api(customer, randomUUID());
  assert.equal(created.status, 201);
  await Repair.updateOne({ _id: created.data.id }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await mine()).dispatchStatus, 'EXPIRED');
  assert.equal((await api(customer, randomUUID())).status, 201);
  assert.equal((await Repair.findById(created.data.id)).status, 'expired');

  // Keep a real broker ack outstanding and verify publication is still pending.
  await producer.connect();
  const result = await publishNext({ async publish(event) {
    const inFlight = await OutboxEvent.findOne({ 'event.eventId': event.eventId }).lean();
    assert.equal(inFlight.status, 'publishing');
    assert.equal(inFlight.publishedAt, undefined);
    return producer.publish(event);
  } });
  assert.equal(result, 'published');
});
