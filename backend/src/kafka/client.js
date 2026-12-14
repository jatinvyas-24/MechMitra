import kafkaJs from 'kafkajs';
import { topics } from './events.js';

const { Kafka, ConfigResourceTypes, logLevel } = kafkaJs;
const names = Object.values(topics);
const minISRKey = 'min.insync.replicas';

export const retry = {
  initialRetryTime: 250, maxRetryTime: 2500, retries: 4,
  restartOnFailure: async () => false,
};

export function createKafkaClient(options) {
  return new Kafka({
    ...options, retry, connectionTimeout: 3000, requestTimeout: 8000,
    // Do not log connection strings, SASL options or message bodies.
    logLevel: logLevel.ERROR,
    logCreator: () => () => console.error('Kafka client error.'),
  });
}

export async function ensureTopics(admin, settings) {
  const existing = new Set(await admin.listTopics());
  const missing = names.filter((topic) => !existing.has(topic));
  if (missing.length) {
    await admin.createTopics({
      waitForLeaders: true,
      topics: missing.map((topic) => ({
        topic,
        numPartitions: settings.partitions,
        replicationFactor: settings.replicationFactor,
        configEntries: [{ name: minISRKey, value: String(settings.minISR) }],
      })),
    });
  }
  await checkTopics(admin, settings);
}

export async function checkTopics(admin, settings) {
  const metadata = await admin.fetchTopicMetadata({ topics: names });
  const { resources } = await admin.describeConfigs({
    resources: names.map((name) => ({ type: ConfigResourceTypes.TOPIC, name, configNames: [minISRKey] })),
  });
  for (const name of names) {
    const partitions = metadata.topics.find((item) => item.name === name)?.partitions;
    const resource = resources.find((item) => item.resourceName === name);
    const minISR = Number(resource?.configEntries.find((entry) => entry.configName === minISRKey)?.configValue);
    if (!resource || resource.errorCode || !(minISR >= settings.minISR)
      || !partitions || partitions.length < settings.partitions
      || partitions.some((p) => p.partitionErrorCode || p.leader < 0
        || p.replicas.length < settings.replicationFactor || p.isr.length < minISR)) {
      throw new Error(`Kafka topic unavailable or under-replicated: ${name}`);
    }
  }
}
