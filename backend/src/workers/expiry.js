import 'dotenv/config';
import { setTimeout as sleep } from 'node:timers/promises';
import mongoose from 'mongoose';
import { checkDatabase, connectDatabase } from '../config/database.js';
import { expiryConfig } from '../config/infrastructure.js';
import { ensureRepairIndexes } from '../config/repairIndexes.js';
import { expireBatch } from '../services/repairExpiry.js';
import { dispatchLog } from '../services/dispatchMetrics.js';

const shutdown = new AbortController();
const once = process.argv.includes('--once');
let deadline;
function stop() {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  deadline = setTimeout(() => process.exit(1), 30000).unref();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

try {
  const { batchSize, pollMs } = expiryConfig();
  await connectDatabase();
  if (!(await checkDatabase()).transactions) throw new Error('Replica set required');
  await ensureRepairIndexes();
  console.log('Repair expiry worker started.');
  let failures = 0;
  while (!shutdown.signal.aborted) {
    let delay = pollMs;
    try {
      const { scanned, expired } = await expireBatch(batchSize, shutdown.signal);
      if (once || expired) console.log('Repair expiry pass', { scanned, expired });
      if (once) break;
      failures = 0;
      if (scanned === batchSize) continue;
    } catch (error) {
      if (once) throw error;
      delay = Math.min(30000, 1000 * 2 ** Math.min(failures++, 5));
      dispatchLog('warn', 'expiry.retry', { delayMs: delay, code: error.code ?? error.name });
    }
    await sleep(delay, undefined, { signal: shutdown.signal });
  }
} catch (error) {
  if (!shutdown.signal.aborted || error.name !== 'AbortError') {
    console.error('Repair expiry worker failed. Check MongoDB replica set, indexes and expiry settings.', error.code ?? error.name);
    process.exitCode = 1;
  }
} finally {
  await mongoose.disconnect();
  clearTimeout(deadline);
}
