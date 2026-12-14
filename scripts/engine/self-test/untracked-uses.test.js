import assert from "node:assert/strict";

// api.turn.untracked: chat cards a creature posts while another module runs its own use of an action
// (Battle Medicine through a macro, say) spend no action and no reaction.
const globals = ["game", "foundry", "Hooks"];
const previous = Object.fromEntries(globals.map((name) => [name, globalThis[name]]));
// Combater's windows extend ApplicationV2 at import time.
globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => class extends Base {} } } };
const { createTurnApi } = await import("../../api/turn.js");
const { beginUntracked, isUntrackedMessage } = await import("../../state/untracked-uses.js");
const { chatActionEntry } = await import("../../state/action-tracker.js");
const { reactionCardSpend } = await import("../../state/turn-controls.js");

try {
  // The scope itself, by token or else by actor.
  const byToken = { speaker: { actor: "medic", token: "medic-token" } };
  const otherToken = { speaker: { actor: "medic", token: "other-token" } };
  const byActor = { speaker: { actor: "medic" } };
  assert.equal(isUntrackedMessage(byToken), false, "nothing open");
  const end = beginUntracked({ actorId: "medic", tokenId: "medic-token" });
  assert.equal(isUntrackedMessage(byToken), true, "the creature's token");
  assert.equal(isUntrackedMessage(otherToken), false, "another token of the same actor still counts");
  assert.equal(isUntrackedMessage(byActor), true, "a card with no token goes by the actor");
  end();
  assert.equal(isUntrackedMessage(byToken), false, "closed");
  const endActor = beginUntracked({ actorId: "medic" });
  assert.equal(isUntrackedMessage(byActor), true, "an actor scope");
  endActor();
  assert.equal(beginUntracked({})(), undefined, "no creature: nothing opened");
  assert.equal(isUntrackedMessage(byActor), false);

  // A card marked untracked stays uncounted once the use is over.
  const marked = { speaker: { actor: "medic" }, flags: { "pf2e-combater": { untracked: true } } };
  assert.equal(isUntrackedMessage(marked), true);
  assert.equal(chatActionEntry(marked, null), null);
  assert.equal(reactionCardSpend(marked, { started: true }), null, "spends no reaction either");

  // Through the API: the scope is open while `use` runs, closed after it, even when it throws.
  const user = { id: "gm", isGM: true, active: true };
  const medic = { id: "medic", actorId: "medic", tokenId: "medic-token", actor: { id: "medic", items: [] }, flags: {} };
  const combatants = new Map([["medic", medic]]);
  globalThis.game = {
    user, users: { activeGM: user, get: () => user }, system: { id: "pf2e" },
    modules: { get: () => null }, i18n: { localize: (key) => key }, settings: { get: () => undefined },
    combat: { id: "k", started: true, round: 1, turn: 0, turns: [medic], combatants, combatant: medic, flags: {} },
  };
  let calls = 0;
  globalThis.Hooks = { callAll: () => { calls += 1; }, on: () => {} };
  const api = createTurnApi();

  const result = await api.untracked("medic", async () => isUntrackedMessage(byToken));
  assert.equal(result, true, "open while the use runs, and its result returned");
  assert.equal(isUntrackedMessage(byToken), false, "closed after");
  assert.equal(calls, 1, "the count is shown again");
  await assert.rejects(api.untracked("medic", async () => { throw new Error("macro failed"); }), /macro failed/);
  assert.equal(isUntrackedMessage(byToken), false, "closed after a failed use");
  assert.equal(await api.untracked("nobody", async () => isUntrackedMessage(byToken)), false, "an unknown creature: the use runs, counted");

  globalThis.game.user = { id: "player", isGM: false };
  assert.equal(await api.untracked("medic", async () => isUntrackedMessage(byToken)), false, "someone else's creature stays counted");
} finally {
  for (const name of globals) globalThis[name] = previous[name];
}

console.log("Untracked use tests passed.");
