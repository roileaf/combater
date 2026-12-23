import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isSocketReady, registerSocketHandlers, requestAidDc, requestRetchDc, requestShowKnowledgeReveal, requestTurnControl, setSocket, shareDraftPlan } from "../../socket.js";

// Foundry's own transport: requests are user queries (the server names the sender), shared plans
// are a plain module socket message handled by GMs only.
const globals = ["game", "CONFIG", "Hooks", "ui"];
const previous = globals.map((key) => [key, globalThis[key]]);

try {
  const listeners = new Map();
  const hooks = new Map();
  const emitted = [];
  const queried = [];
  const warnings = [];
  let answer = async () => 21;
  const person = (id, isGM, extra = {}) => ({
    id, isGM, active: true, name: id,
    hasPermission: () => true,
    query: (name, data, options) => { queried.push({ id, name, data, options }); return answer(name, data); },
    ...extra,
  });
  const gm = person("gm", true);
  const player = person("player", false);
  const other = person("other", false);
  const people = [gm, player, other];
  globalThis.CONFIG = { queries: {} };
  globalThis.ui = { notifications: { warn: (text) => warnings.push(text) } };
  let hookId = 0;
  globalThis.Hooks = {
    on: (name, fn) => { hooks.set(++hookId, { name, fn }); return hookId; },
    off: (_name, id) => { hooks.delete(id); },
  };
  const fire = (name, ...args) => [...hooks.values()].filter((hook) => hook.name === name).forEach((hook) => hook.fn(...args));
  globalThis.game = {
    user: player,
    users: Object.assign(people, { activeGM: gm, get: (id) => people.find((user) => user.id === id) }),
    socket: { on: (name, fn) => listeners.set(name, fn), emit: (...args) => emitted.push(args) },
  };

  const calls = [];
  const record = (name) => function handler(data) {
    calls.push({ name, sender: this?.socketdata?.userId, data });
    return `${name}-done`;
  };
  setSocket(null);
  assert.equal(isSocketReady(), false);
  registerSocketHandlers({
    queries: { promptRetchDc: record("promptRetchDc"), promptAidDc: record("promptAidDc"), turnControl: record("turnControl"), showKnowledgeReveal: record("showKnowledgeReveal") },
    gmBroadcasts: { receiveSharedDraft: record("receiveSharedDraft") },
  });
  assert.equal(isSocketReady(), true);

  // Receiving: the sender is the user Foundry's server vouches for, never one named in the payload.
  const received = await globalThis.CONFIG.queries["pf2e-combater.turnControl"]({ action: "end", userId: "gm" }, { user: other });
  assert.equal(received, "turnControl-done");
  assert.deepEqual(calls.pop(), { name: "turnControl", sender: "other", data: { action: "end", userId: "gm" } });
  await assert.rejects(async () => globalThis.CONFIG.queries["pf2e-combater.turnControl"]({ action: "end" }, {}), /sender/i,
    "a query without a sender must not fall back to the GM running it");
  assert.equal(calls.length, 0);

  // Sending: a player asks the active GM, with no timeout, so a GM can take their time.
  assert.equal(await requestRetchDc({ actorName: "Ezren" }), 21);
  assert.deepEqual(queried.pop(), { id: "gm", name: "pf2e-combater.promptRetchDc", data: { actorName: "Ezren" }, options: undefined });
  assert.equal(await requestShowKnowledgeReveal("other", { facts: 1 }), true);
  assert.equal(queried.pop().id, "other");
  assert.equal(hooks.size, 0, "a finished request leaves no listener behind");

  // The GM leaving mid-prompt ends the wait; someone else leaving doesn't.
  answer = () => new Promise(() => {});
  const waiting = requestAidDc({ actorName: "Ezren" });
  let settled = false;
  waiting.then(() => { settled = true; });
  fire("userConnected", other, false);
  fire("userConnected", gm, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(settled, false, "still waiting for the GM");
  fire("userConnected", gm, false);
  assert.equal(await waiting, null, "the GM left: fall back as with no GM");
  assert.equal(hooks.size, 0);
  const turnRequest = requestTurnControl({ action: "end" });
  fire("userConnected", gm, false);
  await assert.rejects(turnRequest, /disconnected/i, "a turn control says why it failed");

  // The GM's refusal reaches the player as its own message.
  answer = async () => { throw new Error("You can only control your own turn."); };
  await assert.rejects(requestTurnControl({ action: "end" }), /own turn/);

  // No GM, or a GM who is offline.
  answer = async () => 21;
  globalThis.game.users.activeGM = null;
  assert.equal(await requestRetchDc({}), null);
  globalThis.game.users.activeGM = gm;
  gm.active = false;
  assert.equal(await requestRetchDc({}), null);
  gm.active = true;
  queried.length = 0;

  // Requests to yourself run here, with yourself as the sender.
  globalThis.game.user = gm;
  assert.equal(await requestRetchDc({ actorName: "Seoni" }), "promptRetchDc-done");
  assert.deepEqual(calls.pop(), { name: "promptRetchDc", sender: "gm", data: { actorName: "Seoni" } });
  assert.equal(queried.length, 0);

  // Shared plans: broadcast, handled by every GM, and by the sender too when they are one.
  const channel = listeners.get("module.pf2e-combater");
  assert.equal(shareDraftPlan({ key: "k" }), true);
  assert.deepEqual(emitted.pop(), ["module.pf2e-combater", { type: "receiveSharedDraft", payload: { key: "k" } }]);
  assert.equal(calls.pop().name, "receiveSharedDraft", "a GM's own share lands here as well");
  channel({ type: "receiveSharedDraft", payload: { key: "k2" } }, "player");
  assert.deepEqual(calls.pop(), { name: "receiveSharedDraft", sender: "player", data: { key: "k2" } });
  channel({ type: "turnControl", payload: { action: "end" } }, "player");
  channel({ handlerName: "receiveSharedDraft", args: [{}] }, "player");
  channel(null, "player");
  assert.equal(calls.length, 0, "only known broadcasts are handled");
  globalThis.game.user = player;
  channel({ type: "receiveSharedDraft", payload: { key: "k3" } }, "other");
  assert.equal(shareDraftPlan({ key: "k4" }), true);
  assert.equal(calls.length, 0, "players ignore shared plans");
  emitted.length = 0;

  // A GM can take "Query User" away from players: same fallbacks as no GM, but plans still share.
  player.hasPermission = (name) => name !== "QUERY_USER";
  assert.equal(isSocketReady(), false);
  assert.equal(await requestRetchDc({}), null);
  await assert.rejects(requestTurnControl({ action: "end" }), /Query User/);
  assert.equal(queried.length, 0);
  assert.equal(shareDraftPlan({ key: "k5" }), true);
} finally {
  setSocket(null);
  for (const [key, value] of previous) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
}

// Nothing the module ships still needs socketlib.
const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
assert.doesNotMatch(read("module.json"), /socketlib/);
assert.equal(JSON.parse(read("module.json")).socket, true, "shared plans need the module socket");
for (const file of ["scripts/main.js", "lang/en.json", "lang/ja.json", "README.md"]) assert.doesNotMatch(read(file), /socketlib/, file);
