// Synthetic accounts and a private Redis namespace. Never read the API .env.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { matchingConfig } from '../src/config/infrastructure.js';
import { ensureRepairIndexes } from '../src/config/repairIndexes.js';
import { createRedisConnection } from '../src/config/redis.js';
import { eventRoute, topics } from '../src/kafka/events.js';
import { createKafkaClient, ensureTopics } from '../src/kafka/client.js';
import { createMatchingConsumer } from '../src/kafka/matchingConsumer.js';
import { createEventProducer } from '../src/kafka/producer.js';
import Notification from '../src/models/Notification.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import Repair, { activeStatuses } from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import User from '../src/models/User.js';
import { createMechanicPresence, projectAssignment } from '../src/services/mechanicPresence.js';
import { matchRepair } from '../src/services/matchRepair.js';
import { publishNext } from '../src/services/outboxPublisher.js';
import { parseRepair, submitRepair } from '../src/services/repairRequest.js';

const uri = 'mongodb://127.0.0.1:27018/mechmitra_phase6_test?replicaSet=rs0&directConnection=true';
const id = () => new mongoose.Types.ObjectId().toString();
const secret = randomUUID();
process.env.ACCESS_TOKEN_SECRET = secret;
const input = {
  vehicleType: 'Bike', serviceType: 'Brake Problem', problem: 'Brake Problem', preference: 'Normal', position: [77, 28],
};

async function verifyPublication(redis, prefix, key, eventId) {
  const config = { ...matchingConfig({
    KAFKA_BROKERS: '127.0.0.1:19092', REDIS_URL: (process.argv.includes('--audit') ? 'redis://127.0.0.1:16389' : 'redis://127.0.0.1:16379'),
    MATCHING_GROUP_ID: 'assignment-smoke-' + randomUUID(),
  }), prefix };
  const kafka = createKafkaClient(config.kafka);
  const producer = createEventProducer(kafka);
  const admin = kafka.admin();
  let crash;
  const consumer = createMatchingConsumer(kafka, { redis, producer, config, onCrash(error) { crash = error; } });
  try {
    await admin.connect();
    await ensureTopics(admin, config.topics);
    await producer.connect();
    await consumer.start();
    for (let i = 0; i < 5; i++) {
      const outcome = await publishNext(producer);
      if (outcome === 'idle') break;
      assert.ok(['skipped', 'published'].includes(outcome), outcome);
    }
    assert.ok(await OutboxEvent.exists({ 'event.eventId': eventId, status: 'published' }));
    for (let i = 0; i < 150; i++) {
      if (crash) throw crash;
      if (await redis.hGet(key, 'availability') === 'busy') {
        console.log('Assignment published to Kafka and consumed into Redis.');
        return;
      }
      await delay(100);
    }
    assert.fail('Assignment did not reach Redis');
  } finally {
    await consumer.disconnect();
    await Promise.allSettled([admin.disconnect(), producer.disconnect()]);
  }
}

test('real HTTP assignment races and transactional rollback on a MongoDB replica set', async (t) => {
  const mechanics = Array.from({ length: 100 }, id);
  const customers = Array.from({ length: 10 }, id);
  const outsider = id();
  const accounts = [...mechanics, outsider, ...customers];
  const requests = [];
  const redis = createRedisConnection((process.argv.includes('--audit') ? 'redis://127.0.0.1:16389' : 'redis://127.0.0.1:16379'));
  const config = { heartbeatSeconds: 90, prefix: 'mechmitra:{phase6-' + randomUUID() + '}', radiusKm: 5, batchSize: 25 };
  const presence = createMechanicPresence(redis, config.heartbeatSeconds, config.prefix);
  app.locals.repairOptions = { dispatch: true, standalone: false, radiusKm: config.radiusKm };
  app.locals.infrastructure = { presence };

  // Hold the actual HTTP requests until every contender has arrived at the
  // server. No timing assumptions about token creation or connection setup.
  let gate;
  const server = createServer(async (req, res) => {
    if (gate) {
      const current = gate;
      if (++current.arrived === current.size) current.open();
      await current.ready;
    }
    app(req, res);
  });
  async function race(calls) {
    gate = { arrived: 0, size: calls.length };
    gate.ready = new Promise((resolve) => { gate.open = resolve; });
    const timer = setTimeout(() => { gate.timedOut = true; gate.open(); }, 15000);
    try {
      const results = await Promise.all(calls.map((send) => send()));
      assert.ok(!gate.timedOut, 'HTTP contenders did not arrive together');
      assert.equal(gate.arrived, calls.length);
      return results;
    } finally {
      clearTimeout(timer);
      gate = null;
    }
  }
  t.after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    if (!redis.isOpen) await redis.connect();
    if (redis.isReady) await redis.unlink([
      config.prefix + ':geo', config.prefix + ':expires', ...mechanics.map((m) => config.prefix + ':mechanic:' + m),
    ]);
    if (redis.isOpen) await redis.close();
    if (mongoose.connection.readyState === 1) {
      await OutboxEvent.deleteMany({ 'event.aggregateId': { $in: requests } });
      await RequestOffer.deleteMany({ requestId: { $in: requests } });
      await Repair.deleteMany({ _id: { $in: requests } });
      await Notification.deleteMany({ userId: { $in: accounts } });
      await User.deleteMany({ _id: { $in: accounts } });
    }
    await mongoose.disconnect();
  });

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await ensureRepairIndexes();
  assert.equal(await OutboxEvent.countDocuments(), 0, 'Only run on an empty isolated test outbox');
  await User.init();
  await redis.connect();
  await User.insertMany(accounts.map((_id) => ({
    _id, name: 'Assignment test', email: _id + '@example.invalid', passwordHash: 'unusable', emailVerified: true,
    mechanicProfile: customers.includes(_id) ? undefined : {
      vehicleTypes: ['Bike'], serviceTypes: ['Brake Problem'], serviceArea: 'Test',
    },
  })));
  const online = (m) => presence.update(m, 'owner-' + m,
    { longitude: 77.01, latitude: 28, timestamp: Date.now(), accuracy: 10 }, { online: true });
  for (let start = 0; start < mechanics.length; start += 25) {
    const group = await Promise.all(mechanics.slice(start, start + 25).map(online));
    assert.ok(group.every((r) => r.availability === 'available'));
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const tokens = new Map(accounts.map((subject) => [subject, jwt.sign({ tokenUse: 'access' }, secret, {
    algorithm: 'HS256', issuer: 'mechmitra-api', audience: 'mechmitra-client', subject, expiresIn: 300,
  })]));
  async function post(subject, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (subject) headers.Authorization = 'Bearer ' + tokens.get(subject);
    const response = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  async function dashboard(subject) {
    const response = await fetch(base + '/repairs/dashboard', {
      headers: { Authorization: 'Bearer ' + tokens.get(subject) },
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const accept = (m, r, body) => post(m, '/v1/requests/' + r + '/accept', body);
  const cancel = (customer, r) => post(customer, '/repairs/' + r + '/cancel', {});
  const reservation = async (m) => (await User.findById(m).select('activeRequestId').lean()).activeRequestId?.toString();
  const events = (r) => OutboxEvent.find({ 'event.aggregateId': r, 'event.eventType': 'REQUEST_ASSIGNED' }).lean();

  const { id: requestId } = await submitRepair(customers[0], parseRepair(input, randomUUID()));
  requests.push(requestId);
  const { event } = await OutboxEvent.findOne({ 'event.aggregateId': requestId }).lean();
  await matchRepair(event, redis, config, async () => {});
  const offered = await RequestOffer.find({ requestId }).lean();
  assert.equal(offered.length, 100);
  const offerIds = new Map(offered.map((row) => [String(row.mechanicId), String(row._id)]));
  const [card] = (await dashboard(mechanics[0])).incoming;
  assert.equal(card._id, requestId);
  assert.equal(card.offerId, offerIds.get(mechanics[0]));
  // Neither a Kafka connection nor a Redis read is available to the endpoint.
  await redis.close();
  const raceResults = await race(mechanics.map((m) => () => accept(m, requestId, { offerId: offerIds.get(m) })));
  const winners = raceResults.filter((r) => r.status === 200);
  const conflicts = raceResults.filter((r) => r.status === 409);
  console.log('100 simultaneous mechanics:', winners.length, 'HTTP 200,', conflicts.length, 'HTTP 409');
  assert.equal(winners.length, 1, JSON.stringify(raceResults.slice(0, 3)));
  assert.equal(conflicts.length, 99);
  const result = winners[0].body;
  const winner = mechanics[raceResults.indexOf(winners[0])];
  assert.equal(result.assignedMechanicId, winner);
  assert.equal(result.status, 'ASSIGNED');
  assert.equal(result.replayed, false);
  const job = await Repair.findById(requestId).lean();
  assert.equal(String(job.mechanic), winner);
  assert.equal(String(job.assignedMechanicId), winner);
  assert.equal(job.status, 'accepted');
  assert.equal(job.version, 2);
  assert.equal(job.assignedAt.toISOString(), result.assignedAt);
  assert.equal(await User.countDocuments({ activeRequestId: requestId }), 1);
  assert.equal(await reservation(winner), requestId);
  assert.equal(await RequestOffer.countDocuments({ requestId, status: 'accepted' }), 1);
  const assigned = await events(requestId);
  assert.equal(assigned.length, 1);
  const assignedEvent = assigned[0].event;
  assert.deepEqual(eventRoute(assignedEvent), { topic: topics.requests, key: requestId });
  assert.deepEqual(assignedEvent.payload, { requestId, mechanicId: winner });
  assert.equal(assignedEvent.aggregateVersion, 2);
  assert.equal(assignedEvent.correlationId, event.correlationId);
  assert.equal(assigned[0].status, 'pending');
  const repeats = await race(Array.from({ length: 10 }, () => () => accept(winner, requestId)));
  assert.ok(repeats.every((r) => r.status === 200 && r.body.replayed && r.body.assignedAt === result.assignedAt));
  assert.equal((await events(requestId)).length, 1);
  assert.equal((await cancel(customers[0], requestId)).status, 409);
  assert.equal(await reservation(winner), requestId);

  await redis.connect();
  // The dashboard must already reflect the assignment before Kafka catches up.
  assert.equal((await dashboard(winner)).active._id, requestId);
  assert.deepEqual((await dashboard(mechanics.find((m) => m !== winner))).incoming, []);
  const key = config.prefix + ':mechanic:' + winner;
  if (process.argv.includes('--kafka')) await verifyPublication(redis, config.prefix, key, assignedEvent.eventId);
  else await projectAssignment(assignedEvent, redis, config);
  const revision = await redis.hGet(key, 'revision');
  assert.equal(await redis.hGet(key, 'availability'), 'busy');
  assert.equal(await redis.zScore(config.prefix + ':geo', winner), null);
  await projectAssignment(assignedEvent, redis, config);
  assert.equal(await redis.hGet(key, 'revision'), revision);
  const status = (value, body = {}) => post(winner, '/repairs/' + requestId + '/status', { status: value, ...body });
  for (const step of ['on_the_way', 'arrived', 'repairing']) assert.equal((await status(step)).status, 204);
  const bill = { payment: 'Cash', amountPaise: 15000 };
  const cannotRelease = t.mock.method(User, 'updateOne', async () => ({ modifiedCount: 0 }));
  assert.equal((await status('completed', bill)).status, 409);
  cannotRelease.mock.restore();
  assert.equal((await Repair.findById(requestId)).status, 'repairing');
  assert.equal(await reservation(winner), requestId);
  assert.equal((await status('completed', bill)).status, 204);
  assert.equal(await reservation(winner), undefined);
  assert.equal((await online(winner)).availability, 'available');
  await projectAssignment(assignedEvent, redis, config);
  assert.equal(await redis.hGet(key, 'availability'), 'available');
  console.log('One durable winner, one accepted offer, one event, ten safe replays and successful reservation release.');

  async function fixture(index, m, patch = {}, offerPatch = {}) {
    const r = id();
    requests.push(r);
    const expiresAt = new Date(Date.now() + 600000);
    await Repair.create({
      ...input, _id: r, customer: customers[index], matchedAt: new Date(), offerCount: 1, expiresAt, ...patch,
    });
    await RequestOffer.create({ requestId: r, mechanicId: m, expiresAt, requestVersion: 1, ...offerPatch });
    return r;
  }

  const x = await fixture(1, winner);
  const y = await fixture(2, winner);
  const dual = await race([() => accept(winner, x), () => accept(winner, y)]);
  assert.deepEqual(dual.map((r) => r.status).sort(), [200, 409]);
  const won = dual.find((r) => r.status === 200).body.requestId;
  assert.equal(await reservation(winner), won);
  assert.equal(await Repair.countDocuments({ mechanic: winner, status: { $in: activeStatuses } }), 1);
  assert.equal((await events(x)).length + (await events(y)).length, 1);
  assert.equal((await status('completed', bill)).status, 409);
  assert.equal(await reservation(winner), won);
  assert.equal((await cancel(won === x ? customers[2] : customers[1], won === x ? y : x)).status, 204);
  assert.equal(await reservation(winner), won);
  console.log('One mechanic, two simultaneous requests: one HTTP 200, one HTTP 409 and one active reservation.');

  const [m, other] = mechanics.filter((item) => item !== winner);
  const rollback = await fixture(3, m);
  assert.equal((await accept(null, rollback)).status, 401);
  assert.equal((await accept(customers[3], rollback)).status, 403);
  assert.equal((await accept(outsider, rollback)).status, 403);
  assert.equal((await accept(m, id())).status, 404);
  assert.equal((await accept(m, rollback, { mechanicId: other })).status, 400);
  assert.equal((await accept(m, rollback, { offerId: offerIds.get(other) })).status, 403);
  await User.updateOne({ _id: m }, { $set: { emailVerified: false } });
  assert.equal((await accept(m, rollback)).status, 403);
  await User.updateOne({ _id: m }, { $set: { emailVerified: true, 'mechanicProfile.serviceTypes': ['Battery Issue'] } });
  assert.equal((await accept(m, rollback)).status, 403);
  await User.updateOne({ _id: m }, { $set: { 'mechanicProfile.serviceTypes': ['Brake Problem'] } });
  await User.updateOne({ _id: m }, { $set: { onlineUntil: new Date(0) } });
  assert.equal((await accept(m, rollback)).status, 409);
  await presence.offline(m, 'owner-' + m);
  assert.equal((await accept(m, rollback)).status, 409);
  await online(m);
  const create = OutboxEvent.create.bind(OutboxEvent);
  const fault = t.mock.method(OutboxEvent, 'create', async (...args) => {
    await create(...args);
    throw new Error('Simulated transaction failure');
  });
  assert.equal((await accept(m, rollback)).status, 503);
  fault.mock.restore();
  assert.equal(await reservation(m), undefined);
  assert.equal((await events(rollback)).length, 0);
  assert.equal((await RequestOffer.findOne({ requestId: rollback })).status, 'pending');
  assert.equal((await Repair.findById(rollback)).status, 'requested');
  const retry = await fixture(8, other);
  let attempts = 0;
  const transient = t.mock.method(OutboxEvent, 'create', async (...args) => {
    const inserted = await create(...args);
    if (++attempts === 1) {
      const error = new mongoose.mongo.MongoServerError({ message: 'Simulated write conflict', code: 112 });
      error.addErrorLabel('TransientTransactionError');
      throw error;
    }
    return inserted;
  });
  assert.equal((await accept(other, retry)).status, 200);
  transient.mock.restore();
  assert.equal(attempts, 2);
  assert.equal((await events(retry)).length, 1);
  assert.equal(await reservation(other), retry);
  console.log('Transient transaction error retried once with one durable assignment event.');
  for (const r of [
    await fixture(4, m, { expiresAt: new Date(0) }), await fixture(5, m, {}, { expiresAt: new Date(0) }),
    await fixture(6, m, {}, { status: 'declined' }), await fixture(7, m, { version: 2 }),
  ]) {
    assert.equal((await accept(m, r)).status, 409);
    assert.equal(await reservation(m), undefined);
    assert.equal((await events(r)).length, 0);
  }
  const compete = await race([() => accept(m, rollback), () => cancel(customers[3], rollback)]);
  assert.deepEqual(compete.map((r) => r.status).sort(), [compete[0].status === 200 ? 200 : 204, 409]);
  const accepted = compete[0].status === 200;
  assert.equal(await reservation(m), accepted ? rollback : undefined);
  assert.equal((await events(rollback)).length, accepted ? 1 : 0);
  assert.equal((await Repair.findById(rollback)).status, accepted ? 'accepted' : 'cancelled');
  const contender = mechanics.find((item) => ![m, other, winner].includes(item));
  const contest = await fixture(9, contender);
  const personal = await RequestOffer.findOne({ requestId: contest });
  const response = await race([
    () => accept(contender, contest, { offerId: personal.id }),
    () => post(contender, '/repairs/' + contest + '/decline', { offerId: personal.id }),
  ]);
  const assignedFirst = response[0].status === 200;
  assert.deepEqual(response.map((r) => r.status), assignedFirst ? [200, 409] : [409, 204]);
  assert.equal((await RequestOffer.findById(personal.id)).status, assignedFirst ? 'accepted' : 'declined');
  assert.equal(await reservation(contender), assignedFirst ? contest : undefined);
  assert.equal((await events(contest)).length, assignedFirst ? 1 : 0);
  console.log('Verified dashboard recovery, rollback, eligibility, expiry and concurrent cancellation and decline.');
});
