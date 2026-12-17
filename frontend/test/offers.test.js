import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { currentOffers, watchOffers } from "../src/repairs/offerInbox.js";

const now = 1700000000000;
const offer = { offerId: "offer1", _id: "request1", expiresAt: new Date(now + 60000).toISOString() };

test("deduplicates persistent cards, drops expired offers and preserves legacy requests", () => {
  const legacy = { _id: "legacy" };
  const incoming = [offer, { ...offer }, legacy, { offerId: "invalid", expiresAt: "bad" }];
  assert.deepEqual(currentOffers(incoming, now), [offer, legacy]);
  assert.deepEqual(currentOffers(incoming, now + 60000), [legacy]);
});

test("socket hints refresh authoritative cards once per burst and reconnect recovers missed offers", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const socket = new EventEmitter();
  let reads = 0;
  const unsubscribe = watchOffers(socket, () => reads++);
  socket.emit("connect");
  assert.equal(reads, 1);
  socket.emit("repair:offered", offer);
  socket.emit("repair:offered", { ...offer, offerId: "offer2" });
  t.mock.timers.tick(100);
  assert.equal(reads, 2);
  socket.emit("repair:offered", offer);
  socket.emit("repair:offered", { ...offer, offerId: "late", expiresAt: new Date(now).toISOString() });
  t.mock.timers.tick(100);
  assert.equal(reads, 2);
  socket.emit("connect");
  assert.equal(reads, 3);
  socket.emit("repair:offered", offer);
  unsubscribe();
  socket.emit("connect");
  t.mock.timers.tick(100);
  assert.equal(reads, 3);
});
