// Synthetic fixtures, a dedicated replica-set database, Redis namespace and loopback broker.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createAdapter } from '@socket.io/redis-adapter';
import { io as client } from 'socket.io-client';
import app from '../src/app.js';
import { withTransaction } from '../src/config/database.js';
import { matchingConfig } from '../src/config/infrastructure.js';
import { createRedisConnection } from '../src/config/redis.js';
import { ensureRepairIndexes } from '../src/config/repairIndexes.js';
import { attachSocketServer } from '../src/config/socket.js';
import { createKafkaClient, ensureTopics } from '../src/kafka/client.js';
import { createMatchingConsumer } from '../src/kafka/matchingConsumer.js';
import { createEventProducer } from '../src/kafka/producer.js';
import Notification from '../src/models/Notification.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import Repair from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import User from '../src/models/User.js';
import { acceptRequest } from '../src/services/assignment.js';
import { matchRepair } from '../src/services/matchRepair.js';
import { createMechanicPresence } from '../src/services/mechanicPresence.js';
import { publishNext } from '../src/services/outboxPublisher.js';
import { dueSearches, expireBatch, expireSearch } from '../src/services/repairExpiry.js';
import { parseRepair, submitRepair } from '../src/services/repairRequest.js';
import { watchOffers } from '../../frontend/src/repairs/offerInbox.js';
import { watchRepairState } from '../../frontend/src/repairs/repairSync.js';

const uri = 'mongodb://127.0.0.1:27018/mechmitra_phase7_test?replicaSet=rs0&directConnection=true';
const origin = 'http://localhost:5173';
const id = () => new mongoose.Types.ObjectId().toString();
const prefix = 'mechmitra:{sync-' + randomUUID() + '}';
const config = { ...matchingConfig({
  REDIS_URL: (process.argv.includes('--audit') ? 'redis://127.0.0.1:16389/14' : 'redis://127.0.0.1:16379/14'), KAFKA_BROKERS: '127.0.0.1:19092',
  MATCHING_GROUP_ID: 'sync-test-' + randomUUID(), MATCHING_BATCH_SIZE: '2', SOCKET_REDIS_KEY: 'sync-' + randomUUID(),
}), prefix };
process.env.ACCESS_TOKEN_SECRET = randomUUID();
const fields = () => parseRepair({
  vehicleType: 'Bike', serviceType: 'Brake Problem', problem: 'Brake Problem', preference: 'Normal', position: [77, 28],
}, randomUUID());

test('real assignment and expiry fanout, delayed GPS, recovery and competing transactions', async (t) => {
  const customers = Array.from({ length: 7 }, id);
  const mechanics = Array.from({ length: 5 }, id);
  const [owner, expiring] = customers;
  const [winner, loser, second, third, missed] = mechanics;
  const outsider = id();
  const ids = [...customers, ...mechanics, outsider];
  const requests = [];
  const redis = createRedisConnection(config.redisUrl);
  const presence = createMechanicPresence(redis, 90, prefix);
  const kafka = createKafkaClient(config.kafka);
  const producer = createEventProducer(kafka);
  const admin = kafka.admin();
  let crash;
  const worker = createMatchingConsumer(kafka, { config, redis, producer, onCrash(error) { crash = error; } });
  const servers = [];
  const sockets = [];
  const packets = new Map(ids.map((member) => [member, []]));
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await worker.disconnect();
    await Promise.allSettled([producer.disconnect(), admin.disconnect()]);
    for (const { io, sub } of servers) {
      await io.close();
      if (sub.isOpen) await sub.close();
    }
    if (redis.isReady) await redis.unlink([prefix + ':geo', prefix + ':expires',
      ...mechanics.map((m) => prefix + ':mechanic:' + m)]);
    if (redis.isOpen) await redis.close();
    if (mongoose.connection.readyState === 1) {
      await Notification.deleteMany({ userId: { $in: ids } });
      await RequestOffer.deleteMany({ requestId: { $in: requests } });
      await OutboxEvent.deleteMany({ 'event.aggregateId': { $in: requests } });
      await Repair.deleteMany({ _id: { $in: requests } });
      await User.deleteMany({ _id: { $in: ids } });
    }
    await mongoose.disconnect();
  });

  async function until(check, reason) {
    for (let i = 0; i < 150; i++) {
      if (crash) throw crash;
      if (await check()) return;
      await sleep(100);
    }
    assert.fail(reason);
  }
  const token = (subject) => jwt.sign({ tokenUse: 'access' }, process.env.ACCESS_TOKEN_SECRET, {
    algorithm: 'HS256', issuer: 'mechmitra-api', audience: 'mechmitra-client', subject, expiresIn: 300,
  });
  async function read(member) {
    const path = customers.includes(member) ? 'mine' : 'dashboard';
    const res = await fetch(servers[0].url + '/api/repairs/' + path, {
      headers: { Authorization: 'Bearer ' + token(member) },
    });
    assert.equal(res.status, 200);
    return res.json();
  }
  async function connect(member, index, recover) {
    const socket = client(servers[index].url, {
      autoConnect: false, forceNew: true, reconnection: false, transports: ['websocket'],
      extraHeaders: { Origin: origin }, auth: { token: token(member), userId: owner },
    });
    sockets.push(socket);
    t.after(watchRepairState(socket, (action, packet) => packets.get(member).push({ action, packet })));
    if (recover) t.after(watchOffers(socket, recover));
    socket.connect();
    await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    return socket;
  }
  const fix = () => ({ longitude: 77.01, latitude: 28, timestamp: Date.now(), accuracy: 10 });
  async function submit(customer) {
    const { id: requestId } = await submitRepair(customer, fields());
    requests.push(requestId);
    const { event } = await OutboxEvent.findOne({ 'event.aggregateId': requestId }).lean();
    await matchRepair(event, redis, config, async () => {});
    return requestId;
  }
  const outbox = (requestId, type) => OutboxEvent.findOne({ 'event.eventId': 'request-' + type + ':' + requestId }).lean();
  async function drain() {
    for (let i = 0; i < 30; i++) {
      const result = await publishNext(producer);
      if (result === 'idle') return;
      assert.ok(['skipped', 'published'].includes(result), result);
    }
    assert.fail('Outbox did not drain');
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await ensureRepairIndexes();
  assert.equal(await OutboxEvent.countDocuments(), 0, 'Only use an empty Phase 7 test outbox');
  await User.insertMany(ids.map((_id) => ({
    _id, email: _id + '@example.invalid', passwordHash: 'unused', name: 'Example', emailVerified: true,
    mobileNumber: '9000011111', mechanicProfile: customers.includes(_id) ? undefined
      : { serviceArea: 'Test', vehicleTypes: ['Bike'] },
  })));
  await redis.connect();
  await admin.connect();
  await ensureTopics(admin, config.topics);
  app.locals.repairOptions = { dispatch: true, standalone: false, radiusKm: 5 };
  app.locals.infrastructure = { presence };
  for (let i = 0; i < 2; i++) {
    const sub = createRedisConnection(config.redisUrl, { subscriber: true });
    await sub.connect();
    const server = createServer(app);
    const io = attachSocketServer(server, origin, presence, createAdapter(redis, sub, { key: config.socketKey }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push({ io, sub, url: 'http://127.0.0.1:' + server.address().port });
  }
  await producer.connect();
  await worker.start();
  await Promise.all(mechanics.map((m) => presence.update(m, m, fix(), { online: true })));
  for (const [index, member] of [owner, winner, loser, second, third, expiring, outsider].entries()) {
    await connect(member, index % 2);
  }
  const assigned = await submit(owner);
  const original = await Repair.findById(assigned).lean();
  assert.equal(original.expiresAt - original.createdAt, 120000);
  assert.equal(await RequestOffer.countDocuments({ requestId: assigned }), 5);
  assert.equal((await read(loser)).incoming[0]._id, assigned);

  // Hold a real location update after its database checks and before its GEO write.
  let signal, resume;
  const pending = new Promise((resolve) => { signal = resolve; });
  const paused = new Promise((resolve) => { resume = resolve; });
  const slow = createMechanicPresence({
    hGetAll: (key) => redis.hGetAll(key),
    async eval(...args) { signal(); await paused; return redis.eval(...args); },
  }, 90, prefix);
  const late = slow.update(winner, winner, fix());
  await Promise.race([pending, late.then(() => assert.fail('Location was not queued'))]);
  try {
    const result = await acceptRequest(winner, { requestId: assigned });
    assert.equal(result.version, 2);
    await drain();
    await until(async () => (await outbox(assigned, 'assigned'))?.synchronizedAt, 'Assignment delivery timed out');
  } finally {
    resume();
  }
  assert.equal((await late).code, 'CONFLICT');
  assert.equal((await presence.update(winner, winner, fix())).availability, 'busy');
  assert.equal(await redis.zScore(prefix + ':geo', winner), null);
  const base = { requestId: assigned, requestVersion: 2, eventId: 'request-assigned:' + assigned };
  await until(() => packets.get(third).length && packets.get(owner).length, 'Missing assignment');
  assert.deepEqual(packets.get(owner), [{ action: 'repair:assigned',
    packet: { ...base, mechanic: { _id: winner, name: 'Example', mobileNumber: '9000011111' } } }]);
  assert.deepEqual(packets.get(winner), [{ action: 'repair:confirmed', packet: base }]);
  for (const m of [loser, second, third]) {
    assert.deepEqual(packets.get(m), [{ action: 'repair:unavailable', packet: base }]);
    assert.equal((await read(m)).incoming.length, 0);
  }
  assert.equal((await read(owner)).job.mechanic._id, winner);
  assert.equal((await read(winner)).active._id, assigned);
  let recovered;
  await connect(missed, 1, async () => { recovered = await read(missed); });
  await until(() => recovered, 'Reconnect did not reload the dashboard');
  assert.deepEqual(recovered.incoming, []);
  console.log('Verified two servers, private assignment, confirmed winner, all offer pages, late GPS and reconnect.');

  const expired = await submit(expiring);
  const elapsed = (requestId) => Repair.updateOne({ _id: requestId }, { $set: { expiresAt: new Date(0) } });
  await elapsed(expired);
  const plan = await dueSearches(new Date(), 5).explain('executionStats');
  assert.ok(JSON.stringify(plan.queryPlanner.winningPlan).includes('IXSCAN'));
  const fault = t.mock.method(OutboxEvent, 'create', async () => { throw new Error('Injected failure'); });
  await assert.rejects(expireBatch(10), /Injected failure/);
  fault.mock.restore();
  assert.equal((await Repair.findById(expired)).status, 'requested');
  assert.equal(await outbox(expired, 'expired'), null);
  const passes = await Promise.all([expireBatch(10), expireBatch(10)]);
  assert.equal(passes[0].expired + passes[1].expired, 1);
  const row = await outbox(expired, 'expired');
  assert.equal(row.event.correlationId, (await outbox(expired, 'created')).event.correlationId);
  assert.equal(row.event.aggregateVersion, 2);
  assert.deepEqual(row.event.payload, { requestId: expired });
  assert.equal((await Repair.findById(expired)).status, 'expired');
  assert.equal(await Repair.countDocuments({ _id: expired, position: { $exists: true } }), 0);
  await drain();
  await until(async () => (await outbox(expired, 'expired'))?.synchronizedAt, 'Expiry delivery timed out');
  const expiry = { action: 'repair:expired', packet: {
    eventId: 'request-expired:' + expired, requestId: expired, requestVersion: 2,
  } };
  for (const member of [expiring, loser, second, third, missed]) {
    await until(() => packets.get(member).at(-1)?.action === 'repair:expired', 'Missing expiry');
    assert.deepEqual(packets.get(member).at(-1), expiry);
  }
  assert.equal((await read(expiring)).job.dispatchStatus, 'EXPIRED');
  assert.deepEqual(packets.get(outsider), []);
  assert.equal(packets.get(winner).length, 1);
  console.log('Indexed expiry, rollback, two expiry workers, retained business record and private expiry packets passed.');

  const sent = () => ids.map((member) => packets.get(member).length);
  const before = sent();
  const originalAssignment = (await outbox(assigned, 'assigned')).event;
  for (const e of [originalAssignment, row.event]) {
    await producer.publish(e);
    await producer.publish({ ...e, aggregateVersion: e.aggregateVersion + 1 });
  }
  // Wait for the consumer to cross the replay offsets, including different partitions.
  await until(async () => {
    const topic = 'mechmitra.requests.v1';
    const high = await admin.fetchTopicOffsets(topic);
    const [offsets] = await admin.fetchOffsets({ groupId: config.groupId, topics: [topic] });
    return high.every(({ partition, offset }) => offset === '0' || offsets.partitions
      .some((p) => p.partition === partition && p.offset === offset));
  }, 'Replay offsets not committed');
  assert.deepEqual(sent(), before);
  assert.equal(await Notification.countDocuments({ userId: { $in: ids } }), 3);
  console.log('Duplicate and incorrect-version Kafka events produced no extra packets or inbox entries.');

  const replaced = await submit(customers[2]);
  await elapsed(replaced);
  const replacement = await submit(customers[2]);
  assert.equal((await outbox(replaced, 'expired')).event.aggregateVersion, 2);
  assert.equal((await Repair.findById(replacement)).status, 'requested');
  await elapsed(replacement);
  const { stdout } = await promisify(execFile)(process.execPath, ['src/workers/expiry.js', '--once'], {
    windowsHide: true, timeout: 30000, env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: uri,
      DOTENV_CONFIG_PATH: '.no-sync-test-env', EXPIRY_BATCH_SIZE: '10', EXPIRY_POLL_MS: '1000' },
  });
  assert.match(stdout, /expired: 1/);
  assert.equal((await Repair.findById(replacement)).status, 'expired');
  assert.ok(await outbox(replacement, 'expired'));
  console.log('Verified replacement transaction and independent expiry worker startup and shutdown.');

  // Race both real conditional transitions on opposite sides of the deadline
  // and at the boundary, with an otherwise valid offer in every case.
  for (const [i, delta] of [60000, -1000, 5].entries()) {
    const requestId = await submit(customers[i + 3]);
    await Repair.updateOne({ _id: requestId }, { $set: { expiresAt: new Date(Date.now() + delta) } });
    const [accepted, closed] = await Promise.all([
      acceptRequest([loser, second, third][i], { requestId }).then(() => true, (error) => {
        assert.equal(error.statusCode, 409);
        return false;
      }),
      withTransaction((session) => expireSearch(session, { _id: requestId, version: 1 })),
    ]);
    // If the scan reaches Mongo just before the deadline and acceptance just
    // after it, the next database pass must settle that still-open search.
    if (!accepted && !closed) await expireBatch(10);
    assert.ok(!(accepted && closed));
    if (delta > 1000) assert.ok(accepted);
    if (delta < 0) assert.ok(closed);
    const job = await Repair.findById(requestId).lean();
    assert.equal(job.status, accepted ? 'accepted' : 'expired');
    assert.equal(job.version, 2);
    assert.equal(await User.countDocuments({ activeRequestId: requestId }), Number(accepted));
    assert.equal(await OutboxEvent.countDocuments({
      'event.aggregateId': requestId, 'event.eventType': { $in: ['REQUEST_ASSIGNED', 'REQUEST_EXPIRED'] },
    }), 1);
    console.log('Acceptance versus expiry at deadline offset', delta, 'ms:', job.status, 'with one outcome event.');
  }
});
