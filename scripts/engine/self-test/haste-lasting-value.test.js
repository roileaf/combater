import assert from "node:assert/strict";
import { lastingBuffValue } from "../scoring/role-tactics.js";

// Run 7/8 casters: Haste (AoN: quickened for 1 minute; the extra action can Strike or Stride) was valued
// like any 1-minute buff, though the extra action comes back every round. On a martial ally it is worth
// about twice a static bonus over the fight.
const item = { system: { duration: { value: "1 minute" } } };
const haste = { name: "Haste", slug: "haste", role: "buff", item, activityProfile: { extraAction: true, grantsQuickened: true },
  description: "The target is quickened. It can use the extra action only for Strike and Stride actions." };
const heroism = { name: "Heroism", slug: "heroism", role: "buff", item, activityProfile: { attackBuff: true } };
const barbarian = { id: "barb", name: "Barbarian", hpPercent: 1, actor: { document: { class: { slug: "barbarian" }, itemTypes: { spellcastingEntry: [] } } } };
const foe = { id: "boss", hpPercent: 1, level: 12, attackTargetable: true, distance: 20 };
const context = { isGM: true, combat: { round: 1 }, profile: { level: 9 }, battlefield: { enemies: [foe], allies: [barbarian] } };
const ally = { type: "ally", entity: barbarian, value: 40 };
assert.ok(lastingBuffValue(context, heroism, ally) > 0);
assert.equal(lastingBuffValue(context, haste, ally), 2 * lastingBuffValue(context, heroism, ally), "an extra action every round: twice a static buff");
console.log("haste-lasting-value.test.js passed");
