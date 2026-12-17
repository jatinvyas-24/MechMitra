import assert from 'node:assert/strict';
import test from 'node:test';
import { notificationConfig } from '../src/config/infrastructure.js';
import { createEvent, topics } from '../src/kafka/events.js';
import { createNotificationConsumer } from '../src/kafka/notificationConsumer.js';
import { preview } from '../src/services/repairOffers.js';
import { emitOffers } from '../src/sockets/offerEvents.js';

const env = { KAFKA_BROKERS: 'localhost:19092', REDIS_URL: 'redis://localhost:16379' };
const config = notificationConfig(env);
const requestId = '1'.repeat(24);
const recipientId = '2'.repeat(24);
const offerId = '3'.repeat(24);
const offered = createEvent({
  eventId: 'request-offered:' + requestId + ':' + recipientId, eventType: 'REQUEST_OFFERED',
  aggregateId: requestId, aggregateVersion: 1, correlationId: 'test',
  payload: { requestId, recipientId, offerId },
});
const record = (offset) => ({ key: Buffer.from(recipientId), value: Buffer.from(JSON.stringify(offered)), offset });

test('notification group and channels have dedicated validated defaults', () => {
  assert.equal(config.groupId, 'mechmitra.notifications.worker.v1');
  assert.equal(config.socketKey, 'mechmitra.socket.v1');
  for (const patch of [
    { NOTIFICATION_GROUP_ID: 'mechmitra.matching.v1' }, { SOCKET_REDIS_KEY: 'bad*' },
    { NOTIFICATION_BATCH_SIZE: '0' }, { NOTIFICATION_MAX_ATTEMPTS: '11' },
  ]) assert.throws(() => notificationConfig({ ...env, ...patch }));
});

test('pre-assignment free text masks contact details, GPS and links', () => {
  const redacted = preview('Flat tyre, +91 90000 11111, test@example.com 28.52, 77.01 https://example.org');
  assert.equal(redacted, 'Flat tyre, [hidden], [hidden] [hidden] [hidden]');
  assert.equal(preview('x'.repeat(500)).length, 300);
});

test('all room packets enter the same pipeline and publication errors propagate', async () => {
  const channels = [];
  let sends = 0;
  const pipeline = {
    publish(channel) { channels.push(channel); },
    async execAsPipeline() {
      sends++;
      assert.equal(channels.length, 10);
      throw new Error('Redis unavailable');
    },
  };
  const offers = Array.from({ length: 10 }, (_, i) => ({
    _id: String(i), requestId, mechanicId: 'm' + i, requestVersion: 1, expiresAt: new Date(),
  }));
  await assert.rejects(emitOffers({ multi: () => pipeline }, config.socketKey, offers), /Redis unavailable/);
  assert.equal(sends, 1);
  assert.equal(new Set(channels).size, 10);
  assert.ok(channels.every((channel) => channel.includes('#mechanic:m')));
});

async function harness(deliver, publishBatch, maxAttempts = 2) {
  let batch;
  const commits = [];
  const resolved = [];
  const kafka = { consumer({ groupId }) {
    assert.equal(groupId, config.groupId);
    return {
      events: { CRASH: 'crash' }, on() {}, async connect() {}, async disconnect() {},
      async subscribe({ topic }) { assert.equal(topic, topics.notifications); },
      async run(options) {
        assert.equal(options.autoCommit, false);
        assert.equal(options.eachBatchAutoResolve, false);
        assert.equal(options.partitionsConsumedConcurrently, 3);
        batch = options.eachBatch;
      },
      async commitOffsets(entries) { commits.push(...entries); },
    };
  } };
  const consumer = createNotificationConsumer(kafka, {
    config: { ...config, batchSize: 2, maxAttempts }, deliver, producer: { publishBatch },
  });
  await consumer.start();
  const run = (messages, isStale = () => false) => batch({
    batch: { partition: 0, topic: topics.notifications, messages },
    heartbeat: async () => {}, isRunning: () => true, isStale, resolveOffset: (offset) => resolved.push(offset),
  });
  return { run, commits, resolved };
}

test('pages retry before committing the next offset, including offsets beyond Number precision', async () => {
  const attempts = [];
  const { run, commits, resolved } = await harness(async (events) => {
    attempts.push(events.length);
    if (attempts.length === 1) throw new Error('transient failure');
  });
  await run(['9007199254740992', '9007199254740993', '9007199254740994'].map(record));
  assert.deepEqual(attempts, [2, 2, 1]);
  assert.deepEqual(commits.map((item) => item.offset), ['9007199254740994', '9007199254740995']);
  assert.deepEqual(resolved, ['9007199254740993', '9007199254740994']);
});

test('failed DLQ writes and revoked batches never advance the partition', async () => {
  let fail = true;
  const letters = [];
  const { run, commits } = await harness(async () => { throw new Error('private data'); }, async (batch) => {
    if (fail) throw new Error('DLQ offline');
    letters.push(...batch);
  }, 1);
  const messages = [{ ...record('41'), key: Buffer.from('wrong') }, record('42')];
  await assert.rejects(run(messages), /DLQ offline/);
  assert.deepEqual(commits, []);
  fail = false;
  await run(messages);
  assert.equal(commits[0].offset, '43');
  assert.deepEqual(letters.map((event) => event.payload.errorCode), ['INVALID_OFFER_EVENT', 'NOTIFICATION_RETRIES_EXHAUSTED']);
  assert.equal(JSON.stringify(letters).includes('private data'), false);
  let stale = false;
  const revoked = await harness(async () => { stale = true; });
  await revoked.run([record('44')], () => stale);
  assert.deepEqual(revoked.commits, []);
});
