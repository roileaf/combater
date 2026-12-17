import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// A Stride -> Strike gets "commits actions" credit for the move, because the move is what makes the Strike
// possible. A Kineticist whose Elemental Blast (60 ft, about 18 damage) already reaches the foe got that
// credit for walking in to punch it (1d4+4, about 7): run8 L13-horde Kineticist_Fire_13-r1 and L17-casters
// Kineticist_Fire_17-r1 opened Stride -> Unarmed Attack, Unarmed Attack instead of Channel Elements and blasts.
const blast = { id: "blast", slug: "strike", name: "Elemental Blast (Fire) (ranged)", source: "strike", actionCost: 1, available: true,
  traits: ["attack", "impulse"], averageDamage: 17.5, damageProfile: { average: 17.5 }, range: { max: 60 }, activityProfile: { includes: ["strike"] } };
const foe = { id: "keketar", name: "Keketar 2", distance: 45, hpPercent: 1, hpValue: 260, ac: 40, level: 17 };
const walkPunch = { id: "stride-stride-unarmed", slug: "stride-strike-unarmed-attack", name: "Stride -> Stride -> Unarmed Attack", source: "system-inferred",
  role: "mobility-attack", actionCost: 3, available: true, traits: ["attack", "agile", "finesse", "unarmed"], averageDamage: 6.5, damageProfile: { average: 6.5 },
  attackTrait: true, preferredTarget: foe,
  activityProfile: { includes: ["stride", "stride", "strike"], includesStrike: true, strideCount: 2, strikeReach: 5 },
  targetingProfile: { enemy: true, reachAfterMove: true, preferredTargetId: "keketar", preferredTargetName: "Keketar 2" } };
const profile = { hpPercent: 1, reach: 5, speed: 25, conditions: { slugs: [] } };
const commits = (result) => result.reasons.some((reason) => /Commits \d actions/.test(reason));
const context = { profile, battlefield: { enemies: [foe], allies: [] } };

assert.equal(commits(scoreCandidate(context, walkPunch, [], [blast, walkPunch])), false,
  "walking in for a weaker Strike than a ranged one that already reaches earns no commit credit");

// Pilot npc1 L7-mixed Monster_Hunter_3-r1: Stride, Stride, Greataxe (14.5) at a shield-raised Warpriest
// over three longbow shots (10.5) at the AC 23 cleric. The two Strides could have been two more shots
// (at MAP): 10.5 * (1 + 0.5 * 2) beats one 14.5 swing, so the walk earns no commit credit either.
const longbow = { ...blast, id: "longbow", name: "Composite Longbow", averageDamage: 10.5, damageProfile: { average: 10.5 } };
const walkAxe = { ...walkPunch, id: "stride-stride-greataxe", slug: "stride-strike-greataxe", name: "Stride -> Stride -> Greataxe",
  averageDamage: 14.5, damageProfile: { average: 14.5 } };
assert.equal(commits(scoreCandidate(context, walkAxe, [], [longbow, walkAxe])), false,
  "walking two Strides for one swing a few points harder than the bow already reaching earns no commit credit");

// A bomb is drawn anew for each throw (run7 L9-boss Investigator_Empiricism_9-r2's Frost Vial, 10, against
// a 13.5 rapier): one throw, so the walk keeps its credit.
const vial = { ...blast, id: "frost-vial", name: "Frost Vial (Moderate)", traits: ["alchemical", "bomb", "consumable", "splash"],
  averageDamage: 10, damageProfile: { average: 10 }, item: { type: "consumable" } };
const walkRapier = { ...walkAxe, id: "stride-stride-rapier", name: "Stride -> Stride -> Rapier", averageDamage: 13.5, damageProfile: { average: 13.5 } };
assert.equal(commits(scoreCandidate(context, walkRapier, [], [vial, walkRapier])), true,
  "a bomb counts as one throw, not one per action");

// A sling far weaker than the melee Strike doesn't make the walk idle.
const sling = { ...blast, id: "sling", name: "Sling", averageDamage: 2.5, damageProfile: { average: 2.5 } };
assert.equal(commits(scoreCandidate(context, walkPunch, [], [sling, walkPunch])), true,
  "a weaker ranged attack keeps the walk-in credit");

console.log("Walk-in weaker strike tests passed.");
