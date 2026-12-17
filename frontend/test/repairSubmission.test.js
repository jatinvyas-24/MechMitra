import assert from "node:assert/strict";
import test from "node:test";
import { prepareSubmission } from "../src/repairs/repairSubmission.js";

test("a retry preserves one idempotency key, photo encoding and exact initial GPS fix", async () => {
  let captures = 0;
  let conversions = 0;
  const form = {
    fields: { vehicleType: "Car", problem: "Battery Issue" },
    files: ["photo"], location: { status: "idle" },
    preparePhoto: async () => "jpeg-" + ++conversions,
    locate: async () => ({ longitude: 77, latitude: ++captures }),
  };
  const first = await prepareSubmission(null, form);
  assert.deepEqual(first.body.position, [77, 1]);
  const retry = await prepareSubmission(first, { ...form, location: first.location });
  assert.equal(retry, first);
  assert.equal(captures, 1);
  assert.equal(conversions, 1);
  for (const change of [{ files: [] }, { location: {} }, { fields: { ...form.fields, description: "changed" } }]) {
    const next = await prepareSubmission(first, { ...form, location: first.location, ...change });
    assert.notEqual(first.key, next.key);
    assert.notDeepEqual(first.body.position, next.body.position);
  }
});

test("the form cannot prepare a request without GPS", async () => {
  const result = await prepareSubmission(null, { files: [], fields: {}, locate: async () => null });
  assert.equal(result, null);
});
