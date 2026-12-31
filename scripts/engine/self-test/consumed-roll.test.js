import assert from "node:assert/strict";
import { executeNativeAction } from "../execution/native-item.js";

// Using a Healing Potion posts PF2e's own healing roll. Combater rolled the formula once more, so the
// chat held two different amounts for one potion.
const listeners = new Map();
let nextId = 1;
const saved = { Hooks: globalThis.Hooks, game: globalThis.game, fromUuid: globalThis.fromUuid };
globalThis.Hooks = {
  on(name, fn) { const id = nextId++; listeners.set(id, { name, fn }); return id; },
  off(_name, id) { listeners.delete(id); },
};
const fire = (name, ...args) => { for (const { name: hook, fn } of [...listeners.values()]) if (hook === name) fn(...args); };
let rolled = 0;
class DamageRoll {
  async evaluate() { return this; }
  async toMessage() { rolled += 1; return { id: "combater-roll" }; }
}
globalThis.game = { ...saved.game, system: { id: "pf2e" }, pf2e: { ...saved.game?.pf2e, DamageRoll } };
globalThis.fromUuid = async () => null;

const actor = { id: "val", uuid: "Actor.val", getRollData: () => ({}) };
const potion = (damage, consume) => ({
  id: "p", uuid: "Actor.val.Item.p", type: "consumable", name: "Healing Potion",
  system: { quantity: 1, uses: { value: 1, max: 1 }, damage, description: { value: "you regain @Damage[(3d8+10)[healing]] Hit Points" } },
  toObject: () => ({ name: "Healing Potion", type: "consumable" }),
  consume,
});
const use = (item) => executeNativeAction({ actor, action: { item, name: item.name }, event: null });
const chatOps = (result) => (result.patch.execution.revert?.ops ?? []).filter((op) => op.kind === "chat").map((op) => op.messageId);

try {
  // PF2e posts after consume() has returned; another item's roll in between is not this one.
  const own = potion({ formula: "3d8+10", type: "vitality", kind: "healing" }, async () => {
    setTimeout(() => {
      fire("createChatMessage", { id: "other", rolls: [{}], flags: { pf2e: { origin: { uuid: "Actor.val.Item.q" } } } });
      fire("createChatMessage", { id: "system-roll", rolls: [{}], flags: { pf2e: { origin: { uuid: "Actor.val.Item.p" } } } });
    }, 5);
  });
  const result = await use(own);
  assert.equal(result.status, "done");
  assert.equal(rolled, 0, "PF2e rolled it already");
  assert.deepEqual(chatOps(result), ["system-roll"], "undo takes PF2e's roll back");
  assert.equal(listeners.size, 0, "nothing is left listening");

  // An item PF2e rolls nothing for still gets its description's formula rolled.
  const described = await use(potion(null, async () => {}));
  assert.equal(rolled, 1);
  assert.deepEqual(chatOps(described), ["combater-roll"]);
} finally {
  Object.assign(globalThis, saved);
}

console.log("Consumed roll regressions passed");
