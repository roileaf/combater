import assert from "node:assert/strict";
import { readDroppableWeapons } from "../../readers/actor-profile.js";
import { readActionRequirementAvailability } from "../../readers/generic-action-reader.js";
import { blockedCandidateResult } from "../scoring/gates.js";
import { hasPlanConflict } from "../planner/conflicts.js";
import { releaseDropsWeapon } from "../../rules/grip-release.js";

// Pilot: 17 expert turns used Battle Medicine with a pistol and rapier (or two pistols) in hand. Letting
// go of a one-handed weapon is a free Release too; it drops to the floor and picking it up costs an
// Interact, the same as regripping a two-handed weapon.
const pistol = { id: "pis", name: "Pistol", type: "weapon", system: { equipped: { carryType: "held", handsHeld: 1 }, usage: { value: "held-in-one-hand", hands: 1 }, traits: { value: [] } } };
const rapier = { id: "rap", name: "Rapier", type: "weapon", system: { equipped: { carryType: "held", handsHeld: 1 }, usage: { value: "held-in-one-hand", hands: 1 }, traits: { value: [] } } };
const sheathed = { ...rapier, id: "sheathed", system: { ...rapier.system, equipped: { carryType: "worn", handsHeld: 0 } } };
assert.deepEqual(readDroppableWeapons({ items: [pistol, rapier, sheathed] }), ["pis", "rap"], "held one-handed weapons can be dropped");

const battleMedicine = { id: "battle-medicine", slug: "battle-medicine", name: "Battle Medicine", role: "healing", actionCost: 1,
  activityProfile: { requiresFreeHand: true, medicine: true }, targetingProfile: { ally: true, self: true, reach: true } };
const dual = { handsFree: 0, releasableGripHands: 0, twoHandGripWeaponIds: [], droppableWeaponIds: ["pis", "rap"] };
const hurt = { id: "cleric", name: "Cleric", hpPercent: 0.2, distance: 5, conditions: { slugs: [] } };
const board = { profile: { ...dual, hpPercent: 0.3 }, allies: [hurt], battlefield: { allies: [hurt] } };
assert.equal(blockedCandidateResult(board, battleMedicine, { role: "healing", profile: dual, target: hurt })?.reason ?? null, null, "drop the pistol, Battle Medicine");
assert.equal(readActionRequirementAvailability(battleMedicine, { profile: dual }).available, true, "the reader agrees");
assert.equal(releaseDropsWeapon(dual), true);
assert.equal(releaseDropsWeapon({ ...dual, releasableGripHands: 1 }), false, "a two-handed grip lets go without dropping");

const trip = { ...battleMedicine, id: "trip", slug: "trip", name: "Trip", role: "debuff", traits: ["attack"], activityProfile: { requiresFreeHand: true } };
assert.equal(blockedCandidateResult(board, trip, { role: "debuff", profile: dual })?.reason, "No free hand available.", "an attack maneuver still needs a free hand");

const released = { ...battleMedicine, releasesGrip: true };
const pistolStrike = { id: "pis-strike", name: "Pistol", source: "strike", item: { id: "pis" }, actionCost: 1 };
assert.equal(hasPlanConflict({ profile: dual }, pistolStrike, [released]), true, "no Strike with a weapon that may be on the floor");
assert.equal(hasPlanConflict({ profile: dual }, pistolStrike, [battleMedicine]), false);
console.log("Drop weapon release tests passed.");
