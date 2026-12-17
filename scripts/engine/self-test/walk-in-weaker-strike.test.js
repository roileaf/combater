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

// A sling that does less than the melee Strike doesn't make the walk idle.
const sling = { ...blast, id: "sling", name: "Sling", averageDamage: 3.5, damageProfile: { average: 3.5 } };
assert.equal(commits(scoreCandidate(context, walkPunch, [], [sling, walkPunch])), true,
  "a weaker ranged attack keeps the walk-in credit");

console.log("Walk-in weaker strike tests passed.");
