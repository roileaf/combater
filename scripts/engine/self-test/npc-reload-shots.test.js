// A shot empties an NPC's sling wherever it was fired: the plan, the sheet, another HUD. Read from its attack roll.
import assert from "node:assert/strict";
import { MODULE_ID } from "../../constants.js";
import { executeStrike } from "../execution/strike.js";
import { npcWeaponNeedsReload, registerNpcShotTracking, revertNpcReloadState, setNpcWeaponLoaded, settleNpcShots } from "../npc-reload-state.js";

const saved = { game: globalThis.game, Hooks: globalThis.Hooks, canvas: globalThis.canvas };
const hooks = {};
globalThis.Hooks = { on: (name, run) => { (hooks[name] ??= []).push(run); } };
globalThis.game = { system: { id: "pf2e" }, user: { id: "gm", targets: new Set() } };
const fire = async (name, ...args) => { for (const run of hooks[name] ?? []) run(...args); await settleNpcShots(); };
registerNpcShotTracking();

// Flags merge, as Foundry's setFlag does.
function npc({ type = "npc", started = true } = {}) {
  const combatant = { parent: { started } };
  return {
    uuid: "Actor.npc", type, flags: { [MODULE_ID]: {} }, combatant,
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = { ...this.flags[scope][key], ...structuredClone(value) }; },
  };
}
const sling = { id: "sling", type: "melee", name: "Sling", flags: { pf2e: {} }, system: { traits: { value: ["reload-1"] } } };
const bow = { ...sling, id: "bow", name: "Shortbow", system: { traits: { value: ["reload-0"] } } };
let n = 0;
const roll = (actor, item = sling, type = "attack-roll") => ({ id: `m${++n}`, actor, item, flags: { pf2e: { context: { type } } } });
const empty = (actor, item = sling) => npcWeaponNeedsReload(actor, { item });

try {
  const a = npc();
  await fire("createChatMessage", roll(a, bow), {}, "gm");
  await fire("createChatMessage", roll(a, sling, "damage-roll"), {}, "gm");
  await fire("createChatMessage", roll(a), {}, "someone-else");
  assert.equal(empty(a), false, "a bow, a damage roll or another client's roll empties nothing here");

  const shot = roll(a);
  await fire("createChatMessage", shot, {}, "gm");
  assert.equal(empty(a), true, "the attack roll empties the sling");

  // A second shot nobody reloaded for: taking that one back doesn't load it.
  const second = roll(a);
  await fire("createChatMessage", second, {}, "gm");
  await fire("deleteChatMessage", second, {}, "gm");
  assert.equal(empty(a), true);
  await fire("deleteChatMessage", shot, { deleteAll: true }, "gm");
  assert.equal(empty(a), true, "clearing the chat log loads nothing");
  await fire("deleteChatMessage", shot, {}, "gm");
  assert.equal(empty(a), false, "taking the shot back loads it");

  // A reroll replaces the card: the shot was still fired.
  const first = roll(a);
  await fire("createChatMessage", first, {}, "gm");
  await fire("deleteChatMessage", first, {}, "gm");
  await fire("createChatMessage", { ...roll(a), isReroll: true }, {}, "gm");
  assert.equal(empty(a), true, "rerolled, still fired");

  // Joining another fight, it had time to load.
  await fire("createCombatant", { actor: a }, {}, "gm");
  assert.equal(empty(a), false, "a new fight starts loaded");

  // An attack that doesn't name its reload has its weapon's, from afar only.
  const crossbow = { ...sling, id: "crossbow", linkedWeapon: { system: { reload: { value: "1" } } }, system: { traits: { value: [] }, range: { increment: 60 } } };
  const c = npc();
  await fire("createChatMessage", roll(c, { ...crossbow, system: { traits: { value: [] }, range: null } }), {}, "gm");
  assert.equal(empty(c, crossbow), false, "a blow with it");
  await fire("createChatMessage", roll(c, crossbow), {}, "gm");
  assert.equal(empty(c, crossbow), true);

  const idle = npc({ started: false });
  await fire("createChatMessage", roll(idle), {}, "gm");
  assert.equal(empty(idle), false, "only in a running fight");
  const pc = npc({ type: "character" });
  await fire("createChatMessage", roll(pc), {}, "gm");
  assert.deepEqual(pc.flags[MODULE_ID], {}, "characters have real ammunition");
  globalThis.game.system.id = "sf2e";
  const trooper = npc();
  await fire("createChatMessage", roll(trooper), {}, "gm");
  assert.equal(empty(trooper), false, "SF2e guns hold a magazine");
  globalThis.game.system.id = "pf2e";

  // Fired from the plan the roll is counted first: the step still knows how to undo it.
  const b = npc();
  const token = { id: "t", name: "Target", setTarget: () => undefined };
  globalThis.game.user.targets = new Set([token]);
  globalThis.canvas = { tokens: { setTargets: () => undefined, placeables: [] } };
  const action = { id: "strike-sling", name: "Sling", source: "strike", executable: "strike", item: sling, variants: [{ roll: async () => { await fire("createChatMessage", roll(b), {}, "gm"); return {}; } }] };
  const result = await executeStrike({ actor: b, step: {}, action, choices: { targetTokenIds: ["t"] } });
  assert.equal(empty(b), true);
  const op = result.patch.execution.revert.ops.find((entry) => entry.kind === "npc-reload-state");
  assert.ok(op, "the step keeps its undo");
  await revertNpcReloadState(op, { actor: b, warnings: [] });
  assert.equal(empty(b), false, "undo loads it again, though flags merge");
  assert.equal(await setNpcWeaponLoaded(b, { item: sling }, true), null);
} finally {
  Object.assign(globalThis, saved);
}

console.log("PF2e Combater NPC shot tracking test passed");
