import assert from "node:assert/strict";
import { bombStrikesFromOptions, withBombBackingStrike } from "../backing-strike.js";
import { advancePlanState, createPlanState } from "../plan-state.js";
import { isRepeatablePlanningAction } from "../planner/conflicts.js";
import { scoreCandidate } from "../scoring.js";
import { ALCHEMIST_ACTIONS } from "../../catalog/class-actions/alchemist.js";
import { smokeScenario } from "./class-smoke/harness.js";
import { classTacticAdjustment } from "../../rules/class-tactics.js";

// Quick Bomber (Player Core 2, AoN Feats ID 5764): 1 action, no frequency. "Interact to draw a bomb ...
// then Strike with the bomb." It throws the best bomb carried, with that bomb's range and damage.
const bombItem = (id, name, quantity, damage = {}, splash = 1) => ({ id, name, type: "weapon", quantity,
  system: { quantity, range: 20, damage, splashDamage: { value: splash }, traits: { value: ["alchemical", "bomb", "consumable", "splash"] } } });
const bombStrike = (item, averageDamage) => ({ id: `strike-${item.id}`, name: item.name, source: "strike", slug: "strike", actionCost: 1,
  averageDamage, item, traits: ["attack", "alchemical", "bomb", "consumable", "splash"], range: { increment: 20, max: 120 }, isRanged: true,
  strike: { ready: false, totalModifier: 25 }, available: true });
const fire = bombItem("fire", "Alchemist's Fire (Greater)", 6, { dice: 3, die: "d8", persistent: { number: 3, faces: null, type: "fire" } }, 3);
const vial = bombItem("vial", "Versatile Vial", 7, { dice: 1, die: "d6", persistent: null });
const dagger = { id: "strike-dagger", name: "Dagger", source: "strike", slug: "strike", actionCost: 1, averageDamage: 9,
  item: { id: "dagger", name: "Dagger", type: "weapon", system: { traits: { value: ["agile", "finesse", "thrown-10"] } } }, traits: ["attack", "agile", "finesse", "thrown-10"] };
const strikes = [bombStrike(vial, 8.5), dagger, bombStrike(fire, 13.5)];

// Best bomb first, by damage plus persistent damage plus splash; never a non-bomb, never an empty stack.
assert.deepEqual(bombStrikesFromOptions(strikes).map((strike) => strike.item.id), ["fire", "vial"]);
assert.deepEqual(bombStrikesFromOptions([bombStrike(bombItem("none", "Empty", 0), 30), dagger]), []);

const quickBomber = { ...ALCHEMIST_ACTIONS.find((action) => action.slug === "quick-bomber"), id: "quick-bomber", name: "Quick Bomber",
  source: "class-curated", actionCost: 1, role: "damage", available: true, traits: [] };
const backed = withBombBackingStrike(quickBomber, strikes);
assert.equal(backed.activityProfile.backingStrike.item.id, "fire", "Quick Bomber throws Alchemist's Fire, not the vial");
assert.equal(backed.activityProfile.backingStrike.averageDamage, 13.5 + 3 + 3, "persistent and splash count");
assert.equal(backed.targetingProfile.maxRange, 120, "range is the bomb's six increments, not 20 ft");
assert.equal(backed.range.increment, 20);
assert.equal(withBombBackingStrike(quickBomber, [dagger]), quickBomber, "no bomb carried: unchanged");

// It repeats like a Strike (no frequency).
assert.equal(isRepeatablePlanningAction({}, backed), true, "Quick Bomber can be used again");

// Each throw uses up a bomb: one Alchemist's Fire is thrown once.
const enemy = { id: "orc", name: "Orc", type: "enemy", distance: 15 };
const planContext = { profile: { level: 13 }, battlefield: { enemies: [enemy], allies: [], targets: [enemy] }, targets: [enemy] };
const lastFire = withBombBackingStrike(quickBomber, [bombStrike(bombItem("fire1", "Alchemist's Fire", 1), 10)]);
const once = advancePlanState(planContext, createPlanState(planContext), { ...lastFire, suggestedTarget: enemy });
assert.equal(once.resourceLegal, true, "the one bomb can be thrown");
assert.equal(advancePlanState(planContext, once, { ...lastFire, id: "quick-bomber-map-1", suggestedTarget: enemy }).resourceLegal, false,
  "no second throw of the only bomb");
const stack = advancePlanState(planContext, createPlanState(planContext), { ...backed, suggestedTarget: enemy });
assert.equal(advancePlanState(planContext, stack, { ...backed, id: "quick-bomber-map-1", suggestedTarget: enemy }).resourceLegal, true,
  "six bombs: a second throw is fine");

// Priced as the bomb's Strike: a far throw takes the range-increment penalty (-2 per increment past the
// first, AoN Rules ID 2195), so closing in first can pay.
const boardAt = (distance) => smokeScenario({ id: "qb", classSlug: "alchemist", subclassSlug: "bomber", level: 13,
  enemies: [{ id: "orc", name: "Orc", distance, ac: 30, hp: 200 }], strikes: [] }).context;
const scoreAt = (action, distance) => Number(scoreCandidate(boardAt(distance), action, [], []).score);
assert.ok(scoreAt(backed, 15) - scoreAt(backed, 65) >= 12, `Quick Bomber at 65 ft scores below 15 ft (${scoreAt(backed, 15)} vs ${scoreAt(backed, 65)})`);
const backedVial = withBombBackingStrike(quickBomber, [bombStrike(vial, 8.5)]);
assert.ok(scoreAt(backed, 15) > scoreAt(backedVial, 15), "the better bomb makes the better Quick Bomber");
// No bomb carried and nothing to price it with: still the class's bomb action, as before.
assert.ok(scoreAt(quickBomber, 15) > 0);

// Draw X -> Strike pays the same range-increment penalty as the Strike it makes.
const drawFire = { id: "draw-strike-fire", name: "Draw Alchemist's Fire (Greater) -> Strike", slug: "draw-strike-alchemists-fire-greater",
  actionCost: 2, source: "system-inferred", role: "damage", available: true, item: fire, averageDamage: 13.5,
  activityProfile: { includes: ["draw", "strike"], includesStrike: true, drawsWeapon: true }, targetingProfile: { enemy: true, maxRange: 120 },
  range: { max: 120, increment: 20 }, traits: ["alchemical", "bomb", "consumable", "splash"], attackTrait: true };
assert.ok(scoreAt(drawFire, 15) - scoreAt(drawFire, 65) >= 12, `Draw -> Strike at 65 ft scores below 15 ft (${scoreAt(drawFire, 15)} vs ${scoreAt(drawFire, 65)})`);

// A healing consumable is worth the alchemist's push when its own patient needs it, not whenever any ally
// is scratched: a 40% Bard who can act for herself gets less than a dying or 20% ally, a 90% one nothing.
const alchemistProfile = { classSlug: "alchemist", subclassSlug: "bomber", level: 13 };
const potion = { id: "potion", name: "Healing Potion (Greater)", slug: "healing-potion-greater", role: "healing", type: "consumable",
  item: { type: "consumable" } };
const healDelta = (patient) => classTacticAdjustment(alchemistProfile, potion, { role: "healing", consumable: true, target: patient,
  context: { battlefield: { allies: [patient, { id: "scratched", hpPercent: 0.5 }] } } }).scoreDelta;
const dying = healDelta({ id: "bard", hpPercent: 0, conditions: { slugs: ["dying"], values: { dying: 1 } } });
const low = healDelta({ id: "bard", hpPercent: 0.2 });
const half = healDelta({ id: "bard", hpPercent: 0.4 });
const fine = healDelta({ id: "bard", hpPercent: 0.9 });
assert.ok(dying > half && low > half, `a patient in danger is worth more (${dying}, ${low} vs ${half})`);
assert.ok(half > fine, `a 40% patient is worth more than a 90% one (${half} vs ${fine})`);

console.log("Alchemist Quick Bomber tests passed.");
