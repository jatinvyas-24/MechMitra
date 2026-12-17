import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/database.js';
import { matchingConfig, notificationConfig } from '../src/config/infrastructure.js';
import { createRedisConnection } from '../src/config/redis.js';
import { createKafkaClient } from '../src/kafka/client.js';
import { dispatchSnapshot } from '../src/services/dispatchMonitor.js';
import { dispatchLog } from '../src/services/dispatchMetrics.js';

let admin;
let redis;
try {
  mongoose.set('autoCreate', false);
  mongoose.set('autoIndex', false);
  const config = matchingConfig();
  const notifications = notificationConfig();
  await connectDatabase();
  admin = createKafkaClient(config.kafka).admin();
  redis = createRedisConnection(config.redisUrl);
  await admin.connect();
  await redis.connect();
  dispatchLog('info', 'dispatch.snapshot', await dispatchSnapshot(admin, redis, config.groupId, notifications.groupId));
} catch (error) {
  dispatchLog('error', 'dispatch.monitor_failed', { code: error.code ?? error.name });
  process.exitCode = 1;
} finally {
  await Promise.allSettled([admin?.disconnect(), redis?.isOpen && redis.close(), mongoose.disconnect()]);
}
