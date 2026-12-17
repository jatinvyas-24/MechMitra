import { retry } from './client.js';
import { decodeEvent, topics } from './events.js';

// Workers own their group and lifecycle. No business handler runs in the API.
export function createEventConsumer(kafka, { groupId, topic, handle, onInvalid, onCrash, batch, concurrency = 1 }) {
  if (!groupId?.trim() || !Object.values(topics).includes(topic)
    || (batch ? typeof batch.handle !== 'function' : typeof handle !== 'function')) {
    throw new TypeError('A consumer needs a group, a known topic and an event handler.');
  }
  const consumer = kafka.consumer({ groupId, allowAutoTopicCreation: false, retry });
  consumer.on(consumer.events.CRASH, ({ payload }) => {
    console.error('Kafka consumer stopped.');
    onCrash?.(payload.error);
  });
  function commit(partition, offset) {
    return consumer.commitOffsets([{ topic, partition, offset: (BigInt(offset) + 1n).toString() }]);
  }

  async function eachBatch({ batch: records, heartbeat, resolveOffset, isRunning, isStale }) {
    const { partition, messages } = records;
    for (let start = 0; start < messages.length; start += batch.size) {
      if (!isRunning() || isStale()) return;
      const page = messages.slice(start, start + batch.size);
      await batch.handle(page, { topic, partition, heartbeat });
      if (!isRunning() || isStale()) return;
      const { offset } = page.at(-1);
      await commit(partition, offset);
      resolveOffset(offset);
      await heartbeat();
    }
  }
  return {
    async start() {
      try {
        await consumer.connect();
        await consumer.subscribe({ topic, fromBeginning: true });
        if (batch) {
          return await consumer.run({
            autoCommit: false, eachBatchAutoResolve: false, eachBatch,
            partitionsConsumedConcurrently: batch.concurrency,
          });
        }
        await consumer.run({
          autoCommit: false,
          partitionsConsumedConcurrently: concurrency,
          async eachMessage({ topic, partition, message, heartbeat }) {
            const source = { topic, partition, offset: message.offset, heartbeat };
            let event;
            try {
              event = decodeEvent(topic, message);
            } catch (error) {
              if (!onInvalid) throw error;
              await onInvalid(source);
            }
            if (event) await handle(event, source);
            // Both business effects and dead letters must be durable before this commit.
            await commit(partition, message.offset);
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
