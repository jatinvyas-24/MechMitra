import assert from 'node:assert/strict';
import test from 'node:test';
import { infrastructureConfig, kafkaConfig } from '../src/config/infrastructure.js';
import { transactionCapable } from '../src/config/database.js';
import { createInfrastructure } from '../src/infrastructure.js';
import { checkTopics, ensureTopics } from '../src/kafka/client.js';
import { createEvent, eventRoute, topics } from '../src/kafka/events.js';
import { createEventProducer } from '../src/kafka/producer.js';
import { createEventConsumer } from '../src/kafka/consumer.js';

const local = {
  DISPATCH_INFRA_ENABLED: 'true', KAFKA_BROKERS: 'localhost:9092', REDIS_URL: 'redis://localhost:16379',
};

test('existing setups remain usable and enabled deployments validate settings', () => {
  assert.equal(infrastructureConfig({}).enabled, false);
  assert.equal(infrastructureConfig(local).topics.replicationFactor, 1);
  for (const invalid of [
    { PORT: '0' }, { DISPATCH_INFRA_ENABLED: 'yes' }, { REDIS_URL: 'http://example.invalid' },
    { KAFKA_BROKERS: 'localhost' }, { KAFKA_MIN_IN_SYNC_REPLICAS: '2' },
    { NODE_ENV: 'production' }, { KAFKA_SASL_USERNAME: 'test' },
  ]) assert.throws(() => infrastructureConfig({ ...local, ...invalid }));

  const production = {
    ...local, NODE_ENV: 'production', CLIENT_ORIGIN: 'https://example.invalid',
    REDIS_URL: 'rediss://test:dummy@cache.invalid:6379', MONGODB_URI: 'mongodb+srv://test:dummy@mongo.invalid/db',
    KAFKA_SSL: 'true', KAFKA_SASL_MECHANISM: 'scram-sha-512', KAFKA_SASL_USERNAME: 'test',
    KAFKA_SASL_PASSWORD: 'dummy', KAFKA_REPLICATION_FACTOR: '3', KAFKA_MIN_IN_SYNC_REPLICAS: '2',
  };
  assert.equal(infrastructureConfig(production).topics.minISR, 2);
  assert.equal(kafkaConfig({ ...production, REDIS_URL: undefined, MONGODB_URI: undefined }).topics.minISR, 2);
  assert.throws(() => infrastructureConfig({ ...production, KAFKA_MIN_IN_SYNC_REPLICAS: '1' }));
  assert.throws(() => infrastructureConfig({ ...production, REDIS_URL: local.REDIS_URL }));
  for (const option of ['TLS=false', 'tlsAllowInvalidCertificates=true', 'tlsInsecure=true']) {
    assert.throws(() => infrastructureConfig({ ...production, MONGODB_URI: production.MONGODB_URI + '?' + option }));
  }
});

test('disabled dispatch needs no broker or cache, but readiness still requires MongoDB', async () => {
  const runtime = createInfrastructure(infrastructureConfig({}));
  await runtime.connect();
  assert.deepEqual(await runtime.readiness(), {
    ready: false,
    checks: { mongodb: false, transactions: false, dispatchEnabled: false, redis: 'disabled', kafka: 'disabled' },
  });
  await runtime.disconnect();
});

test('standalone and read-only MongoDB nodes cannot pass transaction readiness', () => {
  const hello = { isWritablePrimary: true, logicalSessionTimeoutMinutes: 30, maxWireVersion: 21 };
  assert.equal(transactionCapable(hello), false);
  assert.equal(transactionCapable({ ...hello, setName: 'rs0' }), true);
  assert.equal(transactionCapable({ ...hello, setName: 'rs0', isWritablePrimary: false }), false);
  assert.equal(transactionCapable({ ...hello, msg: 'isdbgrid' }), true);
});

test('topics are provisioned explicitly without rewriting existing topics', async () => {
  const definitions = [];
  const settings = { partitions: 1, replicationFactor: 3, minISR: 2 };
  const names = Object.values(topics);
  const partition = { leader: 1, replicas: [1, 2, 3], isr: [1, 2] };
  const admin = {
    listTopics: async () => [topics.requests],
    createTopics: async (config) => definitions.push(...config.topics),
    fetchTopicMetadata: async () => ({ topics: names.map((name) => ({ name, partitions: [partition] })) }),
    describeConfigs: async () => ({
      resources: names.map((resourceName) => ({
        resourceName, errorCode: 0, configEntries: [{ configName: 'min.insync.replicas', configValue: '2' }],
      })),
    }),
  };
  await ensureTopics(admin, settings);
  assert.deepEqual(definitions.map((item) => item.topic), [topics.notifications, topics.deadLetter]);
  assert.equal(definitions[0].replicationFactor, 3);
  assert.equal(definitions[0].configEntries[0].value, '2');
  partition.isr = [1];
  await assert.rejects(checkTopics(admin, settings));
});

const created = createEvent({
  eventId: 'created:r1', eventType: 'REQUEST_CREATED', aggregateId: 'r1', aggregateVersion: 1,
  correlationId: 'correlation-1', payload: { requestId: 'r1' },
});

test('event contracts route by aggregate or recipient and reject unapproved fields', () => {
  const offered = createEvent({
    ...created, eventId: 'offered:r1:m1', eventType: 'REQUEST_OFFERED',
    payload: { requestId: 'r1', recipientId: 'm1', offerId: 'o1' },
  });
  assert.deepEqual(eventRoute(offered), { topic: topics.notifications, key: 'm1' });
  assert.deepEqual(eventRoute({ ...created, eventType: 'REQUEST_ASSIGNED',
    payload: { requestId: 'r1', mechanicId: 'm1' } }), { topic: topics.requests, key: 'r1' });
  assert.equal(eventRoute({ ...created, eventType: 'REQUEST_EXPIRED' }).key, 'r1');
  assert.equal(eventRoute({ ...created, eventType: 'DEAD_LETTER',
    payload: { sourceTopic: topics.requests, sourcePartition: 1, sourceOffset: '15', errorCode: 'INVALID' },
  }).topic, topics.deadLetter);
  for (const invalid of [
    { version: 2 }, { eventId: '' }, { timestamp: 'yesterday' }, { aggregateVersion: -1 },
    { eventType: 'unknown' }, { payload: { requestId: 'r2' } },
    { payload: { ...offered.payload, phone: 'private' } },
  ]) assert.throws(() => eventRoute({ ...offered, ...invalid }));
});

test('producer waits for all replicas and propagates delivery failures', async () => {
  const producer = createEventProducer({
    producer(options) {
      assert.equal(options.allowAutoTopicCreation, false);
      assert.ok(options.retry.retries <= 4);
      return { send: async (batch) => {
        assert.equal(batch.acks, -1);
        assert.equal(batch.topic, topics.requests);
        assert.equal(batch.messages[0].key, 'r1');
        assert.deepEqual(JSON.parse(batch.messages[0].value), created);
        throw new Error('offline');
      } };
    },
  });
  await assert.rejects(producer.publish(created), /offline/);
});

test('the consumer commits the exact next offset only after successful processing', async () => {
  const offsets = [];
  let eachMessage;
  let fail = true;
  const consumer = createEventConsumer({
    consumer: () => ({
      events: { CRASH: 'crash' }, on() {}, async connect() {}, async subscribe() {}, async disconnect() {},
      async run(options) {
        assert.equal(options.autoCommit, false);
        eachMessage = options.eachMessage;
      },
      async commitOffsets(entries) { offsets.push(...entries); },
    }),
  }, {
    groupId: 'test', topic: topics.requests,
    async handle(event) {
      assert.equal(offsets.length, 0);
      assert.equal(event.eventId, created.eventId);
      if (fail) throw new Error('retry');
    },
  });
  await consumer.start();
  const message = { offset: '9007199254740993', value: Buffer.from(JSON.stringify(created)), key: Buffer.from('r1') };
  const batch = { topic: topics.requests, partition: 1, message };
  await assert.rejects(eachMessage(batch), /retry/);
  await assert.rejects(eachMessage({ ...batch, topic: topics.notifications }), /topic\/key/);
  await assert.rejects(eachMessage({ ...batch, message: { ...message, value: null } }), /JSON/);
  assert.equal(offsets.length, 0);
  fail = false;
  await eachMessage(batch);
  assert.deepEqual(offsets, [{ topic: topics.requests, partition: 1, offset: '9007199254740994' }]);
  await consumer.disconnect();
});
