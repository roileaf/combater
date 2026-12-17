import assert from "node:assert/strict";
import { strideIntoMelee } from "../planner.js";

// Pilot: a Drifter on the Ranged Striker tactic never Strode into melee for Reloading Strike: every
// Stride stopped at the pistol's stand-off range, so the rapier half never reached. With a melee
// payoff out of reach, offer a Stride copy that ends in melee reach of its target.
const stride = { id: "stride", slug: "stride", name: "Stride", actionCost: 1, role: "movement", source: "generic", suggestedTarget: { id: "d1", name: "Dragon 1", type: "enemy" } };
const dragon = { id: "d1", name: "Dragon 1", type: "enemy" };
const reloadingStrike = { id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", role: "damage", needsApproach: true,
  targetingProfile: { enemy: true, reach: true }, activityProfile: { includesStrike: true, pricedAsMeleeStrike: true }, suggestedTarget: dragon };
const pistol = { id: "pistol", name: "Pistol", source: "strike", isRanged: true, needsApproach: true, range: { max: 60 }, suggestedTarget: dragon };

const offered = strideIntoMelee([stride], [reloadingStrike], 60, 5);
assert.equal(offered.length, 1, "one melee Stride for the dragon");
assert.equal(offered[0].activityProfile.approachReach, 5, "ends in melee reach");
assert.notEqual(offered[0].id, stride.id, "its own action key");
assert.equal(offered[0].suggestedTarget.id, "d1");
assert.equal(offered[0].slug, "stride", "still a Stride (Into the Fray, conflicts)");
assert.deepEqual(strideIntoMelee([stride], [reloadingStrike], null, 5), [], "no stand-off: the plain Stride already closes to melee");
assert.deepEqual(strideIntoMelee([stride], [pistol], 60, 5), [], "a ranged payoff doesn't need it");
assert.deepEqual(strideIntoMelee([], [reloadingStrike], 60, 5), [], "no Stride to copy");
const rapier = { id: "rapier", name: "Rapier", source: "strike", isRanged: false, needsApproach: true, range: { max: 5 }, suggestedTarget: dragon };
assert.equal(strideIntoMelee([stride], [rapier], 60, 5).length, 1, "a melee Strike counts");
console.log("Stride into melee tests passed.");
