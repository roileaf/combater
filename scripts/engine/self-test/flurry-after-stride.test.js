import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// Flurry of Blows' second Strike is valued as the backing Strike (Fist) against the same target. After a
// Stride the Fist was scored from where the Monk stands now -- out of reach, "No valid enemy target" -- so the
// second Strike was worth 0 and Stride -> Flurry tied with Stride -> Fist (run7 L13-casters Monk_13-r1,
// L17-mixed Monk_17-r2, once the level-guessed AC bonus was removed). It is scored as after the move.
const foe = { id: "hunter", name: "Hero Hunter 1", distance: 25, hpPercent: 1, hpValue: 200, level: 13 };
const fist = { id: "strike-fist", slug: "fist", name: "Fist", source: "strike", role: "damage", actionCost: 1, available: true,
  traits: ["attack", "agile", "finesse", "nonlethal", "unarmed"], averageDamage: 23, damageProfile: { average: 23 },
  activityProfile: { includes: ["strike"] }, targetingProfile: { enemy: true, reach: true } };
const flurry = (distance) => ({ id: "stride-flurry", slug: "stride-flurry-of-blows", name: "Stride -> Flurry of Blows", source: "system-inferred",
  role: "mobility-attack", actionCost: 2, available: true, traits: ["flourish", "monk"], averageDamage: 23, damageProfile: { average: 23 }, attackTrait: true,
  preferredTarget: { ...foe, distance },
  activityProfile: { includes: ["stride", "strike", "strike"], includesStrike: true, multiStrike: true, requiresBackingStrike: true, backingStrike: fist,
    mapAppliesPerStrike: true, strideCount: 1, strikeReach: 5 },
  targetingProfile: { enemy: true, reachAfterMove: true, preferredTargetId: "hunter", preferredTargetName: "Hero Hunter 1" } });
const profile = { hpPercent: 1, reach: 5, speed: 25, level: 13, conditions: { slugs: [] } };
const score = (distance) => scoreCandidate({ profile, battlefield: { enemies: [{ ...foe, distance }], allies: [] } }, flurry(distance), [], [fist]).score;

const single = { ...flurry(25), id: "stride-fist", name: "Stride -> Fist",
  activityProfile: { ...flurry(25).activityProfile, includes: ["stride", "strike"], multiStrike: false } };
const two = score(25);
const one = scoreCandidate({ profile, battlefield: { enemies: [foe], allies: [] } }, single, [], [fist]).score;
assert.ok(two - one > 40, `Flurry's second Strike is worth something after the Stride (two ${two}, one ${one})`);

console.log("Flurry after Stride tests passed.");
