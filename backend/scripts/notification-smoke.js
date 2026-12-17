// Only use local test resources. No application .env or user credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as client } from 'socket.io-client';
import app from '../src/app.js';
import { infrastructureConfig, notificationConfig } from '../src/config/infrastructure.js';
import { createRedisConnection } from '../src/config/redis.js';
import { ensureRepairIndexes } from '../src/config/repairIndexes.js';
import { attachSocketServer } from '../src/config/socket.js';
import { createInfrastructure } from '../src/infrastructure.js';
import { createKafkaClient } from '../src/kafka/client.js';
import { topics } from '../src/kafka/events.js';
import { createNotificationConsumer } from '../src/kafka/notificationConsumer.js';
import { createEventProducer } from '../src/kafka/producer.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import Repair from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import User from '../src/models/User.js';
import { matchRepair } from '../src/services/matchRepair.js';
import { createMechanicPresence } from '../src/services/mechanicPresence.js';
import { publishNext } from '../src/services/outboxPublisher.js';
import { parseRepair, submitRepair } from '../src/services/repairRequest.js';
import { currentOffers, watchOffers } from '../../frontend/src/repairs/offerInbox.js';

const uri = 'mongodb://127.0.0.1:27018/mechmitra_phase5_test?replicaSet=rs0&directConnection=true';
const env = {
  DISPATCH_INFRA_ENABLED: 'true', REDIS_URL: (process.argv.includes('--audit') ? 'redis://127.0.0.1:16389/14' : 'redis://127.0.0.1:16379/14'), KAFKA_BROKERS: '127.0.0.1:19092',
  SOCKET_REDIS_KEY: 'phase5-' + randomUUID(), NOTIFICATION_GROUP_ID: 'notifications-' + randomUUID(),
};
const config = { ...notificationConfig(env), prefix: 'mechmitra:{' + env.SOCKET_REDIS_KEY + '}' };
const settings = infrastructureConfig(env);
process.env.ACCESS_TOKEN_SECRET = randomUUID();
const id = () => new mongoose.Types.ObjectId().toString();

function token(subject) {
  return jwt.sign({ tokenUse: 'access' }, process.env.ACCESS_TOKEN_SECRET, {
    algorithm: 'HS256', issuer: 'mechmitra-api', audience: 'mechmitra-client', subject, expiresIn: 120,
  });
}

test('Kafka to two Redis-backed Socket.IO servers, private recovery and delayed events', async (t) => {
  const ids = Array.from({ length: 5 }, id);
  const [customer, a, b, c, outsider] = ids;
  const redis = createRedisConnection(config.redisUrl);
  const kafka = createKafkaClient(config.kafka);
  const admin = kafka.admin();
  const producer = createEventProducer(kafka);
  let crash;
  const worker = createNotificationConsumer(kafka, { config, redis, producer, onCrash(error) { crash = error; } });
  const servers = [];
  const sockets = [];
  const packets = new Map(ids.map((member) => [member, []]));
  let requestId;

  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await worker.disconnect();
    await Promise.allSettled([producer.disconnect(), admin.disconnect()]);
    for (const { io, runtime } of servers) {
      await io.close();
      await runtime.disconnect();
    }
    if (redis.isReady) await redis.unlink([
      config.prefix + ':geo', config.prefix + ':expires', ...ids.map((member) => config.prefix + ':mechanic:' + member),
    ]);
    if (redis.isOpen) await redis.close();
    if (mongoose.connection.readyState === 1) {
      if (requestId) {
        await RequestOffer.deleteMany({ requestId });
        await OutboxEvent.deleteMany({ 'event.aggregateId': requestId });
        await Repair.deleteOne({ _id: requestId });
      }
      await User.deleteMany({ _id: { $in: ids } });
    }
    await mongoose.disconnect();
  });

  async function eventually(check, reason) {
    for (let tries = 0; tries < 120; tries++) {
      if (crash) throw crash;
      if (await check()) return;
      await delay(100);
    }
    assert.fail(reason);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await ensureRepairIndexes();
  assert.equal(await OutboxEvent.countDocuments(), 0, 'Use an empty Phase 5 test outbox');
  await User.insertMany(ids.map((_id) => ({
    _id, passwordHash: 'unusable', name: 'Private customer', email: _id + '@example.invalid',
    emailVerified: true, mobileNumber: '9000011111',
    mechanicProfile: _id === customer ? undefined : { serviceArea: 'Test', vehicleTypes: ['Bike'] },
  })));
  await redis.connect();
  await admin.connect();
  for (let i = 0; i < 2; i++) {
    const runtime = createInfrastructure(settings);
    await runtime.connect();
    const presence = createMechanicPresence(runtime.redis, 90, config.prefix);
    const server = createServer(app);
    const io = attachSocketServer(server, settings.origin, presence, runtime.socketAdapter);
    servers.push({ runtime, io });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers[i].base = 'http://127.0.0.1:' + server.address().port;
    if (!i) app.locals.infrastructure = { presence };
  }
  app.locals.repairOptions = { dispatch: true, radiusKm: settings.radiusKm };
  await producer.connect();
  await worker.start();

  async function api(member, path = '/dashboard', body) {
    const response = await fetch(servers[0].base + '/api/repairs' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token(member), 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  }
  async function connect(member, index, recover) {
    const socket = client(servers[index].base, {
      autoConnect: false, forceNew: true, reconnection: false, transports: ['websocket'],
      extraHeaders: { Origin: settings.origin }, auth: { token: token(member), userId: a, role: 'mechanic' },
    });
    sockets.push(socket);
    socket.on('repair:offered', (event) => packets.get(member).push(event));
    if (recover) t.after(watchOffers(socket, recover));
    socket.connect();
    await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    if (member !== customer) {
      const result = await socket.timeout(4000).emitWithAck('mechanic:online', {
        longitude: 77.21, latitude: 28.6, accuracy: 10, timestamp: Date.now(),
      });
      assert.equal(result.availability, 'available');
    }
    return socket;
  }

  const spoof = await connect(customer, 0);
  spoof.emit('join', 'mechanic:' + a);
  let refreshes = 0;
  await connect(a, 0, () => { refreshes++; });
  await connect(b, 1);
  const missed = await connect(c, 1);
  const fields = parseRepair({
    vehicleType: 'Bike', problem: 'Battery Issue', serviceType: 'Battery Issue', position: [77.2, 28.6],
    description: 'Battery is flat. Call 9000011111 or see 28.6123, 77.2123', preference: 'Urgent',
  }, randomUUID());
  requestId = (await submitRepair(customer, fields)).id;
  const { event } = await OutboxEvent.findOne({ 'event.aggregateId': requestId }).lean();
  await matchRepair(event, redis, { ...config, radiusKm: 5 }, async () => {});
  const rows = await OutboxEvent.find({ 'event.eventType': 'REQUEST_OFFERED' }).lean();
  assert.equal(rows.length, 3);
  const offerFor = (member) => rows.find((row) => row.event.payload.recipientId === member).event;
  const presence = app.locals.infrastructure.presence;
  missed.disconnect();
  await eventually(async () => !(await presence.read(c)), 'Offline session was not cleared');
  await connect(outsider, 1);
  assert.equal(await publishNext(producer), 'published');
  assert.equal(await publishNext(producer), 'published');
  await eventually(() => packets.get(a).length && packets.get(b).length && refreshes === 2, 'Missing room delivery');
  for (const member of [a, b]) {
    const [hint] = packets.get(member);
    assert.deepEqual(Object.keys(hint).sort(), ['expiresAt', 'offerId', 'requestId', 'requestVersion']);
    assert.equal(hint.offerId, offerFor(member).payload.offerId);
    assert.equal(hint.requestId, requestId);
    const { data } = await api(member);
    assert.equal(data.incoming.length, 1);
    const [card] = data.incoming;
    assert.equal(card.offerId, hint.offerId);
    assert.equal(card.expiresAt, hint.expiresAt);
    assert.equal(card.description, 'Battery is flat. Call [hidden] or see [hidden]');
    assert.ok(card.distanceKm > 0 && card.distanceKm < 5);
    for (const field of ['position', 'location', 'customer', 'email', 'mobileNumber', 'photos', 'mechanicId']) {
      assert.equal(field in card, false);
    }
  }
  assert.equal((await api(customer)).status, 403);
  assert.deepEqual((await api(outsider, '/dashboard?mechanicId=' + a)).data.incoming, []);
  assert.equal(packets.get(customer).length + packets.get(outsider).length + packets.get(c).length, 0);
  assert.equal((await api(a, '/' + requestId + '/accept', {})).status, 409);
  assert.equal((await Repair.findById(requestId)).status, 'requested');
  await connect(c, 0);
  assert.equal((await api(c)).data.incoming[0].offerId, offerFor(c).payload.offerId);
  console.log('Verified two API instances, authenticated rooms, private cards and recovery after missed delivery.');

  async function replay(message) {
    const [sent] = await producer.publish(message);
    await eventually(async () => {
      const [topic] = await admin.fetchOffsets({ groupId: config.groupId, topics: [topics.notifications] });
      const entry = topic.partitions.find((p) => p.partition === sent.partition);
      return entry && BigInt(entry.offset) > BigInt(sent.baseOffset);
    }, 'Notification offset was not committed');
    await delay(100);
  }

  await replay(offerFor(a));
  assert.equal(refreshes, 2, 'Duplicate hint must not repeat the dashboard refresh');
  const dashboard = (await api(a)).data;
  assert.equal(currentOffers([...dashboard.incoming, ...dashboard.incoming]).length, 1);
  const decline = (member) => api(member, '/' + requestId + '/decline', { offerId: offerFor(a).payload.offerId });
  assert.equal((await decline(b)).status, 409);
  assert.equal((await decline(a)).status, 204);
  assert.equal((await decline(a)).status, 204);
  assert.deepEqual((await api(a)).data.incoming, []);
  const before = [...packets.values()].map((list) => list.length);
  await replay(offerFor(a));
  await replay({ ...offerFor(a), payload: { ...offerFor(a).payload, recipientId: b } });
  await replay({ ...offerFor(b), aggregateVersion: 2 });
  await User.updateOne({ _id: b }, { $set: { emailVerified: false } });
  await replay(offerFor(b));
  await User.updateOne({ _id: b }, { $set: { emailVerified: true } });
  await Repair.updateOne({ _id: requestId }, { $set: { status: 'accepted', mechanic: outsider } });
  await replay(offerFor(c));
  assert.deepEqual((await api(c)).data.incoming, []);
  await Repair.updateOne({ _id: requestId }, { $set: { status: 'requested' }, $unset: { mechanic: 1 } });
  await Repair.updateOne({ _id: requestId }, { $set: { expiresAt: new Date(0) } });
  await replay(offerFor(b));
  assert.deepEqual((await api(b)).data.incoming, []);
  await Repair.updateOne({ _id: requestId }, { $set: { expiresAt: new Date(Date.now() + 60000), status: 'cancelled' } });
  await replay(offerFor(c));
  assert.deepEqual([...packets.values()].map((list) => list.length), before);
  console.log('Verified duplicate handling, ownership, idempotent decline and delayed event suppression.');
});
