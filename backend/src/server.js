import 'dotenv/config';
import { once } from 'node:events';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import app from './app.js';
import { connectDatabase } from './config/database.js';
import { infrastructureConfig } from './config/infrastructure.js';
import { attachSocketServer } from './config/socket.js';
import { createInfrastructure } from './infrastructure.js';
import { validateAuthConfig } from './services/authService.js';

const server = createServer(app);
let stopping;
let stage = 'configuration';

async function start() {
  validateAuthConfig();
  const config = infrastructureConfig();
  stage = 'MongoDB connection';
  await connectDatabase();
  stage = 'dispatch client initialization';
  app.locals.infrastructure = createInfrastructure(config);
  await app.locals.infrastructure.connect((name) => { stage = name; });
  if (app.locals.draining) return;
  stage = 'HTTP and Socket.IO startup';
  app.locals.io = attachSocketServer(server, config.origin);
  server.listen(config.port);
  await once(server, 'listening');
  console.log(`MechMitra API listening on port ${config.port}`);
}

async function shutdown() {
  app.locals.draining = true;
  const deadline = setTimeout(() => {
    console.error('Shutdown deadline exceeded.');
    process.exit(1);
  }, 15000);
  deadline.unref();
  await startup.catch(() => {});
  // Socket.IO closes its attached HTTP listener and drains active HTTP requests.
  try {
    await app.locals.io?.close();
  } catch {
    console.error('Unable to close Socket.IO cleanly.');
    process.exitCode = 1;
    server.close();
  }
  const results = await Promise.allSettled([
    app.locals.infrastructure?.disconnect(), mongoose.disconnect(),
  ]);
  if (results.some((result) => result.status === 'rejected')) {
    console.error('A connection failed to close cleanly.');
    process.exitCode = 1;
  } else {
    clearTimeout(deadline);
  }
}

function stop() {
  stopping ??= shutdown();
}

const startup = start();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
startup.catch((error) => {
  // Only configuration validators emit messages safe to display verbatim.
  console.error('Unable to start the API during', stage, stage === 'configuration' ? error.message : '');
  process.exitCode = 1;
  stop();
});
