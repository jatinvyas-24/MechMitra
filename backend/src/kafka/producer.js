import { retry } from './client.js';
import { eventRoute } from './events.js';

export function createEventProducer(kafka) {
  const producer = kafka.producer({
    allowAutoTopicCreation: false, idempotent: true, maxInFlightRequests: 1, retry,
  });
  async function publishBatch(events) {
    const { topic } = eventRoute(events[0]);
    const messages = events.map((event) => {
      const route = eventRoute(event);
      if (route.topic !== topic) throw new TypeError('Expected a single Kafka topic.');
      return { key: route.key, value: JSON.stringify(event) };
    });
    return producer.send({ topic, acks: -1, timeout: 8000, messages });
  }
  return {
    connect: () => producer.connect(),
    disconnect: () => producer.disconnect(),
    publish: (event) => publishBatch([event]),
    publishBatch,
  };
}
