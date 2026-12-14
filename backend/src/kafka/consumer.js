import { retry } from './client.js';
import { decodeEvent, topics } from './events.js';

// Future workers own their group and lifecycle. No business handler runs in the API.
export function createEventConsumer(kafka, { groupId, topic, handle, onCrash }) {
  if (!groupId?.trim() || !Object.values(topics).includes(topic) || typeof handle !== 'function') {
    throw new TypeError('A consumer needs a group, a known topic and an event handler.');
  }
  const consumer = kafka.consumer({ groupId, allowAutoTopicCreation: false, retry });
  consumer.on(consumer.events.CRASH, ({ payload }) => {
    console.error('Kafka consumer stopped.');
    onCrash?.(payload.error);
  });
  return {
    async start() {
      try {
        await consumer.connect();
        await consumer.subscribe({ topic, fromBeginning: true });
        await consumer.run({
          autoCommit: false,
          async eachMessage({ topic, partition, message, heartbeat }) {
            const event = decodeEvent(topic, message);
            // Resolve only after the handler has made its effects durable.
            await handle(event, { topic, partition, offset: message.offset, heartbeat });
            await consumer.commitOffsets([{
              topic, partition, offset: (BigInt(message.offset) + 1n).toString(),
            }]);
          },
        });
      } catch (error) {
        await consumer.disconnect();
        throw error;
      }
    },
    disconnect: () => consumer.disconnect(),
  };
}
