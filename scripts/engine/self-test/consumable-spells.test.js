import assert from "node:assert/strict";
import { spellTacticalAdjustment } from "../scoring/spells.js";

// A scroll or wand casts the same spell without spending a slot: it must score at least as well as
// the slot cast, and the "last slot of this rank" penalty never applies to it.
const context = { battlefield: { enemies: [{ id: "ogre", name: "Ogre", hpPercent: 1 }] } };
const slotCast = {
  type: "spell",
  source: "spell-inferred",
  item: { id: "cone", type: "spell", name: "Cone of Cold" },
  name: "Cone of Cold",
  rank: 5,
  castRank: 5,
  spellResource: { type: "spontaneous", remaining: 1, max: 3 },
};
const scrollCast = {
  ...slotCast,
  spellResource: { type: "item", remaining: 1, max: 1 },
  consumableItem: { id: "scroll", name: "Scroll of Cone of Cold (Rank 5)", system: { category: "scroll" } },
};
const wandCast = {
  ...slotCast,
  spellResource: { type: "item", remaining: 1, max: 1 },
  consumableItem: { id: "wand", name: "Wand of Cone of Cold (Rank 5)", system: { category: "wand" } },
};

const slot = spellTacticalAdjustment(slotCast, "damage", context);
const scroll = spellTacticalAdjustment(scrollCast, "damage", context);
const wand = spellTacticalAdjustment(wandCast, "damage", context);

assert.ok(slot.reasons.includes("Last slot of this rank."), "the slot cast still pays for the last slot");
assert.equal(scroll.reasons.some((reason) => /slot of this rank|Uses a ranked spell slot/.test(reason)), false, `a scroll doesn't spend a slot: ${scroll.reasons}`);
assert.ok(scroll.scoreDelta > slot.scoreDelta, `scroll (${scroll.scoreDelta}) must beat the slot cast (${slot.scoreDelta})`);
assert.ok(wand.scoreDelta > scroll.scoreDelta, `wand's daily charge (${wand.scoreDelta}) must beat the scroll (${scroll.scoreDelta})`);

console.log("Consumable spell scoring regressions passed");
