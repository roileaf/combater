import assert from "node:assert/strict";
import { rebalancePlanMap } from "../planner.js";

// Hunted Shot: "Make two Strikes against your hunted prey with the required weapon ... Apply your
// multiple attack penalty to each Strike normally." With one bow, Strike -> Hunted Shot and
// Hunted Shot -> Strike roll the same three attacks at the same MAP, but only the plain Strike can
// turn to another enemy once the prey drops: the prey-only shots go first (pilot rangers fired
// Hunted Shot last, its two arrows at -5/-10, and the judges and players both opened with it).
const bow = { type: "weapon", id: "longbow", name: "Longbow" };
const strike = {
  id: "longbow", name: "Longbow", slug: "strike", source: "strike", actionCost: 1, traits: [], item: bow,
  attackIndex: 1, mapPenalty: 0, score: 100, mapBase: { score: 100, reason: "Longbow", reload: "", volley: "" },
};
const huntedShot = {
  id: "hunted-shot", name: "Hunted Shot", slug: "hunted-shot", source: "class-curated", actionCost: 1, traits: ["flourish", "ranger"],
  backingStrike: { item: bow }, role: "multiattack",
  activityProfile: { includes: ["strike", "strike"], includesStrike: true, mapAppliesPerStrike: true, requiresTargetCondition: "hunted-prey" },
  attackIndex: 2, mapPenalty: 5, score: 150, mapBase: { score: 150, reason: "Hunted Shot", reload: "", volley: "" },
};
const huntPrey = { id: "hunt-prey", name: "Hunt Prey", slug: "hunt-prey", actionCost: 1, activityProfile: { targetMark: "hunted-prey" } };

const ordered = rebalancePlanMap([huntPrey, strike, huntedShot]);
assert.deepEqual(ordered.map((step) => step.name), ["Hunt Prey", "Hunted Shot", "Longbow"], "the prey-only shots lead");
assert.deepEqual(ordered.map((step) => step.mapPenalty ?? null), [null, 0, 10], "Hunted Shot at 0/-5, the Strike at -10");
// The plan is worth what the cheapest deal was: reordering must not cost it against other plans.
const unlocked = { ...huntedShot, activityProfile: { ...huntedShot.activityProfile, requiresTargetCondition: undefined } };
const total = (steps) => steps.reduce((sum, step) => sum + (Number(step.score) || 0), 0);
assert.ok(Math.abs(total(ordered) - total(rebalancePlanMap([huntPrey, strike, unlocked]))) < 1e-9, "same plan value as the cost order");

// A different (agile) weapon changes what MAP costs: the cheapest deal still decides, as before.
const dagger = { ...strike, id: "dagger", name: "Dagger", item: { type: "weapon", id: "dagger", name: "Dagger" }, traits: ["agile"], score: 100, mapBase: { score: 100, reason: "Dagger", reload: "", volley: "" } };
assert.deepEqual(rebalancePlanMap([dagger, huntedShot]).map((step) => step.name), ["Dagger", "Hunted Shot"], "another weapon keeps the cost order");

console.log("Hunted Shot order tests passed.");
