// Uses only isolated fixtures and a dedicated loopback broker. Never load .env.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { matchingConfig } from '../src/config/infrastructure.js';
import { createRedisConnection } from '../src/config/redis.js';
import { ensureRepairIndexes } from '../src/config/repairIndexes.js';
import { createKafkaClient, ensureTopics } from '../src/kafka/client.js';
import { createEvent, decodeEvent, topics } from '../src/kafka/events.js';
import { createMatchingConsumer } from '../src/kafka/matchingConsumer.js';
import { createEventProducer } from '../src/kafka/producer.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import Repair from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import User from '../src/models/User.js';
import { matchRepair } from '../src/services/matchRepair.js';
import { createMechanicPresence } from '../src/services/mechanicPresence.js';
import { nearbyMechanics } from '../src/services/nearbyMechanics.js';
import { publishNext } from '../src/services/outboxPublisher.js';
import { parseRepair, submitRepair } from '../src/services/repairRequest.js';

const id = () => new mongoose.Types.ObjectId().toString();
const uri = 'mongodb://127.0.0.1:27018/mechmitra_phase4_test?replicaSet=rs0&directConnection=true';
const body = {
  vehicleType: 'Bike', serviceType: 'Brake Problem', problem: 'Brake Problem',
  position: [77.2, 28.6], preference: 'Normal',
};
function created(requestId) {
  return createEvent({
    eventId: 'request-created:' + requestId, eventType: 'REQUEST_CREATED', aggregateId: requestId,
    aggregateVersion: 1, correlationId: randomUUID(), payload: { requestId },
  });
}

async function eventually(check, label) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await delay(100);
  }
  assert.fail(label);
}

test('real GEO matching, resumable offers, Kafka commits, DLQ and notification outbox', async (t) => {
  const prefix = 'mechmitra:{phase4-' + randomUUID() + '}';
  const config = { ...matchingConfig({
    KAFKA_BROKERS: '127.0.0.1:19092', REDIS_URL: (process.argv.includes('--audit') ? 'redis://127.0.0.1:16389' : 'redis://127.0.0.1:16379'),
    MATCHING_GROUP_ID: 'matching-smoke-' + randomUUID(), MATCHING_BATCH_SIZE: '15',
  }), prefix };
  const redis = createRedisConnection(config.redisUrl);
  const presence = createMechanicPresence(redis, config.heartbeatSeconds, prefix);
  const kafka = createKafkaClient(config.kafka);
  const producer = createEventProducer(kafka);
  const admin = kafka.admin();
  const observer = kafka.consumer({ groupId: 'observer-' + randomUUID(), allowAutoTopicCreation: false });
  let crash;
  const matcher = createMatchingConsumer(kafka, { config, redis, producer, onCrash(error) { crash = error; } });
  const eligible = Array.from({ length: 107 }, id);
  const [far, car, battery, revoked, offline, stale, busy, assigned, declined, legacy, elapsed] =
    Array.from({ length: 11 }, id);
  const mechanics = [...eligible, far, car, battery, revoked, offline, stale, busy, assigned, declined, legacy, elapsed];
  const customer = id();
  const ids = [customer, ...mechanics];
  const requests = [];
  const key = (member) => prefix + ':mechanic:' + member;
  const run = (event, overrides = {}) => matchRepair(event, redis, { ...config, ...overrides }, async () => {});
  const progress = (requestId) => Repair.findById(requestId).select('matchedAt offerCount status mechanic version').lean();
  const notificationFilter = (requestId) => ({ 'event.aggregateId': requestId, 'event.eventType': 'REQUEST_OFFERED' });

  t.after(async () => {
    await Promise.allSettled([matcher.disconnect(), observer.disconnect()]);
    await Promise.allSettled([admin.disconnect(), producer.disconnect()]);
    if (redis.isReady) await redis.unlink([prefix + ':geo', prefix + ':expires', ...mechanics.map(key)]);
    if (redis.isOpen) await redis.close();
    if (mongoose.connection.readyState === 1) {
      await RequestOffer.deleteMany({ requestId: { $in: requests } });
      await OutboxEvent.deleteMany({ 'event.aggregateId': { $in: requests } });
      await Repair.deleteMany({ _id: { $in: requests } });
      await User.deleteMany({ _id: { $in: ids } });
    }
    await mongoose.disconnect();
  });

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await ensureRepairIndexes();
  await ensureRepairIndexes();
  assert.ok((await RequestOffer.listIndexes()).some((i) => i.unique && i.key.requestId && i.key.mechanicId));
  assert.equal(await OutboxEvent.countDocuments(), 0, 'Only run on an empty isolated test outbox');
  await redis.connect();
  await User.insertMany(ids.map((_id, i) => ({
    _id, name: 'Test', email: _id + '@example.invalid', emailVerified: true, passwordHash: 'unusable',
    mechanicProfile: _id === customer ? undefined : {
      serviceArea: 'Test', vehicleTypes: [_id === car ? 'Car' : 'Bike'],
      serviceTypes: _id === battery ? ['Battery Issue'] : i % 2 ? ['Brake Problem'] : undefined,
    },
  })));
  for (let start = 0; start < mechanics.length; start += 20) {
    await Promise.all(mechanics.slice(start, start + 20).map(async (member) => {
      const fix = { longitude: member === far ? 77.28 : 77.21, latitude: 28.6, accuracy: 10, timestamp: Date.now() };
      const result = await presence.update(member, 'test-' + member, fix, { online: true });
      assert.equal(result.availability, 'available');
    }));
  }
  // Simulate stale GEO entries and changes after the last authenticated GPS fix.
  await redis.multi().hSet(key(offline), 'availability', 'offline').hSet(key(busy), 'availability', 'busy')
    .hSet(key(legacy), 'owner', 'http').hSet(key(stale), 'heartbeatAt', '1')
    .zAdd(prefix + ':expires', { score: 1, value: elapsed }).exec();
  await User.updateOne({ _id: revoked }, { $set: { emailVerified: false } });
  async function fixture(patch = {}) {
    const requestId = id();
    requests.push(requestId);
    await Repair.create({
      _id: requestId, customer: id(), ...body, location: { type: 'Point', coordinates: body.position },
      expiresAt: new Date(Date.now() + 600000), declinedBy: [declined], ...patch,
    });
    return created(requestId);
  }

  for (const event of [
    await fixture({ status: 'accepted', mechanic: assigned }),
    await fixture({ status: 'cancelled' }), await fixture({ expiresAt: new Date(0) }),
    await fixture({ version: 2 }), await fixture({ mechanic: id() }),
  ]) {
    await run(event);
    assert.equal((await progress(event.aggregateId)).matchedAt, undefined);
  }
  const noMatches = await fixture();
  await run(noMatches, { radiusKm: 0.1 });
  await run(noMatches);
  assert.equal((await progress(noMatches.aggregateId)).offerCount, 0);
  assert.equal(await RequestOffer.countDocuments({ requestId: { $in: requests } }), 0);

  // Moving a member must neither shift snapshot ranks nor leave it eligible.
  const pages = nearbyMechanics(redis, body.position, config);
  const initial = (await pages.next()).value.ids;
  const moved = eligible.find((member) => !initial.includes(member));
  const move = (longitude) => redis.geoAdd(prefix + ':geo', { longitude, latitude: 28.6, member: moved });
  await move(77.3);
  const seen = new Set(initial);
  for await (const { ids } of pages) for (const member of ids) seen.add(member);
  assert.deepEqual(eligible.filter((member) => !seen.has(member)), [moved]);
  await move(77.21);

  const expiring = await fixture();
  const expiringId = expiring.aggregateId;
  let page = 0;
  await matchRepair(expiring, redis, config, async () => {
    if (++page === 2) await Repair.updateOne({ _id: expiringId }, { $set: { expiresAt: new Date(0) } });
  });
  const stopped = await progress(expiringId);
  assert.equal(page, 2);
  assert.ok(stopped.offerCount > 0 && stopped.offerCount <= config.batchSize);
  assert.equal(stopped.matchedAt, undefined);
  assert.equal(await publishNext({}), 'skipped');
  assert.equal(await OutboxEvent.countDocuments({
    ...notificationFilter(expiringId), status: 'superseded',
  }), stopped.offerCount);

  const interrupted = await fixture();
  const first = interrupted.aggregateId;
  let writes = 0;
  const insert = OutboxEvent.insertMany.bind(OutboxEvent);
  const fault = t.mock.method(OutboxEvent, 'insertMany', async (rows, options) => {
    assert.ok(rows.length <= config.batchSize);
    const result = await insert(rows, options);
    if (++writes === 2) throw new Error('stop before second commit');
    return result;
  });
  await assert.rejects(run(interrupted), /stop before second commit/);
  fault.mock.restore();
  const partial = await progress(first);
  assert.ok(partial.offerCount > 0 && partial.offerCount <= config.batchSize);
  assert.equal(partial.matchedAt, undefined);
  assert.equal(await RequestOffer.countDocuments({ requestId: first }), partial.offerCount);
  assert.equal(await OutboxEvent.countDocuments(notificationFilter(first)), partial.offerCount);
  assert.equal(await publishNext({}), 'skipped', 'Wait for the entire search before publishing');
  await Promise.all([run(interrupted), run(interrupted)]);
  assert.equal((await progress(first)).offerCount, eligible.length);
  const recipients = (requestId) => RequestOffer.find({ requestId }).distinct('mechanicId').then((list) => list.map(String).sort());
  assert.deepEqual(await recipients(first), [...eligible].sort());
  assert.equal(await OutboxEvent.countDocuments(notificationFilter(first)), eligible.length);
  await Repair.updateOne({ _id: first }, { $set: { status: 'cancelled' }, $inc: { version: 1 } });
  await OutboxEvent.updateMany(notificationFilter(first), { $set: { nextAttemptAt: new Date(0) } });
  assert.equal(await publishNext({}), 'skipped');
  assert.equal(await publishNext({}), 'skipped');
  assert.equal(await OutboxEvent.countDocuments({ ...notificationFilter(first), status: 'superseded' }), eligible.length);
  console.log('Verified rollback, parallel replay, bounded batches, eligibility, stale requests and cancelled outbox.');

  await admin.connect();
  await ensureTopics(admin, config.topics);
  await producer.connect();
  await observer.connect();
  await observer.subscribe({ topics: [topics.notifications, topics.deadLetter], fromBeginning: true });
  const messages = new Map();
  const badId = 'malformed-' + randomUUID();
  let letter;
  const { id: requestId } = await submitRepair(customer, parseRepair(body, randomUUID()));
  requests.push(requestId);
  await Repair.updateOne({ _id: requestId }, { $addToSet: { declinedBy: declined } });
  const { event } = await OutboxEvent.findOne({ 'event.aggregateId': requestId }).lean();
  await observer.run({ eachMessage: async ({ topic, message }) => {
    const received = decodeEvent(topic, message);
    if (received.aggregateId === requestId) messages.set(received.eventId, received);
    if (received.aggregateId === badId) letter = received;
  } });
  await matcher.start();
  assert.equal(await publishNext(producer), 'published');
  const [duplicate] = await producer.publish(event);
  const [bad] = await producer.publish(created(badId));
  await eventually(async () => {
    if (crash) throw crash;
    const [topic] = await admin.fetchOffsets({ groupId: config.groupId, topics: [topics.requests] });
    return [duplicate, bad].every((record) => {
      const entry = topic.partitions.find((p) => p.partition === record.partition);
      return entry && BigInt(entry.offset) > BigInt(record.baseOffset);
    });
  }, 'Kafka offsets were not committed');
  await eventually(() => letter, 'No dead letter');
  assert.equal(letter.payload.errorCode, 'INVALID_REQUEST_ID_OR_VERSION');
  assert.equal(letter.payload.sourceOffset, bad.baseOffset);
  const state = await progress(requestId);
  assert.ok(state.matchedAt);
  assert.equal(state.offerCount, eligible.length);
  assert.equal(state.status, 'requested');
  assert.equal(state.mechanic, undefined);
  assert.equal(state.version, 1);
  assert.deepEqual(await recipients(requestId), [...eligible].sort());
  const offers = await RequestOffer.find({ requestId }).lean();
  assert.equal(offers.length, eligible.length);
  await assert.rejects(RequestOffer.create({
    ...offers[0], _id: id(),
  }), { code: 11000 });
  const failed = await publishNext({ async publishBatch(batch) {
    assert.equal(batch.length, 100);
    throw new Error('Simulated Kafka outage');
  } });
  assert.equal(failed, 'retry');
  const queued = { ...notificationFilter(requestId), status: 'pending' };
  assert.equal(await OutboxEvent.countDocuments(queued), eligible.length);
  await OutboxEvent.updateMany(queued, { $set: { nextAttemptAt: new Date(0) } });
  assert.equal(await publishNext(producer), 'published');
  assert.equal(await publishNext(producer), 'published');
  assert.equal(await publishNext(producer), 'idle');
  await eventually(() => messages.size === eligible.length, 'Incomplete notifications');
  for (const offer of offers) {
    const recipientId = String(offer.mechanicId);
    const sent = messages.get('request-offered:' + requestId + ':' + recipientId);
    assert.equal(sent.correlationId, event.correlationId);
    assert.deepEqual(sent.payload, { requestId, recipientId, offerId: String(offer._id) });
  }
  assert.equal(await OutboxEvent.countDocuments({ ...notificationFilter(requestId), status: 'published' }), eligible.length);
  console.log('Verified all 107 offers, notification keys, stable IDs, Kafka commits and DLQ without assignment.');
});
