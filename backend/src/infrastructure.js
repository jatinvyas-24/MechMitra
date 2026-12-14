import { checkDatabase } from './config/database.js';
import { createRedisConnection } from './config/redis.js';
import { createKafkaClient, checkTopics, ensureTopics } from './kafka/client.js';
import { createEventProducer } from './kafka/producer.js';

async function probe(check) {
  let timer;
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => { timer = setTimeout(reject, 3500); }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createInfrastructure(config) {
  const kafka = config.enabled ? createKafkaClient(config.kafka) : null;
  const admin = kafka?.admin();
  const producer = kafka && createEventProducer(kafka);
  const redis = config.enabled ? createRedisConnection(config.redisUrl) : null;
  let running = false;
  let checking;

  async function connect(onStage = () => {}) {
    if (config.enabled) {
      onStage('MongoDB transaction check (writable replica set required)');
      const { transactions } = await checkDatabase();
      if (!transactions) throw new Error('A writable MongoDB replica set is required for dispatch.');
      onStage('Redis connection');
      await redis.connect();
      onStage('Kafka broker connection');
      await admin.connect();
      onStage('Kafka topic verification');
      if (config.production) await checkTopics(admin, config.topics);
      else await ensureTopics(admin, config.topics);
      onStage('Kafka producer connection');
      await producer.connect();
    }
    running = true;
  }

  async function inspect() {
    let transactions = false;
    const [mongodb, redisReady, kafkaReady] = await Promise.all([
      probe(async () => { ({ transactions } = await checkDatabase()); }),
      redis && probe(async () => {
        if (!redis.isReady || await redis.ping() !== 'PONG') throw new Error();
      }),
      admin && probe(() => checkTopics(admin, config.topics)),
    ]);
    return {
      ready: running && mongodb && (!config.enabled || (transactions && redisReady && kafkaReady)),
      checks: {
        mongodb, transactions, dispatchEnabled: config.enabled,
        redis: redisReady ?? 'disabled', kafka: kafkaReady ?? 'disabled',
      },
    };
  }

  function readiness() {
    if (!checking) checking = inspect().finally(() => { checking = undefined; });
    return checking;
  }

  async function disconnect() {
    running = false;
    const results = await Promise.allSettled([
      producer?.disconnect(), admin?.disconnect(), redis?.isOpen && redis.close(),
    ]);
    if (results.some((result) => result.status === 'rejected')) throw new Error('Infrastructure close failed.');
  }

  return { connect, readiness, disconnect, producer, redis };
}
