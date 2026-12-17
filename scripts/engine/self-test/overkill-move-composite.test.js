import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// "Nearly down: a cheaper attack finishes them" docked a Stride -> Strike on a foe at 7% HP as if it were a
// 2-action attack, though its second action is the move that reaches the foe (run7 L17-horde Exemplar_17-r2).
// A real 2-action attack (Vicious Swing) on that foe is still overkill.
const low = { id: "low", name: "Low", distance: 25, hpPercent: 0.07, hpValue: 16, ac: 30, level: 15 };
const strideStrike = { id: "stride-strike-sword-low", slug: "stride-strike-longsword", name: "Stride -> Longsword", source: "system-inferred",
  role: "mobility-attack", actionCost: 2, available: true, traits: ["attack"], averageDamage: 30, damageProfile: { average: 30 }, attackTrait: true,
  preferredTarget: low, activityProfile: { includes: ["stride", "strike"], includesStrike: true, strideCount: 1, strikeReach: 5 },
  targetingProfile: { enemy: true, reachAfterMove: true, preferredTargetId: "low", preferredTargetName: "Low" } };
const context = { profile: { hpPercent: 1, reach: 5, speed: 30, conditions: { slugs: [] } }, battlefield: { enemies: [low], allies: [] } };
const overkill = (result) => result.reasons.some((reason) => /nearly down/.test(reason));
assert.equal(overkill(scoreCandidate(context, strideStrike, [], [strideStrike])), false, "the move is not part of the attack's cost");

const swing = { id: "vs", slug: "vicious-swing", name: "Vicious Swing", source: "custom-curated", role: "damage", actionCost: 2, available: true,
  traits: ["attack", "flourish"], averageDamage: 40, damageProfile: { average: 40 }, attackTrait: true, preferredTarget: { ...low, distance: 5 },
  activityProfile: { includes: ["strike"], includesStrike: true }, targetingProfile: { enemy: true } };
const near = { ...context, battlefield: { enemies: [{ ...low, distance: 5 }], allies: [] } };
assert.equal(overkill(scoreCandidate(near, swing, [], [swing])), true, "a 2-action attack on a nearly-down foe is still overkill");

console.log("Overkill move-composite tests passed.");
