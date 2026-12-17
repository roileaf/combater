import assert from "node:assert/strict";
import { advancePlanState, createPlanState } from "../plan-state.js";

// A thrown alchemical bomb is used up (AoN Traits 'Consumable': "An item with this trait can be used only once.").
// run8 L1-mixed Monk_1-r3 held its only Lesser Frost Vial (quantity 1) and planned to throw it, then Draw and
// throw a second one.
const vial = (quantity) => ({ id: "vial", name: "Frost Vial (Lesser)", type: "weapon",
  system: { quantity, traits: { value: ["alchemical", "bomb", "cold", "consumable", "splash"] } } });
const enemy = { id: "pug", name: "Pugwampi 2", type: "enemy" };
const context = { profile: { level: 1 }, battlefield: { enemies: [enemy], allies: [], targets: [enemy] }, targets: [enemy] };
const throwVial = (item, id = "frost-vial") => ({ id, name: "Frost Vial (Lesser)", slug: "frost-vial-lesser", source: "strike", role: "attack",
  actionCost: 1, item, activityProfile: { includes: ["strike"], includesStrike: true }, suggestedTarget: enemy });
const drawThrow = (item) => ({ ...throwVial(item, "draw-frost-vial"), name: "Draw Frost Vial (Lesser) -> Strike", source: "system-inferred", actionCost: 2 });

const one = vial(1);
const first = advancePlanState(context, createPlanState(context), throwVial(one));
assert.equal(first.resourceLegal, true, "the one vial can be thrown");
assert.equal(advancePlanState(context, first, drawThrow(one)).resourceLegal, false, "no second vial to draw and throw");
assert.equal(advancePlanState(context, first, throwVial(one, "frost-vial-map-1")).resourceLegal, false, "no second throw of the same vial");

const two = vial(2);
const firstOfTwo = advancePlanState(context, createPlanState(context), throwVial(two));
assert.equal(advancePlanState(context, firstOfTwo, drawThrow(two)).resourceLegal, true, "a second vial can be drawn and thrown");

// A plain Draw doesn't use the bomb up.
const drawOnly = { id: "draw-vial", name: "Draw Frost Vial (Lesser)", slug: "draw-frost-vial", source: "system-inferred", role: "utility", actionCost: 1, item: one, activityProfile: { includes: ["interact"] } };
assert.equal(advancePlanState(context, advancePlanState(context, createPlanState(context), drawOnly), throwVial(one)).resourceLegal, true, "drawing doesn't spend it");

// A thrown weapon leaves your hand and lands by the target: with one dagger there is nothing left to
// Draw and throw again this turn (run10 L13 Alchemist "Dagger (Thrown) | Draw -> Dagger (Thrown)").
const daggerItem = (quantity, property = []) => ({ id: "dagger", name: "Dagger", type: "weapon",
  system: { quantity, runes: { property }, traits: { value: ["agile", "finesse", "thrown-10", "versatile-s"] } } });
const throwDagger = (item, id = "strike-dagger-thrown") => ({ id, name: "Dagger (Thrown)", slug: "strike", source: "strike", altUsage: "thrown",
  role: "damage", actionCost: 1, item, range: { increment: 10, max: 60 }, isRanged: true, suggestedTarget: enemy });
const oneDagger = daggerItem(1);
const thrownOnce = advancePlanState(context, createPlanState(context), throwDagger(oneDagger));
assert.equal(thrownOnce.resourceLegal, true, "the dagger can be thrown");
assert.equal(advancePlanState(context, thrownOnce, throwDagger(oneDagger, "strike-dagger-thrown-map-1")).resourceLegal, false,
  "the only dagger is on the ground");
const twoDaggers = daggerItem(2);
assert.equal(advancePlanState(context, advancePlanState(context, createPlanState(context), throwDagger(twoDaggers)),
  throwDagger(twoDaggers, "strike-dagger-thrown-map-1")).resourceLegal, true, "a second dagger can be thrown");
// A returning weapon flies back to your hand (AoN Equipment: returning rune).
const returning = daggerItem(1, ["returning"]);
assert.equal(advancePlanState(context, advancePlanState(context, createPlanState(context), throwDagger(returning)),
  throwDagger(returning, "strike-dagger-thrown-map-1")).resourceLegal, true, "a returning dagger comes back");
// Its melee usage never throws it.
const stab = { ...throwDagger(oneDagger, "strike-dagger"), altUsage: null, name: "Dagger", range: { max: 5 }, isRanged: false };
assert.equal(advancePlanState(context, advancePlanState(context, createPlanState(context), stab), stab).resourceLegal, true, "stabbing twice is fine");

console.log("Bomb quantity tests passed.");
