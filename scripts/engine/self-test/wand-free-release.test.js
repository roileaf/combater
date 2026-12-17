import assert from "node:assert/strict";
import { blockedCandidateResult } from "../scoring/gates.js";

// Both hands full (a staff in two hands, or a weapon and a shield) and a wand stowed: Release is a
// free action, so the wand can still be drawn (Interact) and activated. Only when nothing can be
// let go of is it out of reach this turn.
const wand = { id: "wand-holy-light", name: "Holy Light", consumableItem: { id: "wand", name: "Wand of Holy Light", system: { equipped: { carryType: "worn" }, usage: { value: "held-in-one-hand" } } }, actionCost: 3, interactDrawCost: 1 };
const context = { actor: { system: { hands: { free: { really: 0 } } }, items: [] } };
const blocked = (profile) => blockedCandidateResult(context, wand, { profile });

assert.ok(!blocked({ handsFree: 0, releasableGripHands: 1, droppableWeaponIds: [] }), "staff in two hands: let go with one hand, draw the wand");
assert.ok(!blocked({ handsFree: 1, releasableGripHands: 0, droppableWeaponIds: ["mace"] }), "mace and shield: drop the mace, draw the wand");
assert.ok(blocked({ handsFree: 0, releasableGripHands: 0, droppableWeaponIds: [] }), "nothing to let go of: no hand for the wand");

console.log("Wand free Release tests passed.");
