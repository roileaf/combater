import assert from "node:assert/strict";
import { readTwoHandGrip } from "../../readers/actor-profile.js";
import { readActionRequirementAvailability } from "../../readers/generic-action-reader.js";
import { blockedCandidateResult } from "../scoring/gates.js";
import { hasPlanConflict } from "../planner/conflicts.js";

// Fix 3: both hands full only because a weapon is held in two hands (an arquebus). Release is a free
// action, so a free-hand action (Battle Medicine) is possible; the weapon can't Strike again this
// turn until regripped (an Interact the planner doesn't plan).
const arquebus = { id: "arq", name: "Arquebus", type: "weapon", system: { equipped: { carryType: "held", handsHeld: 2 }, usage: { value: "held-in-two-hands", hands: 2 }, traits: { value: [] } } };
const pistol = { id: "pis", name: "Pistol", type: "weapon", system: { equipped: { carryType: "held", handsHeld: 1 }, usage: { value: "held-in-one-hand", hands: 1 }, traits: { value: [] } } };
const rapier = { id: "rap", name: "Rapier", type: "weapon", system: { equipped: { carryType: "held", handsHeld: 1 }, usage: { value: "held-in-one-hand", hands: 1 }, traits: { value: [] } } };

assert.deepEqual(readTwoHandGrip({ items: [arquebus] }), { hands: 1, weaponIds: ["arq"] }, "an arquebus in two hands can let one go");
assert.deepEqual(readTwoHandGrip({ items: [pistol, rapier] }), { hands: 0, weaponIds: [] }, "pistol and rapier: letting go drops a weapon");

const battleMedicine = { id: "battle-medicine", slug: "battle-medicine", name: "Battle Medicine", role: "healing", actionCost: 1,
  activityProfile: { requiresFreeHand: true, medicine: true }, targetingProfile: { ally: true, self: true, reach: true } };
const gripped = { handsFree: 0, releasableGripHands: 1, twoHandGripWeaponIds: ["arq"] };
const full = { handsFree: 0, releasableGripHands: 0, twoHandGripWeaponIds: [] };
const hurt = { id: "cleric", name: "Cleric", hpPercent: 0.2, distance: 5, conditions: { slugs: [] } };
const board = (profile) => ({ profile: { ...profile, hpPercent: 0.3 }, allies: [hurt], battlefield: { allies: [hurt] } });
const blockedReason = (profile) => blockedCandidateResult(board(profile), battleMedicine, { role: "healing", profile, target: hurt })?.reason ?? null;
assert.equal(blockedReason(full), "No free hand available.", "pistol and rapier: still no free hand");
assert.equal(blockedReason(gripped), null, "arquebus in two hands: release a hand for Battle Medicine");
assert.equal(readActionRequirementAvailability(battleMedicine, { profile: gripped }).available, true, "the reader agrees");
assert.equal(readActionRequirementAvailability(battleMedicine, { profile: full }).available, false);

const trip = { ...battleMedicine, id: "trip", slug: "trip", name: "Trip", role: "debuff", traits: ["attack"], activityProfile: { requiresFreeHand: true } };
assert.equal(blockedCandidateResult(board(gripped), trip, { role: "debuff", profile: gripped })?.reason, "No free hand available.", "an attack maneuver doesn't release the grip");

const released = { ...battleMedicine, releasesGrip: true };
const arquebusStrike = { id: "arq-strike", name: "Arquebus", source: "strike", item: { id: "arq" }, actionCost: 1 };
const pistolStrike = { id: "pis-strike", name: "Pistol", source: "strike", item: { id: "pis" }, actionCost: 1 };
const ctx = { profile: gripped };
assert.equal(hasPlanConflict(ctx, arquebusStrike, [released]), true, "no arquebus Strike after letting go of it");
assert.equal(hasPlanConflict(ctx, pistolStrike, [released]), false, "another weapon is unaffected");
assert.equal(hasPlanConflict(ctx, arquebusStrike, [battleMedicine]), false, "a heal that didn't release the grip leaves it alone");
console.log("Grip release tests passed.");
