import { createClient } from 'redis';

// One command connection per process. Callers own its lifecycle.
export function createRedisConnection(url) {
  const client = createClient({
    url,
    disableOfflineQueue: true,
    commandsQueueMaxLength: 1000,
    commandOptions: { timeout: 3000 },
    socket: {
      connectTimeout: 3000,
      reconnectStrategy: (attempt) => attempt >= 4 ? false : 250 * (2 ** attempt),
    },
  });
  client.on('error', () => console.error('Redis connection error.'));
  client.on('reconnecting', () => console.warn('Retrying Redis connection.'));
  return client;
}
