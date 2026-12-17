import assert from "node:assert/strict";
import { classifySpell } from "../spell/classifier.js";
import { scoreCuratedRoleTactics } from "../scoring/role-tactics.js";

// Weird targets "any number of creatures" (each takes its own Will save); run9 L17-horde Sorcerer r1/r2:
// the expert cast it on all four thieves, Combater priced it as one-target damage.
const spell = (target, extra = {}) => ({
  name: "Test Spell", type: "spell",
  system: { level: { value: 9 }, traits: { value: ["concentrate", "manipulate", "mental"] }, range: { value: "120 feet" },
    target: { value: target }, defense: { save: { statistic: "will", basic: false } },
    damage: { 0: { formula: "16d6", type: "mental", kinds: ["damage"] } }, description: { value: "<p>Each target takes 16d6 mental damage.</p>" }, ...extra },
});

assert.ok(classifySpell(spell("any number of creatures")).targetingProfile.maxTargets >= 10, "any number of creatures: every foe in range");
assert.equal(classifySpell(spell("up to 5 creatures")).targetingProfile.maxTargets, 5, "up to 5 creatures");
assert.equal(classifySpell(spell("up to five creatures")).targetingProfile.maxTargets, 5, "number words count too");
assert.equal(classifySpell(spell("1 creature")).targetingProfile.maxTargets, undefined, "one creature stays one target");
// Chain Lightning's "plus any number of additional creatures" are its chain links (scored by the hop).
assert.equal(classifySpell(spell("1 creature, plus any number of additional creatures")).targetingProfile.maxTargets, undefined);

// Every foe in range the spell can also target takes the damage.
const weird = { id: "weird", slug: "weird", name: "Weird", source: "spell-inferred", inferred: true, role: "save-damage", actionCost: 2,
  saveProfile: { stat: "will", basic: false }, targetingProfile: { enemy: true, maxRange: 120, maxTargets: 99, targetCountFromText: true },
  activityProfile: { spell: true, averageDamage: 56 }, damageProfile: { average: 56 } };
const thief = (id, distance) => ({ id, name: id, type: "enemy", distance, hpPercent: 1 });
const score = (action, enemies) => scoreCuratedRoleTactics({ isGM: false, battlefield: { enemies } }, action, { role: "save-damage", profile: {}, target: enemies[0], score: 0, reasons: [] });
const alone = score(weird, [thief("A", 40)]);
const horde = score(weird, [thief("A", 40), thief("B", 45), thief("C", 50), thief("D", 200)]);
assert.ok(horde.score >= alone.score + 60, `two more thieves in range take it too (${horde.score} vs ${alone.score})`);
assert.ok(horde.reasons.some((reason) => /2 more/i.test(reason)), "reason counts the other targets in range");
const capped = score({ ...weird, targetingProfile: { ...weird.targetingProfile, maxTargets: 2 } }, [thief("A", 40), thief("B", 45), thief("C", 50)]);
assert.ok(capped.score < horde.score, "no more targets than the spell allows");

console.log("Spell target count tests passed.");
