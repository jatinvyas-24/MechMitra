import 'dotenv/config';
import { setTimeout as sleep } from 'node:timers/promises';
import mongoose from 'mongoose';
import { checkDatabase, connectDatabase } from '../config/database.js';
import { outboxConfig } from '../config/infrastructure.js';
import { checkTopics, createKafkaClient, ensureTopics } from '../kafka/client.js';
import { createEventProducer } from '../kafka/producer.js';
import { backoffMs, publishNext } from '../services/outboxPublisher.js';
import { dispatchLog } from '../services/dispatchMetrics.js';

const shutdown = new AbortController();
let producer;
let deadline;

function stop() {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  // If forced to exit in flight, another worker can reclaim the expiring lease.
  deadline = setTimeout(() => process.exit(1), 30000).unref();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

async function pause(ms) {
  try {
    await sleep(ms, undefined, { signal: shutdown.signal });
  } catch (error) {
    if (!shutdown.signal.aborted) throw error;
  }
}

async function connectProducer(config) {
  const kafka = createKafkaClient(config.kafka);
  const admin = kafka.admin();
  try {
    await admin.connect();
    if (config.production) await checkTopics(admin, config.topics);
    else await ensureTopics(admin, config.topics);
  } finally {
    await admin.disconnect();
  }
  producer = createEventProducer(kafka);
  await producer.connect();
}

async function disconnectProducer() {
  const client = producer;
  producer = null;
  await client?.disconnect().catch(() => console.warn('Kafka disconnect failed.'));
}

async function run(config) {
  const once = process.argv.includes('--once');
  let failures = 0;
  while (!shutdown.signal.aborted) {
    try {
      if (!producer) await connectProducer(config);
      if (shutdown.signal.aborted) break;
      const result = await publishNext(producer, config);
      if (result === 'retry') throw new Error('Broker unavailable');
      if (once) {
        if (result === 'lost') throw new Error('Lease lost');
        return;
      }
      failures = 0;
      if (result === 'idle') await pause(config.pollMs);
      if (result === 'lost') dispatchLog('warn', 'outbox.lease_lost');
    } catch (error) {
      if (once) throw error;
      await disconnectProducer();
      if (shutdown.signal.aborted) break;
      const delay = backoffMs(++failures, config.maxRetryMs);
      dispatchLog('warn', 'outbox.retry', { failures, delayMs: delay });
      await pause(delay);
    }
  }
}

try {
  const config = outboxConfig();
  await connectDatabase();
  if (!(await checkDatabase()).transactions) throw new Error('Replica set required');
  console.log('Repair outbox worker started.');
  await run(config);
} catch {
  console.error('Outbox worker failed. Check MongoDB replica set and Kafka configuration.');
  process.exitCode = 1;
} finally {
  await disconnectProducer();
  await mongoose.disconnect();
  clearTimeout(deadline);
}
