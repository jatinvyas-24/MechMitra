// Test-only process supervisor. Crash barriers pause after real durable work,
// immediately before outbox settlement or Kafka offset commit.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import nodemailer from 'nodemailer';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { infrastructureConfig, matchingConfig } from '../src/config/infrastructure.js';
import { attachSocketServer } from '../src/config/socket.js';
import { createInfrastructure } from '../src/infrastructure.js';
import { createMatchingConsumer } from '../src/kafka/matchingConsumer.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import { startMetrics } from '../src/services/dispatchMetrics.js';
import { matchRepair } from '../src/services/matchRepair.js';
import { runDispatchWorker } from '../src/workers/dispatchWorker.js';

const role = process.argv[2];
const audit = process.env.LAB_KIND === 'audit';
const measure = (kind, details = {}) => {
  if (process.connected) process.send({ measurement: { kind, at: performance.timeOrigin + performance.now(), ...details } });
};
let barrier;
if (!process.send || !process.env.MONGODB_URI?.startsWith('mongodb://127.0.0.1:27018/mechmitra_phase8_')) {
  throw new Error('Use the isolated dispatch test runner');
}

function sample() {
  const cpu = process.cpuUsage();
  process.send?.({ cpu: cpu.user + cpu.system, rss: process.memoryUsage.rss() });
}
const timer = setInterval(sample, 500).unref();
process.on('message', (cmd) => {
  if (role === 'api' && Number.isSafeInteger(cmd.size) && cmd.size > 0) {
    const waiting = [];
    const timer = setTimeout(() => {
      barrier = null;
      process.send({ released: -1 });
      waiting.forEach((resume) => resume());
    }, 12000);
    barrier = (resume) => {
      waiting.push(resume);
      if (waiting.length !== cmd.size) return;
      clearTimeout(timer);
      barrier = null;
      process.send({ released: waiting.length });
      waiting.forEach((run) => run());
    };
    process.send({ armed: true });
  }
  if (cmd === 'stop') {
    clearInterval(timer);
    process.disconnect();
    process.emit('SIGTERM');
  }
});
function pause() {
  process.send({ paused: true });
  return new Promise(() => {});
}

if (role === 'api') {
  if (audit) {
    // No external messages. The app still generates, hashes and validates the code.
    Object.assign(process.env, { SMTP_HOST: 'invalid', SMTP_USER: 'test', SMTP_PASS: 'test', MAIL_FROM: 'test@example.invalid' });
    nodemailer.createTransport = () => ({
      verify: async () => true,
      async sendMail({ text }) { process.send({ mailCode: text.match(/OTP: (\d{6})/)[1] }); },
    });
  }
  const config = infrastructureConfig();
  await connectDatabase();
  const runtime = createInfrastructure(config);
  await runtime.connect();
  app.locals.infrastructure = runtime;
  app.locals.repairOptions = { dispatch: true, standalone: false, requestSeconds: config.requestSeconds, radiusKm: config.radiusKm };
  const context = new AsyncLocalStorage();
  const transaction = mongoose.connection.transaction.bind(mongoose.connection);
  mongoose.connection.transaction = async (...args) => {
    const start = performance.now();
    try { return await transaction(...args); }
    finally { measure('transaction', { action: context.getStore(), ms: performance.now() - start }); }
  };
  const server = createServer((req, res) => {
    const action = req.method === 'POST' && req.url === '/api/repairs' ? 'create'
      : req.url.endsWith('/accept') ? 'accept' : 'other';
    if (audit && action === 'create') measure('ingress');
    const handle = () => context.run(action, () => app(req, res));
    if (barrier && action === 'accept') barrier(handle);
    else handle();
  });
  const io = attachSocketServer(server, config.origin, runtime.presence, runtime.socketAdapter);
  app.locals.io = io;
  server.listen(Number(process.env.LAB_PORT) || 0, '127.0.0.1');
  await once(server, 'listening');
  const stopMetrics = startMetrics();
  process.once('SIGTERM', async () => {
    await io.close();
    await runtime.disconnect();
    await mongoose.disconnect();
    stopMetrics();
  });
  process.send({ port: server.address().port });
} else if (role === 'crash-consumer' || (role === 'matching' && audit)) {
  await runDispatchWorker('Matching', matchingConfig, (kafka, options) => createMatchingConsumer(kafka, {
    ...options,
    async match(event, ...args) {
      await matchRepair(event, ...args);
      if (audit) measure('matched', { id: event.aggregateId });
      if (event.aggregateId === process.env.TEST_REQUEST) await pause();
    },
  }));
} else if (role === 'crash-publisher' || role === 'outbox') {
  if (audit) {
    const update = OutboxEvent.updateMany.bind(OutboxEvent);
    OutboxEvent.updateMany = (filter, change, options) => {
      if (change.$set?.status === 'published') measure('ack', { rows: filter._id.$in.map(String) });
      return update(filter, change, options);
    };
  }
  if (role === 'crash-publisher') {
    const update = OutboxEvent.updateMany.bind(OutboxEvent);
    OutboxEvent.updateMany = (filter, change, options) => change.$set?.status === 'published'
      ? pause() : update(filter, change, options);
  }
  await import('../src/workers/outbox.js');
} else if (role === 'matching') {
  await import('../src/workers/matching.js');
} else if (role === 'notifications') {
  await import('../src/workers/notifications.js');
} else if (role === 'expiry') {
  await import('../src/workers/expiry.js');
} else throw new Error('Invalid dispatch test role');
