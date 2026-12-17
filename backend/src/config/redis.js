import { createClient } from 'redis';

// Pub/sub needs its own connection. After startup let node-redis restore
// subscriptions across outages. Command clients retain their bounded retries.
export function createRedisConnection(url, { subscriber = false } = {}) {
  let connected = false;
  const client = createClient({
    url,
    disableOfflineQueue: true,
    commandsQueueMaxLength: 1000,
    commandOptions: { timeout: 3000 },
    socket: {
      connectTimeout: 3000,
      reconnectStrategy(attempt) {
        if (attempt >= 4) return subscriber && connected ? 5000 : false;
        return 250 * (2 ** attempt);
      },
    },
  });
  client.once('ready', () => { connected = true; });
  client.on('error', () => console.error('Redis connection error.'));
  client.on('reconnecting', () => console.warn('Retrying Redis connection.'));
  return client;
}
