import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createRepairSync, removeOffer, watchRepairState } from "../src/repairs/repairSync.js";
import { watchOffers } from "../src/repairs/offerInbox.js";

const hint = { requestId: "one", requestVersion: 2, eventId: "request-assigned:one" };
const expired = { ...hint, eventId: "request-expired:one" };
const incoming = [
  { _id: "one", offerId: "a", requestVersion: 1 },
  { _id: "two", offerId: "b", requestVersion: 1 },
  { _id: "legacy" },
];

test("losing and expired cards disappear before REST returns and cannot return from a stale snapshot", () => {
  for (const [action, packet] of [["repair:unavailable", hint], ["repair:expired", expired]]) {
    const sync = createRepairSync();
    const current = sync.snapshot({ incoming });
    assert.ok(sync.receive(action, packet));
    assert.deepEqual(removeOffer(current, packet).incoming, incoming.slice(1));
    assert.deepEqual(sync.snapshot({ incoming }).incoming, incoming.slice(1));
    assert.equal(sync.receive(action, packet), false);
  }
});

test("ignore old versions, repeated confirmations and malformed packets across refreshes", () => {
  const sync = createRepairSync();
  sync.snapshot({ active: { _id: "one", version: 2 } });
  assert.ok(sync.receive("repair:confirmed", hint));
  sync.snapshot({ active: { _id: "one", version: 2 } });
  assert.equal(sync.receive("repair:confirmed", hint), false);
  sync.snapshot({ job: { _id: "one", version: 4 } });
  assert.equal(sync.snapshot({ job: { _id: "one", version: 1 } }), null);
  assert.equal(sync.snapshot({ active: { _id: "one", version: 2 } }), null);
  assert.equal(sync.receive("repair:assigned", hint), false);
  assert.equal(sync.receive("repair:expired", { ...expired, requestVersion: 3 }), false);
  assert.equal(sync.receive("repair:expired", hint), false);
  assert.equal(sync.receive("repair:assigned", null), false);
});

test("customer and mechanic sockets refetch on connect, deduplicate across reconnects and clean up", () => {
  for (const name of ["repair:assigned", "repair:confirmed", "repair:unavailable", "repair:expired"]) {
    const socket = new EventEmitter();
    const sync = createRepairSync();
    let reads = 0;
    const reload = () => reads++;
    const stopOffers = watchOffers(socket, reload);
    const stopSync = watchRepairState(socket, (action, packet) => {
      if (sync.receive(action, packet)) reload();
    });
    const packet = name === "repair:expired" ? expired : hint;
    socket.emit("connect");
    socket.emit(name, packet);
    socket.emit("connect");
    socket.emit(name, packet);
    assert.equal(reads, 3);
    stopOffers();
    stopSync();
    assert.deepEqual(socket.eventNames(), []);
  }
});
