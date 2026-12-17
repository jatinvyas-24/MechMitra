import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { startLocationSession } from "../src/repairs/locationSession.js";

function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1700000000000 });
  const watches = [];
  const messages = [];
  const states = [];
  const fixes = [];
  const stopped = [];
  const replies = [];
  const socket = new EventEmitter();
  socket.io = new EventEmitter();
  socket.timeout = () => socket;
  socket.connect = () => { socket.connected = true; socket.emit("connect"); };
  socket.disconnect = () => { socket.connected = false; socket.emit("disconnect", "transport close"); };
  socket.emitWithAck = async (event, data) => {
    messages.push({ event, data });
    return replies.shift() ?? { ok: true, availability: "available" };
  };
  const stream = startLocationSession({
    socket,
    geolocation: {
      watchPosition(update, error) { return watches.push({ update, error }) - 1; },
      getCurrentPosition(update) { fixes.push(update); },
      clearWatch(index) { watches[index].cleared = true; },
    },
    refresh: async () => {},
    onStatus: (state) => states.push(state),
    onStop: (reason) => { stopped.push(reason); return stream.stop(); },
  });
  t.after(() => stream.stop());
  const point = (longitude = 77) => ({ coords: { longitude, latitude: 28, accuracy: 20 }, timestamp: Date.now() });
  return { stream, socket, watches, fixes, states, messages, replies, point, stopped };
}

test("coalesces frequent fixes, requests a fresh stationary heartbeat and stops immediately", async (t) => {
  const { watches, fixes, point, messages, stream, states } = setup(t);
  const { update } = watches[0];
  update(point());
  await Promise.resolve();
  assert.deepEqual(states.at(-1).point, [77, 28]);
  for (let i = 1; i <= 19; i++) {
    t.mock.timers.tick(1000);
    update(point(77 + i / 100));
  }
  assert.equal(messages.length, 1);
  t.mock.timers.tick(1000);
  await Promise.resolve();
  assert.equal(messages[1].event, "mechanic:location");
  assert.equal(messages[1].data.longitude, 77.19);
  t.mock.timers.tick(20000);
  assert.equal(fixes.length, 1);
  fixes[0](point());
  await Promise.resolve();
  t.mock.timers.tick(20000);
  assert.equal(fixes.length, 2);
  const stop = stream.stop();
  assert.ok(watches[0].cleared);
  fixes[1](point());
  update(point());
  t.mock.timers.tick(60000);
  await stop;
  assert.deepEqual(messages.map((item) => item.event),
    ["mechanic:online", "mechanic:location", "mechanic:location", "mechanic:offline"]);
});

test("reconnect discards stale callbacks and only opts back in with a new fix", async (t) => {
  const { watches, socket, point, messages, states, replies } = setup(t);
  watches[0].update(point());
  await Promise.resolve();
  socket.disconnect();
  assert.ok(watches[0].cleared);
  assert.equal(states.at(-1).reconnecting, true);
  t.mock.timers.tick(30000);
  socket.connect();
  watches[0].update(point());
  assert.equal(messages.length, 1);
  watches[1].update(point());
  await Promise.resolve();
  assert.equal(messages[1].event, "mechanic:online");
  replies.push({ ok: false, code: "EXPIRED" });
  t.mock.timers.tick(20000);
  watches[1].update(point());
  await Promise.resolve();
  assert.equal(states.at(-1).reconnecting, true);
  t.mock.timers.tick(20000);
  watches[1].update(point());
  await Promise.resolve();
  assert.equal(messages.at(-1).event, "mechanic:online");
});

test("permission denial and superseded sessions stop GPS without restarting", async (t) => {
  const { watches, point, stopped, messages } = setup(t);
  await watches[0].error({ code: 1 });
  assert.match(stopped[0], /Allow location/);
  assert.equal(watches[0].cleared, true);
  watches[0].update(point());
  assert.deepEqual(messages.map((item) => item.event), ["mechanic:offline"]);
});

test("a replaced session cannot automatically take ownership back", async (t) => {
  const { watches, point, stopped, replies, messages } = setup(t);
  replies.push({ ok: false, code: "REPLACED" });
  watches[0].update(point());
  await Promise.resolve();
  t.mock.timers.tick(60000);
  assert.match(stopped[0], /another session/);
  assert.equal(watches[0].cleared, true);
  assert.deepEqual(messages.map((item) => item.event), ["mechanic:online", "mechanic:offline"]);
});
