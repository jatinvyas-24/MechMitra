import assert from 'node:assert/strict';
import test from 'node:test';
import { expiryConfig, infrastructureConfig, matchingConfig } from '../src/config/infrastructure.js';
import Repair from '../src/models/Repair.js';
import { dueSearches } from '../src/services/repairExpiry.js';
import { projectAssignment } from '../src/services/mechanicPresence.js';
import { emitRepairState } from '../src/sockets/offerEvents.js';

test('120 second default, validated overrides and a shared Socket.IO key', () => {
  assert.equal(infrastructureConfig({}).requestSeconds, 120);
  assert.equal(infrastructureConfig({ REPAIR_REQUEST_TTL_SECONDS: '30' }).requestSeconds, 30);
  assert.throws(() => infrastructureConfig({ REPAIR_REQUEST_TTL_SECONDS: '0' }), /TTL/);
  assert.deepEqual(expiryConfig({}), { batchSize: 100, pollMs: 1000 });
  assert.throws(() => expiryConfig({ EXPIRY_BATCH_SIZE: '501' }), /BATCH/);
  assert.throws(() => expiryConfig({ EXPIRY_POLL_MS: '-1' }), /POLL/);
  const config = matchingConfig({ KAFKA_BROKERS: 'localhost:9092', REDIS_URL: 'redis://localhost:6379', SOCKET_REDIS_KEY: 'test' });
  assert.equal(config.socketKey, 'test');
});

test('the deadline query uses the existing non-TTL index and bounded pages', () => {
  const cutoff = new Date();
  const query = dueSearches(cutoff, 25);
  assert.deepEqual(query.getFilter(), {
    status: 'requested', assignedMechanicId: null, assignedAt: null, mechanic: null, expiresAt: { $lte: cutoff },
  });
  assert.deepEqual(query.getOptions().hint, { status: 1, expiresAt: 1 });
  assert.equal(query.getOptions().limit, 25);
  assert.ok(Repair.schema.indexes().every(([, options]) => options.expireAfterSeconds == null));
});

test('assignment packets for all parties enter one pipeline, and failures propagate', async () => {
  const channels = [];
  const pipeline = {
    publish(channel) { channels.push(channel); },
    async execAsPipeline() {
      assert.equal(channels.length, 4);
      throw new Error('Redis down');
    },
  };
  const targets = { customer: 'u', winner: 'w', mechanic: { name: 'Private' }, others: ['x', 'y'] };
  await assert.rejects(emitRepairState({ multi: () => pipeline }, 'test', {}, targets), /Redis down/);
  assert.deepEqual(channels.map((key) => key.split('#').at(-2)), ['user:u', 'mechanic:w', 'mechanic:x', 'mechanic:y']);
});

test('an expired presence hash still triggers GEO cleanup and a revision fence', async (t) => {
  t.mock.method(Repair, 'exists', () => ({ readConcern: async () => ({}) }));
  let writes = 0;
  await projectAssignment({ aggregateVersion: 2, payload: { requestId: 'a'.repeat(24), mechanicId: 'b'.repeat(24) } }, {
    isOpen: true, hmGet: async () => [null, null],
    eval: async (_script, { arguments: args }) => {
      writes++;
      assert.deepEqual(args.slice(4), ['busy', '']);
      return 1;
    },
  });
  assert.equal(writes, 1);
});
