import assert from "node:assert/strict";
import { hasPlanConflict } from "../planner/conflicts.js";

// Pilot: Drifters wanted Stride -> Reloading Strike -> pistol shot. "Don't walk if the attack
// already reaches" blocked the shot, though the Stride was for the melee Reloading Strike (an
// approach step), not for the gun.
const dragon = { id: "dragon", name: "Dragon", type: "enemy", distance: 20, hpPercent: 1, conditions: { slugs: [], values: {} } };
const context = { targets: [dragon], battlefield: { targets: [dragon], enemies: [dragon], allies: [] }, profile: { actorType: "character", speed: 30 } };
const pistolItem = { id: "pistol", name: "Pistol", type: "weapon", system: { range: { increment: 40 }, reload: { value: "1" } } };
const pistol = { id: "strike-pistol", source: "strike", slug: "strike", name: "Pistol", actionCost: 1, item: pistolItem, isRanged: true, range: { increment: 40, max: 240 }, traits: ["attack"], suggestedTarget: dragon, preferredTarget: dragon };
const stride = { id: "stride", source: "generic", slug: "stride", name: "Stride", actionCost: 1 };
const reloadingStrike = { id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", actionCost: 1, needsApproach: true, suggestedTarget: dragon, activityProfile: { includes: ["strike", "reload"], includesStrike: true, reload: true }, targetingProfile: { enemy: true, reach: true } };

assert.equal(hasPlanConflict(context, pistol, [stride]), true, "a Stride before a shot that already reaches is wasted");
assert.equal(hasPlanConflict(context, pistol, [stride, reloadingStrike]), false, "the Stride served the melee approach step");

console.log("Stride served an approach tests passed.");
