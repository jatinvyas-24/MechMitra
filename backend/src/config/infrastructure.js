function invalid(name) {
  throw new Error(`Invalid or missing ${name} configuration.`);
}

function flag(name, value = 'false') {
  if (value !== 'false' && value !== 'true') invalid(name);
  return value === 'true';
}

function integer(name, value, max) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) invalid(name);
  return Number(value);
}

function url(name, value, protocols) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    invalid(name);
  }
  if (!protocols.includes(parsed.protocol) || !parsed.hostname) invalid(name);
  return parsed;
}

// A separate provisioning identity needs no API, database or Redis credentials.
export function kafkaConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const brokers = (env.KAFKA_BROKERS ?? '').split(',').map((value) => value.trim());
  for (const broker of brokers) {
    if (!/^(?:[\w.-]+|\[[\da-f:]+\]):[1-9]\d{0,4}$/i.test(broker)
      || Number(broker.split(':').at(-1)) > 65535) invalid('KAFKA_BROKERS');
  }
  const clientId = env.KAFKA_CLIENT_ID ?? 'mechmitra-api';
  if (!/^[\w.-]{1,128}$/.test(clientId)) invalid('KAFKA_CLIENT_ID');
  const ssl = flag('KAFKA_SSL', env.KAFKA_SSL);
  const mechanism = env.KAFKA_SASL_MECHANISM;
  const username = env.KAFKA_SASL_USERNAME;
  const password = env.KAFKA_SASL_PASSWORD;
  if (mechanism || username || password || production) {
    if (!ssl || !['plain', 'scram-sha-256', 'scram-sha-512'].includes(mechanism)
      || !username || !password) invalid('Kafka TLS/SASL');
  }

  const partitions = integer('KAFKA_TOPIC_PARTITIONS', env.KAFKA_TOPIC_PARTITIONS ?? '3', 10000);
  const replicationFactor = integer('KAFKA_REPLICATION_FACTOR', env.KAFKA_REPLICATION_FACTOR ?? '1', 32767);
  const minISR = integer('KAFKA_MIN_IN_SYNC_REPLICAS', env.KAFKA_MIN_IN_SYNC_REPLICAS ?? '1', replicationFactor);
  if (production && (replicationFactor < 3 || minISR < 2)) invalid('Kafka replication/minimum ISR');
  return {
    kafka: { brokers, clientId, ssl, ...(mechanism && { sasl: { mechanism, username, password } }) },
    topics: { partitions, replicationFactor, minISR },
  };
}

function heartbeatTtl(env) {
  const seconds = integer('MECHANIC_HEARTBEAT_TTL_SECONDS', env.MECHANIC_HEARTBEAT_TTL_SECONDS ?? '90', 600);
  if (seconds < 45) invalid('MECHANIC_HEARTBEAT_TTL_SECONDS');
  return seconds;
}

function redisUrl(env) {
  const redis = url('REDIS_URL', env.REDIS_URL, ['redis:', 'rediss:']);
  if (env.NODE_ENV === 'production' && (redis.protocol !== 'rediss:' || !redis.password)) invalid('Redis TLS/auth');
  return env.REDIS_URL;
}

function socketKey(env) {
  const key = env.SOCKET_REDIS_KEY ?? 'mechmitra.socket.v1';
  if (!/^[\w.-]{1,128}$/.test(key)) invalid('SOCKET_REDIS_KEY');
  return key;
}

function matchingRadius(env) {
  const radiusKm = Number(env.MATCHING_RADIUS_KM ?? '5');
  if (!(radiusKm > 0 && Number.isFinite(radiusKm))) invalid('MATCHING_RADIUS_KM');
  return radiusKm;
}

export const defaultRequestSeconds = 120;

export function expiryConfig(env = process.env) {
  if (env.NODE_ENV === 'production') validateProductionMongo(env.MONGODB_URI);
  return {
    pollMs: integer('EXPIRY_POLL_MS', env.EXPIRY_POLL_MS ?? '1000', 60000),
    batchSize: integer('EXPIRY_BATCH_SIZE', env.EXPIRY_BATCH_SIZE ?? '100', 500),
  };
}

export function infrastructureConfig(env = process.env) {
  const enabled = flag('DISPATCH_INFRA_ENABLED', env.DISPATCH_INFRA_ENABLED);
  const port = integer('PORT', env.PORT ?? '3000', 65535);
  const origin = url('CLIENT_ORIGIN', env.CLIENT_ORIGIN || 'http://localhost:5173', ['http:', 'https:']);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) invalid('CLIENT_ORIGIN');
  const presenceEnabled = flag('MECHANIC_PRESENCE_ENABLED', env.MECHANIC_PRESENCE_ENABLED);
  const heartbeatSeconds = heartbeatTtl(env);
  const requestSeconds = integer('REPAIR_REQUEST_TTL_SECONDS', env.REPAIR_REQUEST_TTL_SECONDS ?? String(defaultRequestSeconds), 86400);
  const config = { enabled, port, origin: origin.origin, heartbeatSeconds, requestSeconds };
  if (!enabled && !presenceEnabled) return config;

  const production = env.NODE_ENV === 'production';
  if (production) {
    if (origin.protocol !== 'https:') invalid('HTTPS CLIENT_ORIGIN');
    validateProductionMongo(env.MONGODB_URI);
  }
  return {
    ...config, production, redisUrl: redisUrl(env),
    ...(enabled && { ...kafkaConfig(env), socketKey: socketKey(env), radiusKm: matchingRadius(env) }),
  };
}

function validateProductionMongo(uri = '') {
  const options = new URLSearchParams(uri.split('?')[1]?.toLowerCase());
  const tls = options.get('tls') ?? options.get('ssl') ?? String(uri.startsWith('mongodb+srv://'));
  if (tls !== 'true' || !/^mongodb(?:\+srv)?:\/\/[^/]+@/.test(uri)
    || ['tlsinsecure', 'tlsallowinvalidcertificates', 'tlsallowinvalidhostnames'].some((key) => options.get(key) === 'true')) {
    invalid('MongoDB TLS/auth');
  }
}

export function outboxConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production) validateProductionMongo(env.MONGODB_URI);
  const leaseSeconds = integer('OUTBOX_LEASE_SECONDS', env.OUTBOX_LEASE_SECONDS ?? '60', 3600);
  if (leaseSeconds < 10) invalid('OUTBOX_LEASE_SECONDS');
  return {
    ...kafkaConfig(env), production, leaseMs: leaseSeconds * 1000,
    pollMs: integer('OUTBOX_POLL_MS', env.OUTBOX_POLL_MS ?? '1000', 60000),
    maxRetryMs: integer('OUTBOX_MAX_RETRY_SECONDS', env.OUTBOX_MAX_RETRY_SECONDS ?? '60', 3600) * 1000,
  };
}

export function matchingConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production) validateProductionMongo(env.MONGODB_URI);
  const groupId = env.MATCHING_GROUP_ID ?? 'mechmitra.matching.v1';
  if (!/^[\w.-]{1,128}$/.test(groupId)) invalid('MATCHING_GROUP_ID');
  return {
    ...kafkaConfig(env), production, groupId, radiusKm: matchingRadius(env), socketKey: socketKey(env),
    redisUrl: redisUrl(env), heartbeatSeconds: heartbeatTtl(env),
    batchSize: integer('MATCHING_BATCH_SIZE', env.MATCHING_BATCH_SIZE ?? '100', 500),
    maxAttempts: integer('MATCHING_MAX_ATTEMPTS', env.MATCHING_MAX_ATTEMPTS ?? '5', 10),
  };
}

export function notificationConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production) validateProductionMongo(env.MONGODB_URI);
  const groupId = env.NOTIFICATION_GROUP_ID ?? 'mechmitra.notifications.worker.v1';
  if (!/^[\w.-]{1,128}$/.test(groupId) || groupId === (env.MATCHING_GROUP_ID ?? 'mechmitra.matching.v1')) {
    invalid('NOTIFICATION_GROUP_ID');
  }
  return {
    ...kafkaConfig(env), production, groupId, socketKey: socketKey(env), redisUrl: redisUrl(env),
    heartbeatSeconds: heartbeatTtl(env),
    batchSize: integer('NOTIFICATION_BATCH_SIZE', env.NOTIFICATION_BATCH_SIZE ?? '100', 500),
    maxAttempts: integer('NOTIFICATION_MAX_ATTEMPTS', env.NOTIFICATION_MAX_ATTEMPTS ?? '5', 10),
  };
}
