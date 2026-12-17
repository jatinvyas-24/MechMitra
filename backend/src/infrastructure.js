import { createAdapter } from '@socket.io/redis-adapter';
import { checkDatabase } from './config/database.js';
import { createRedisConnection } from './config/redis.js';
import { createKafkaClient, checkTopics, ensureTopics } from './kafka/client.js';
import { createMechanicPresence } from './services/mechanicPresence.js';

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
  const redis = config.redisUrl ? createRedisConnection(config.redisUrl) : null;
  const subscriber = config.enabled && createRedisConnection(config.redisUrl, { subscriber: true });
  const socketAdapter = subscriber && createAdapter(redis, subscriber, { key: config.socketKey });
  const presence = redis && createMechanicPresence(redis, config.heartbeatSeconds);
  let running = false;
  let checking;

  async function connect(onStage = () => {}) {
    if (config.enabled) {
      onStage('MongoDB transaction check (writable replica set required)');
      const { transactions } = await checkDatabase();
      if (!transactions) throw new Error('A writable MongoDB replica set is required for dispatch.');
    }
    if (redis) {
      onStage('Redis connection');
      await redis.connect();
      if (subscriber) await subscriber.connect();
    }
    if (config.enabled) {
      // The publisher owns delivery. Broker downtime must not block the API.
      onStage('Kafka topic verification');
      try {
        await admin.connect();
        if (config.production) await checkTopics(admin, config.topics);
        else await ensureTopics(admin, config.topics);
      } catch {
        console.warn('Kafka unavailable or topics not ready. Repairs will remain in the outbox.');
      }
    }
    presence?.start();
    running = true;
  }

  async function inspect() {
    let transactions = false;
    const [mongodb, redisReady, kafkaReady] = await Promise.all([
      probe(async () => { ({ transactions } = await checkDatabase()); }),
      redis && probe(async () => {
        if (!redis.isReady || (subscriber && !subscriber.isReady) || await redis.ping() !== 'PONG') throw new Error();
      }),
      admin && probe(() => checkTopics(admin, config.topics)),
    ]);
    return {
      ready: running && mongodb && (!redis || redisReady) && (!config.enabled || transactions),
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
    presence?.stop();
    const results = await Promise.allSettled([
      admin?.disconnect(), redis?.isOpen && redis.close(), subscriber?.isOpen && subscriber.close(),
    ]);
    if (results.some((result) => result.status === 'rejected')) throw new Error('Infrastructure close failed.');
  }

  return { connect, readiness, disconnect, redis, presence, socketAdapter };
}
