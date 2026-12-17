import assert from "node:assert/strict";
import { scoreCuratedRoleTactics } from "../scoring/role-tactics.js";

// Force Barrage (AoN Spells 1536): the missiles hit automatically, no attack roll and no save. Against a foe
// whose remaining HP the party has seen (health band), damage that cannot miss and covers it ends that foe.
// run7 L1-casters Wizard_Battle_Magic_1-r2: the planner fired Ray of Frost (a spell attack, about even odds
// against an unknown AC) at the 5-HP Leaf Leshy; the expert sent 2 missiles (7 average) because they can't miss.
const context = { isGM: false, battlefield: { enemies: [] } };
const leshy = { id: "leshy", name: "Leaf Leshy 3", type: "enemy", distance: 55, hpValue: 5, hpPercent: 0.33 };
const barrage = { id: "fb", slug: "force-barrage", name: "Force Barrage", source: "spell-curated", inferred: true, role: "damage", actionCost: 2,
  traits: ["concentrate", "force", "manipulate"], targetingProfile: { enemy: true, maxRange: 120 }, saveProfile: null,
  activityProfile: { spell: true, spellAttack: false, traits: ["concentrate", "force", "manipulate"], averageDamage: 7 },
  damageProfile: { average: 7, types: ["force"] }, averageDamage: 7 };
const ray = { ...barrage, id: "ray", slug: "ray-of-frost", name: "Ray of Frost", traits: ["attack", "cantrip", "cold"],
  activityProfile: { spell: true, spellAttack: true, traits: ["attack", "cantrip", "cold"], averageDamage: 5 }, damageProfile: { average: 5, types: ["cold"] }, averageDamage: 5 };

const score = (action, target) => scoreCuratedRoleTactics(context, action, { role: "damage", profile: {}, target, score: 0, reasons: [] });

const sure = score(barrage, leshy);
const plain = score(barrage, { ...leshy, hpValue: 30, hpPercent: 1 });
assert.ok(sure.score >= plain.score + 15, `damage that can't miss and covers the HP left finishes the foe (${sure.score} vs ${plain.score})`);
assert.ok(sure.reasons.some((reason) => /can't miss/i.test(reason)), "reason names the sure finish");

// A spell attack can miss: no sure-finish credit, whatever the HP.
const rolled = score(ray, { ...leshy, hpValue: 3 });
const rolledHealthy = score(ray, { ...leshy, hpValue: 30, hpPercent: 1 });
assert.equal(rolled.score, rolledHealthy.score, "a spell attack gets no sure-finish credit");

// HP the party hasn't seen: no credit.
const unseen = score(barrage, { ...leshy, hpValue: undefined, hpPercent: undefined });
assert.equal(unseen.score, plain.score, "unseen HP: no credit");

console.log("Sure finish tests passed.");
