import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// A Step/Stride -> Strike composite was credited +55 for its move ("commits actions"), as if the move were an
// attack. With a foe already in reach, the move only switches targets, so the fighter stepped past an adjacent
// wounded foe to hit a healthy one (run5 L13-casters Fighter_13-r2, L15-mixed Fighter_15-r3, run7 Exemplar_5-r2).
// Without a foe in reach the move is what makes the Strike possible, and the credit stays.
const greatsword = { id: "strike-gs", slug: "greatsword", name: "Greatsword", source: "strike", role: "damage", actionCost: 1, available: true,
  traits: ["attack"], averageDamage: 12, damageProfile: { average: 12 }, activityProfile: { includes: ["strike"] }, targetingProfile: { enemy: true, reach: true } };
const near = { id: "near", name: "Near Orc", distance: 5, hpPercent: 1, ac: 20, level: 3 };
const far = { id: "far", name: "Far Orc", distance: 10, hpPercent: 1, ac: 20, level: 3 };
const stepStrike = { id: "step-strike-gs-far", slug: "step-strike-greatsword", name: "Step -> Greatsword", source: "system-inferred", role: "mobility-attack",
  actionCost: 2, available: true, traits: ["attack"], averageDamage: 12, damageProfile: { average: 12 }, attackTrait: true, preferredTarget: far,
  activityProfile: { includes: ["step", "strike"], includesStrike: true, strideCount: 1, fixedDistance: 5, safeMovement: true, strikeReach: 5 },
  targetingProfile: { enemy: true, reachAfterMove: true, preferredTargetId: "far", preferredTargetName: "Far Orc" } };
const profile = { hpPercent: 1, reach: 5, speed: 25, conditions: { slugs: [] } };
const siblings = [greatsword, stepStrike];
const commits = (result) => result.reasons.some((reason) => /Commits \d actions/.test(reason));

const withFoeInReach = scoreCandidate({ profile, battlefield: { enemies: [near, far], allies: [] } }, stepStrike, [], siblings);
assert.equal(commits(withFoeInReach), false, "a move that only switches targets earns no commit credit");

// A move onto a foe this turn's two Strikes can drop still buys its whole turn (run5 L13-casters Fighter_13-r3:
// Tree Singer at 16 HP; run7 L13-mixed Barbarian_Fury_13-r3: Black Belt at 23 HP).
const killable = { ...far, hpValue: 20, hpPercent: 0.2 };
const stepKill = { ...stepStrike, preferredTarget: killable };
assert.equal(commits(scoreCandidate({ profile, battlefield: { enemies: [near, killable], allies: [] } }, stepKill, [], [greatsword, stepKill])), true,
  "a move onto a one-hit kill keeps its credit");

const noFoeInReach = scoreCandidate({ profile, battlefield: { enemies: [far], allies: [] } }, stepStrike, [], siblings);
assert.equal(commits(noFoeInReach), true, "a move that makes the Strike possible keeps its credit");

console.log("Move-strike credit tests passed.");
