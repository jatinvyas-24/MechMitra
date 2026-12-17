import assert from 'node:assert/strict';
import test from 'node:test';
import { matchingConfig } from '../src/config/infrastructure.js';
import { updateMechanicProfile } from '../src/controllers/authController.js';
import { createEvent, eventRoute, topics } from '../src/kafka/events.js';
import { createMatchingConsumer } from '../src/kafka/matchingConsumer.js';
import { createEventProducer } from '../src/kafka/producer.js';
import User from '../src/models/User.js';

const env = { KAFKA_BROKERS: 'localhost:9092', REDIS_URL: 'redis://localhost:16379' };
const id = '0123456789abcdef01234567';
const created = createEvent({
  eventId: 'request-created:' + id, eventType: 'REQUEST_CREATED', aggregateId: id,
  aggregateVersion: 1, correlationId: 'test', payload: { requestId: id },
});

test('matching group, radius, heartbeat and bounds are validated without API credentials', () => {
  const config = matchingConfig(env);
  assert.equal(config.groupId, 'mechmitra.matching.v1');
  assert.equal(config.radiusKm, 5);
  assert.equal(config.batchSize, 100);
  assert.equal(config.heartbeatSeconds, 90);
  assert.equal(matchingConfig({ ...env, MATCHING_RADIUS_KM: '1.5' }).radiusKm, 1.5);
  for (const invalid of [
    { MATCHING_GROUP_ID: ' ' }, { MATCHING_RADIUS_KM: '-1' }, { MATCHING_RADIUS_KM: 'NaN' },
    { MATCHING_BATCH_SIZE: '501' }, { MATCHING_MAX_ATTEMPTS: '0' }, { MECHANIC_HEARTBEAT_TTL_SECONDS: '2' },
    { REDIS_URL: undefined }, { NODE_ENV: 'production' },
  ]) assert.throws(() => matchingConfig({ ...env, ...invalid }));
});

test('profile updates preserve omitted expertise and reject invalid or duplicate services', async (t) => {
  const request = { auth: { userId: id }, body: {
    mobileNumber: '1234567890', mechanicProfile: { serviceArea: 'Test', vehicleTypes: ['Bike'] },
  } };
  let fields;
  t.mock.method(User, 'findOneAndUpdate', async (_, update) => {
    fields = update.$set;
    return { _id: id };
  });
  const save = () => updateMechanicProfile(request, { json() {} });
  await save();
  assert.equal(Object.hasOwn(fields, 'mechanicProfile.serviceTypes'), false);
  for (const bad of [null, 'Other', [], ['Other', 'Other'], ['Unknown']]) {
    request.body.mechanicProfile.serviceTypes = bad;
    await assert.rejects(save(), { statusCode: 400 });
  }
  request.body.mechanicProfile.serviceTypes = ['Other', 'Brake Problem'];
  await save();
  assert.deepEqual(fields['mechanicProfile.serviceTypes'], ['Other', 'Brake Problem']);
});

async function harness({ match, publish, maxAttempts = 2 } = {}) {
  let processMessage;
  const offsets = [];
  const letters = [];
  const config = { ...matchingConfig(env), maxAttempts };
  const kafka = { consumer({ groupId }) {
    assert.equal(groupId, config.groupId);
    return {
      events: { CRASH: 'crash' }, on() {}, async connect() {}, async disconnect() {},
      async subscribe(options) { assert.deepEqual(options, { topic: topics.requests, fromBeginning: true }); },
      async run(options) {
        assert.equal(options.autoCommit, false);
        processMessage = options.eachMessage;
      },
      async commitOffsets(entries) { offsets.push(...entries); },
    };
  } };
  const consumer = createMatchingConsumer(kafka, {
    config, match, producer: { async publish(event) {
      letters.push(event);
      await publish?.(event);
    } },
  });
  await consumer.start();
  const run = (message = {}, heartbeat = async () => {}) => processMessage({
    topic: topics.requests, partition: 2, heartbeat, message: {
      key: Buffer.from(id), offset: '9007199254740993', value: Buffer.from(JSON.stringify(created)), ...message,
    },
  });
  return { offsets, letters, run };
}

test('transient failure retries in place before a single next-offset commit', async () => {
  let calls = 0;
  const { run, offsets, letters } = await harness({ async match() {
    assert.equal(offsets.length, 0);
    if (++calls === 1) throw new Error('temporary outage');
  } });
  await run();
  assert.equal(calls, 2);
  assert.deepEqual(offsets, [{ topic: topics.requests, partition: 2, offset: '9007199254740994' }]);
  assert.equal(letters.length, 0);
});

test('invalid records wait for DLQ ack and retain the same dead-letter ID on redelivery', async () => {
  let fail = true;
  const { run, letters, offsets } = await harness({ async publish() {
    assert.equal(offsets.length, 0);
    if (fail) throw new Error('DLQ offline');
  } });
  const invalid = { value: Buffer.from('private malformed input') };
  await assert.rejects(run(invalid), /offline/);
  assert.equal(offsets.length, 0);
  fail = false;
  await run(invalid);
  assert.equal(letters[0].eventId, letters[1].eventId);
  assert.equal(eventRoute(letters[0]).topic, topics.deadLetter);
  assert.equal(letters[0].payload.errorCode, 'INVALID_KAFKA_EVENT');
  assert.equal(JSON.stringify(letters).includes('private'), false);
  assert.equal(offsets.length, 1);
});

test('permanent errors bypass retry, exhausted attempts are redacted and other request events are ignored', async () => {
  const bad = await harness();
  const event = { ...created, aggregateId: 'bad', payload: { requestId: 'bad' } };
  await bad.run({ key: Buffer.from('bad'), value: Buffer.from(JSON.stringify(event)) });
  assert.equal(bad.letters[0].payload.errorCode, 'INVALID_REQUEST_ID_OR_VERSION');
  let calls = 0;
  const { run, letters, offsets } = await harness({ async match() { calls++; throw new Error('private credentials'); } });
  await run();
  assert.equal(calls, 2);
  assert.equal(letters[0].payload.errorCode, 'MATCHING_RETRIES_EXHAUSTED');
  assert.equal(letters[0].aggregateId, id);
  assert.equal(JSON.stringify(letters).includes('credentials'), false);
  await run({ value: Buffer.from(JSON.stringify({ ...created, eventType: 'REQUEST_EXPIRED' })) });
  assert.equal(calls, 2);
  assert.equal(offsets.length, 2);
});

test('a lost Kafka heartbeat is never converted to an offset commit or dead letter', async () => {
  let beats = 0;
  const { run, offsets, letters } = await harness({ match: async (_event, _redis, _config, beat) => beat() });
  await assert.rejects(run({}, async () => { if (++beats === 2) throw new Error('rebalance'); }), /rebalance/);
  assert.equal(offsets.length + letters.length, 0);
});

test('one Kafka send delivers a batch of recipient-keyed offer events with all replica acknowledgements', async () => {
  const sends = [];
  const producer = createEventProducer({ producer: () => ({ send: async (batch) => sends.push(batch) }) });
  await producer.publishBatch(['m1', 'm2'].map((recipientId) => createEvent({
    ...created, eventType: 'REQUEST_OFFERED', eventId: 'offer:' + recipientId,
    payload: { requestId: id, recipientId, offerId: 'o:' + recipientId },
  })));
  assert.equal(sends.length, 1);
  assert.equal(sends[0].topic, topics.notifications);
  assert.equal(sends[0].acks, -1);
  assert.deepEqual(sends[0].messages.map((m) => m.key), ['m1', 'm2']);
});
