import { retry } from './client.js';
import { eventRoute } from './events.js';

export function createEventProducer(kafka) {
  const producer = kafka.producer({
    allowAutoTopicCreation: false, idempotent: true, maxInFlightRequests: 1, retry,
  });
  return {
    connect: () => producer.connect(),
    disconnect: () => producer.disconnect(),
    async publish(event) {
      const { topic, key } = eventRoute(event);
      return producer.send({
        topic, acks: -1, timeout: 8000,
        messages: [{ key, value: JSON.stringify(event) }],
      });
    },
  };
}
