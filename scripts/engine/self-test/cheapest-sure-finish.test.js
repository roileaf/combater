import assert from "node:assert/strict";
import { scoreCuratedRoleTactics } from "../scoring/role-tactics.js";
import { spellTacticalAdjustment } from "../scoring/spells.js";

// Force Barrage (AoN Spells 1536): 1d4+1 per shard, one shard per action, no attack roll and no save.
// run7 L1-horde Sorcerer r1: Gnome Philomath 3 had 1 HP left. One shard (at least 2 damage) ends it,
// but every action count got the sure-finish credit and the 1-action cast paid "spends the whole slot
// for part of it" and "a cantrip does as much": the plan spent 2 shards on the gnome and raised Shield
// instead of putting Ray of Frost on a fresh gnome.
const context = { isGM: false, battlefield: { enemies: [] } };
const barrageAt = (actionCost) => ({
  id: `fb-${actionCost}a`, slug: "force-barrage", name: "Force Barrage", source: "spell-curated", inferred: true, role: "damage",
  actionCost, actionCostOptions: [1, 2, 3], variableActionCost: true, rank: 1, castRank: 1,
  traits: ["concentrate", "force", "manipulate"], targetingProfile: { enemy: true, maxRange: 120 }, saveProfile: null,
  activityProfile: { spell: true, spellAttack: false, traits: ["concentrate", "force", "manipulate"], averageDamage: 3.5, damageScalesWithActions: true },
  damageProfile: { average: 3.5, formula: "1d4+1", types: ["force"] },
});
const gnome = (hpValue) => ({ id: "gnome", name: "Gnome Philomath 3", type: "enemy", distance: 55, hpValue, hpPercent: 0.14 });
const sure = (actionCost, hp) => scoreCuratedRoleTactics(context, barrageAt(actionCost), { role: "damage", profile: {}, target: gnome(hp), score: 0, reasons: [] })
  .reasons.some((reason) => /can't miss/i.test(reason));

assert.deepEqual([1, 2, 3].map((cost) => sure(cost, 1)), [true, false, false], "one shard already ends a 1-HP foe: only the 1-action cast is the sure finish");
// 6 HP (run7 L1-boss Psychic r2, the expert sent 2 shards): two shards average 7, one 3.5.
assert.deepEqual([1, 2, 3].map((cost) => sure(cost, 6)), [false, true, false], "the cheapest cast that covers the HP left gets the credit");

const rayOfFrost = { id: "ray", slug: "ray-of-frost", name: "Ray of Frost", isCantrip: true, available: true, role: "damage",
  activityProfile: { spell: true, cantrip: true, spellAttack: true, averageDamage: 9 }, damageProfile: { average: 9 } };
const reasonsFor = (actionCost, hp) => spellTacticalAdjustment(barrageAt(actionCost), "damage", context, [rayOfFrost], gnome(hp)).reasons.join(" / ");
assert.doesNotMatch(reasonsFor(1, 1), /part of what more actions|cantrip does as much/i, "a 1-shard sure kill neither wastes the slot nor is matched by a cantrip that can miss");
assert.match(reasonsFor(1, 30), /part of what more actions/i, "against a healthy foe the 1-shard cast still spends the slot for part of it");
assert.match(reasonsFor(1, 30), /cantrip does as much/i);

console.log("Cheapest sure finish tests passed.");
