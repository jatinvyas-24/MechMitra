import assert from 'node:assert/strict';
import test from 'node:test';
import { outboxConfig } from '../src/config/infrastructure.js';
import { ensureRepairIndexes } from '../src/config/repairIndexes.js';
import Repair, { dispatchStatus } from '../src/models/Repair.js';
import { parseRepair } from '../src/services/repairRequest.js';
import { backoffMs } from '../src/services/outboxPublisher.js';

const body = {
  vehicleType: 'Bike', preference: 'Normal', serviceType: 'Tyre Puncture',
  problem: 'Tyre Puncture', position: [77, 28],
};

test('normalize legacy and current forms to the same GeoJSON and fingerprint', () => {
  const parsed = parseRepair(body, 'abc-123');
  assert.deepEqual(parsed.location, { type: 'Point', coordinates: [77, 28] });
  const legacy = { ...body, description: '  ', photos: [] };
  delete legacy.serviceType;
  assert.equal(parsed.requestHash, parseRepair(legacy).requestHash);
  assert.notEqual(parsed.requestHash, parseRepair({ ...body, position: [77, 27] }, 'abc-123').requestHash);
  assert.equal(parseRepair({ ...body, serviceType: 'Other', problem: ' Belt noise ' }, 'abc').problem, 'Belt noise');
});

test('reject invalid fields, identity overrides, unknown services and malformed idempotency keys', () => {
  for (const patch of [
    { customer: 'other' }, { mechanic: 'x' }, { status: 'accepted' }, { expiresAt: 0 },
    { preference: 'free' }, { vehicleType: 'Truck' }, { description: 'x'.repeat(2001) },
    { serviceType: 'Invalid' }, { serviceType: 'Other', problem: ' ' }, { problem: 'Battery Issue' },
    { photos: ['not-a-jpeg'] }, { position: [180.1, 0] }, { position: [12, 91] },
    { position: ['77', 28] }, { position: [NaN, 0] }, { position: [1, 2, 3] }, { position: null },
  ]) assert.throws(() => parseRepair({ ...body, ...patch }, 'a'), { statusCode: 400 });
  for (const key of [undefined, null, '', 'bad key', 'a'.repeat(129), 'key, another']) {
    assert.throws(() => parseRepair(body, key), { statusCode: 400 });
  }
});

test('legacy repair stages map to dispatch states without expiring assigned jobs', () => {
  assert.equal(dispatchStatus({ status: 'requested' }), 'SEARCHING');
  assert.equal(dispatchStatus({ status: 'requested', expiresAt: new Date(0) }), 'EXPIRED');
  for (const status of ['accepted', 'on_the_way', 'arrived', 'repairing']) {
    assert.equal(dispatchStatus({ status, expiresAt: new Date(0) }), 'ASSIGNED');
  }
  for (const status of ['cancelled', 'expired', 'completed']) {
    assert.equal(dispatchStatus({ status }), status.toUpperCase());
  }
});

test('retry delay grows exponentially up to a cap and worker needs no Redis settings', () => {
  assert.deepEqual([1, 2, 3, 4, 2300].map((n) => backoffMs(n, 7000)), [1000, 2000, 4000, 7000, 7000]);
  const env = { KAFKA_BROKERS: '127.0.0.1:9092' };
  assert.equal(outboxConfig(env).leaseMs, 60000);
  assert.throws(() => outboxConfig({ ...env, OUTBOX_LEASE_SECONDS: '2' }));
  assert.throws(() => outboxConfig({ ...env, OUTBOX_POLL_MS: '0' }));
});

test('index preflight stops on conflicting records before any index changes', async (t) => {
  t.mock.method(Repair, 'listIndexes', async () => []);
  t.mock.method(Repair, 'aggregate', () => ({ allowDiskUse: async () => [{ count: 2 }] }));
  const create = t.mock.method(Repair, 'createIndexes', async () => {});
  await assert.rejects(ensureRepairIndexes(), /Duplicates found/);
  assert.equal(create.mock.callCount(), 0);
});
