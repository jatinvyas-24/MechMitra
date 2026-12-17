import 'dotenv/config';
import mongoose from 'mongoose';
import { checkDatabase, connectDatabase } from '../config/database.js';
import { createRedisConnection } from '../config/redis.js';
import { ensureRepairIndexes } from '../config/repairIndexes.js';
import { checkTopics, createKafkaClient, ensureTopics } from '../kafka/client.js';
import { createEventProducer } from '../kafka/producer.js';

export async function runDispatchWorker(name, readConfig, createConsumer) {
  let redis;
  let consumer;
  let producer;
  let deadline;
  let stage = 'configuration';
  const shutdown = new AbortController();

  function stop() {
    if (shutdown.signal.aborted) return;
    shutdown.abort();
    deadline = setTimeout(() => process.exit(1), 30000).unref();
  }

  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  try {
    const config = readConfig();
    stage = 'MongoDB replica set and index checks';
    await connectDatabase();
    if (!(await checkDatabase()).transactions) throw new Error('Replica set required');
    await ensureRepairIndexes();
    stage = 'Redis connection';
    redis = createRedisConnection(config.redisUrl);
    await redis.connect();
    stage = 'Kafka topic checks';
    const kafka = createKafkaClient(config.kafka);
    const admin = kafka.admin();
    try {
      await admin.connect();
      if (config.production) await checkTopics(admin, config.topics);
      else await ensureTopics(admin, config.topics);
    } finally {
      await admin.disconnect();
    }
    stage = 'Kafka consumer startup';
    producer = createEventProducer(kafka);
    await producer.connect();
    if (!shutdown.signal.aborted) {
      consumer = createConsumer(kafka, {
        config, redis, producer,
        onCrash() {
          process.exitCode = 1;
          stop();
        },
      });
      await consumer.start();
      console.log(name, 'worker started with group', config.groupId);
      if (!shutdown.signal.aborted) {
        await new Promise((resolve) => shutdown.signal.addEventListener('abort', resolve, { once: true }));
      }
    }
  } catch (error) {
    console.error(name, 'worker failed during', stage, stage === 'configuration' ? error.message : '');
    process.exitCode = 1;
  } finally {
    stop();
    // Drain any active handler before closing its storage or DLQ producer.
    await consumer?.disconnect().catch(() => { process.exitCode = 1; });
    const results = await Promise.allSettled([
      producer?.disconnect(), redis?.isOpen && redis.close(), mongoose.disconnect(),
    ]);
    if (results.some((r) => r.status === 'rejected')) process.exitCode = 1;
    clearTimeout(deadline);
  }
}
