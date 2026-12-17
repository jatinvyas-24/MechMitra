import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import { connectDatabase, withTransaction } from '../src/config/database.js';
import { infrastructureConfig } from '../src/config/infrastructure.js';
import { attachSocketServer } from '../src/config/socket.js';
import { createInfrastructure } from '../src/infrastructure.js';

// Only use the loopback ports in compose.yaml. Do not load backend/.env.
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27018/mechmitra_phase1_check?replicaSet=rs0&directConnection=true';
mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);
const { default: app } = await import('../src/app.js');
const config = infrastructureConfig({
  DISPATCH_INFRA_ENABLED: 'true',
  KAFKA_BROKERS: process.argv.includes('--audit') || process.argv.includes('--test-broker')
    ? '127.0.0.1:19092' : '127.0.0.1:9092',
  REDIS_URL: (process.argv.includes('--audit') ? 'redis://127.0.0.1:16389' : 'redis://127.0.0.1:16379'),
});

const server = createServer(app);
const runtime = createInfrastructure(config);
app.locals.infrastructure = runtime;
app.locals.io = attachSocketServer(server, config.origin, runtime.presence);
let stage = 'MongoDB';
try {
  await connectDatabase();
  stage = 'read-only replica set transaction';
  await withTransaction(async (session) => {
    await mongoose.connection.db.collection('phase1_probe').findOne({}, { session, projection: { _id: 1 } });
  });
  console.log('Read-only MongoDB transaction committed.');
  await runtime.connect((name) => { stage = name; });
  stage = 'HTTP readiness';
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/health';
  const health = await fetch(url);
  assert.deepEqual(await health.json(), { status: 'ok', database: 'connected' });
  const response = await fetch(url + '/ready');
  const status = await response.json();
  console.log(status);
  assert.equal(response.status, 200);
  for (const value of Object.values(status.checks)) assert.equal(value, true);
  app.locals.draining = true;
  assert.equal((await fetch(url + '/ready')).status, 503);
  console.log('Readiness and drain checks passed.');
} catch (error) {
  console.error('Local smoke test failed during', stage, error.name);
  process.exitCode = 1;
} finally {
  await app.locals.io.close();
  await Promise.all([runtime.disconnect(), mongoose.disconnect()]);
}
