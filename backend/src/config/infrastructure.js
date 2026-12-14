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

export function infrastructureConfig(env = process.env) {
  const enabled = flag('DISPATCH_INFRA_ENABLED', env.DISPATCH_INFRA_ENABLED);
  const port = integer('PORT', env.PORT ?? '3000', 65535);
  const origin = url('CLIENT_ORIGIN', env.CLIENT_ORIGIN || 'http://localhost:5173', ['http:', 'https:']);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) invalid('CLIENT_ORIGIN');
  const config = { enabled, port, origin: origin.origin };
  if (!enabled) return config;

  const production = env.NODE_ENV === 'production';
  const redis = url('REDIS_URL', env.REDIS_URL, ['redis:', 'rediss:']);
  if (production) {
    if (origin.protocol !== 'https:') invalid('HTTPS CLIENT_ORIGIN');
    if (redis.protocol !== 'rediss:' || !redis.password) invalid('Redis TLS/auth');
    const uri = env.MONGODB_URI ?? '';
    const options = new URLSearchParams(uri.split('?')[1]?.toLowerCase());
    const tls = options.get('tls') ?? options.get('ssl') ?? String(uri.startsWith('mongodb+srv://'));
    if (tls !== 'true' || !/^mongodb(?:\+srv)?:\/\/[^/]+@/.test(uri)
      || ['tlsinsecure', 'tlsallowinvalidcertificates', 'tlsallowinvalidhostnames'].some((key) => options.get(key) === 'true')) {
      invalid('MongoDB TLS/auth');
    }
  }
  return { ...config, production, redisUrl: env.REDIS_URL, ...kafkaConfig(env) };
}
