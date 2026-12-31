// An NPC fights with what it holds. PF2e always calls its attacks ready, so the hands come from the weapon behind each one.
import assert from "node:assert/strict";
import { actorStrikeOptions } from "../../readers/action/reader.js";
import { readWeaponActions } from "../../readers/weapon-action-reader.js";
import { executeDrawWeapon } from "../execution/equipment.js";
import { executeStrike } from "../execution/strike.js";
import { npcHandsAreSet, registerNpcHands } from "../npc-hands.js";
import { settleNpcShots } from "../npc-reload-state.js";
import { hasPlanConflict } from "../planner/conflicts.js";

const saved = { game: globalThis.game, Hooks: globalThis.Hooks, canvas: globalThis.canvas };
const hooks = {};
let on = true;
globalThis.Hooks = { on: (name, run) => { (hooks[name] ??= []).push(run); } };
globalThis.game = { system: { id: "pf2e" }, user: { id: "gm", targets: new Set() }, settings: { get: (_scope, key) => (key === "npcHands" ? on : undefined) } };
registerNpcHands();
const post = async (message, user = "gm") => { for (const run of hooks.createChatMessage) run(message, {}, user); await settleNpcShots(); };

const weapon = (id, { carry = "worn", hands = 1, type = "held" } = {}) => ({
  id, uuid: `Actor.npc.Item.${id}`, name: id, type: "weapon",
  system: { category: "martial", equipped: { carryType: carry, handsHeld: carry === "held" ? hands : 0 }, usage: { type, value: hands === 2 ? "held-in-two-hands" : "held-in-one-hand", hands } },
});
function npc(...weapons) {
  const actor = {
    id: "npc", uuid: "Actor.npc", type: "npc", flags: {}, items: weapons, combatant: { parent: { started: true } },
    getFlag() { return undefined; },
    async changeCarryType(item, { carryType, handsHeld = 0 }) { Object.assign(item.system.equipped, { carryType, handsHeld }); },
  };
  const attack = (id, linked) => ({ id: `${id}-attack`, name: id, type: "melee", actor, flags: { pf2e: linked ? { linkedWeapon: linked.id } : {} }, system: { traits: { value: [] }, damageRolls: { a: { damage: "1d8+4", damageType: "slashing" } } } });
  const melee = [...weapons.map((w) => attack(w.id, w)), attack("jaws")];
  actor.itemTypes = { weapon: weapons, melee };
  actor.system = { actions: melee.map((item) => ({ type: "strike", slug: item.id, label: item.name, ready: true, item, variants: [{ roll: async () => { await post(roll(actor, item)); return {}; } }] })) };
  return actor;
}
const roll = (actor, item) => ({ id: "m", actor, item, flags: { pf2e: { context: { type: "attack-roll" } } } });
const target = { id: "t", name: "Hero", distance: 5 };
const contextOf = (actor) => ({ actor: { document: actor }, targets: [target], enemies: [target], battlefield: { targets: [target], enemies: [target], allies: [] } });
const names = (actor, options) => actorStrikeOptions(actor, contextOf(actor), options).map(({ name }) => name);
const weaponActions = (actor) => readWeaponActions(actor, contextOf(actor), actorStrikeOptions(actor, contextOf(actor)), actorStrikeOptions(actor, contextOf(actor), { includeUnready: true }));

try {
  const armed = npc(weapon("sword", { carry: "held" }), weapon("dagger"), weapon("gauntlet", { type: "worn" }));
  assert.deepEqual(names(armed), ["sword", "gauntlet", "jaws"], "the dagger is still in its sheath");
  assert.equal(names(armed, { includeUnready: true }).length, 4);
  const draw = weaponActions(armed).find((action) => action.executable === "draw-weapon");
  assert.equal(draw?.item.id, "dagger", "so it can be drawn");
  assert.equal(draw.drawnStrike?.item.id, "dagger-attack", "and leads to its attack");
  assert.equal(weaponActions(armed).some((action) => action.item?.id === "gauntlet"), false, "a gauntlet isn't drawn or put away");
  assert.equal((await executeDrawWeapon({ actor: armed, action: draw })).status, "done");
  assert.deepEqual(names(armed), ["sword", "dagger", "gauntlet", "jaws"]);

  const full = npc(weapon("greataxe", { carry: "held", hands: 2 }), weapon("dagger"));
  assert.deepEqual(names(full), ["greataxe", "jaws"]);
  assert.equal(weaponActions(full).some((action) => action.executable === "draw-weapon"), false, "no hand free");

  on = false;
  assert.deepEqual(names(full), ["greataxe", "dagger", "jaws"], "switched off");
  assert.equal(weaponActions(full).length, 0);
  on = true;

  // Most monsters list their weapons as worn: the first Strike says which one is in hand.
  const fresh = npc(weapon("sword"), weapon("bow"));
  assert.equal(npcHandsAreSet(fresh), false);
  assert.deepEqual(names(fresh), ["sword", "bow", "jaws"]);
  assert.equal(weaponActions(fresh).length, 0, "nothing to draw yet");
  const [sword, bow, jaws] = actorStrikeOptions(fresh, contextOf(fresh));
  assert.equal(hasPlanConflict(contextOf(fresh), bow, [sword]), true, "a plan doesn't Strike with both for free");
  assert.equal(hasPlanConflict(contextOf(fresh), sword, [sword]), false);
  assert.equal(hasPlanConflict(contextOf(fresh), jaws, [sword]), false);
  const combo = (first, last) => ({ id: "combo", slug: "skirmish", item: last.item, activityProfile: { includesStrike: true, meleeStrike: first } });
  assert.equal(hasPlanConflict(contextOf(fresh), combo(sword, bow), []), true, "nor does one combo");
  assert.equal(hasPlanConflict(contextOf(fresh), combo(jaws, bow), []), false);
  assert.equal(hasPlanConflict(contextOf(fresh), bow, [combo(sword, jaws)]), true, "a combo's first Strike counts");

  await post(roll(fresh, sword.item), "someone-else");
  assert.equal(npcHandsAreSet(fresh), false, "whoever rolled it writes it");
  globalThis.canvas = { tokens: { setTargets: () => undefined, placeables: [] } };
  globalThis.game.user.targets = new Set([{ id: "t", name: "Hero", setTarget: () => undefined }]);
  const result = await executeStrike({ actor: fresh, step: {}, action: sword, choices: { targetTokenIds: ["t"] } });
  assert.deepEqual(names(fresh), ["sword", "jaws"]);
  const op = result.patch.execution.revert.ops.find((entry) => entry.kind === "carry-type");
  assert.deepEqual([op?.itemUuid, op?.carryType], ["Actor.npc.Item.sword", "worn"], "undo puts it back");
} finally {
  Object.assign(globalThis, saved);
}

console.log("PF2e Combater NPC hands test passed");
