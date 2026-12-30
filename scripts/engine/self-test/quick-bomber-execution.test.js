import assert from "node:assert/strict";
import { executeDrawAndThrow, throwsDrawnBomb } from "../execution/draw-and-throw.js";

// Quick Bomber's plan step draws the bomb and rolls its Strike, instead of only posting the feat.
const saved = { canvas: globalThis.canvas, game: globalThis.game };
const goblin = { id: "goblin", name: "Goblin", document: { id: "goblin", name: "Goblin" }, setTarget() {} };
globalThis.canvas = { tokens: { placeables: [goblin], get: (id) => (id === "goblin" ? goblin : null) } };
globalThis.game = { ...(saved.game ?? {}), user: { targets: new Set(), updateTokenTargets() {} } };

function alchemist({ carryType = "worn", handsFree = 1 } = {}) {
  const rolls = [];
  const item = { id: "fire", uuid: "Actor.a.Item.fire", name: "Alchemist's Fire", type: "weapon", system: { equipped: { carryType, handsHeld: carryType === "held" ? 1 : 0 }, usage: { hands: 1 } } };
  const actor = {
    handsFree, rolls, item, items: new Map([["fire", item]]),
    system: { actions: [{ type: "strike", item, variants: [0, 1, 2].map((map) => ({ roll: async () => { rolls.push([map, item.system.equipped.carryType]); return { id: "roll" }; } })) }] },
    async changeCarryType(changed, { carryType: to, handsHeld }) { changed.system.equipped = { carryType: to, handsHeld }; },
  };
  return actor;
}
const action = { name: "Quick Bomber", activityProfile: { bomb: true, includesStrike: true, backingStrike: { item: { id: "fire" } } } };
const run = (actor, step = {}) => executeDrawAndThrow({ actor, step: { targetTokenIds: ["goblin"], targetSelection: "manual", ...step }, action, event: null, choices: { targetTokenIds: ["goblin"] } });

try {
  assert.equal(throwsDrawnBomb(action), true);
  assert.equal(throwsDrawnBomb({ activityProfile: { bomb: true, includesStrike: true } }), false, "no bomb carried: the feat is posted as before");

  const drawing = alchemist();
  const thrown = await run(drawing, { attackIndex: 2 });
  assert.equal(thrown.status, "done", thrown.error);
  assert.deepEqual(drawing.rolls, [[1, "held"]], "drawn first, then thrown with the second attack's penalty");
  assert.equal(thrown.patch.execution.revert.ops[0].kind, "carry-type", "undo puts it back");

  const holding = alchemist({ carryType: "held", handsFree: 0 });
  const again = await run(holding);
  assert.deepEqual(holding.rolls, [[0, "held"]], "one in hand is thrown as it is");
  assert.ok(!(again.patch.execution.revert?.ops ?? []).some(({ kind }) => kind === "carry-type"));

  const full = alchemist({ handsFree: 0 });
  const refused = await run(full);
  assert.equal(refused.status, "failed");
  assert.match(refused.error, /No free hand/);
  assert.equal(full.item.system.equipped.carryType, "worn");
  assert.deepEqual(full.rolls, []);
} finally {
  globalThis.canvas = saved.canvas;
  globalThis.game = saved.game;
}
