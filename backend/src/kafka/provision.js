import 'dotenv/config';
import { kafkaConfig } from '../config/infrastructure.js';
import { createKafkaClient, ensureTopics } from './client.js';
import { topics } from './events.js';

let admin;
try {
  if (process.env.DISPATCH_INFRA_ENABLED !== 'true') throw new Error('Dispatch infrastructure disabled.');
  const config = kafkaConfig();
  admin = createKafkaClient(config.kafka).admin();
  await admin.connect();
  await ensureTopics(admin, config.topics);
  console.log('Verified Kafka topics:', Object.values(topics).join(', '));
} catch {
  console.error('Topic provisioning failed. Check DISPATCH_INFRA_ENABLED, broker access and replication settings.');
  process.exitCode = 1;
} finally {
  await admin?.disconnect();
}
