import assert from "node:assert/strict";
import { blockedCandidateResult } from "../scoring/gates.js";
import { HARD_BLOCK_SCORE } from "../scoring/weights.js";

// Rage: "Requirements You aren't fatigued or raging." Already raging, it is illegal, not just weak
// (run7 L9-casters Barbarian r3 and L17-boss Barbarian r2 re-Raged).
const rage = { id: "rage", slug: "rage", name: "Rage", source: "custom-curated", role: "combat-buff", actionCost: 1, activityProfile: {} };
const context = { battlefield: { allies: [], enemies: [] } };
assert.equal(blockedCandidateResult(context, rage, { profile: { combatState: { rageActive: true } }, siblingActions: [] })?.score, HARD_BLOCK_SCORE, "raging: blocked");
assert.equal(blockedCandidateResult(context, rage, { profile: { combatState: { rageActive: false } }, siblingActions: [] }), null, "not raging: allowed");

// "rage" is inside "Courageous Anthem": the bard's anthem is not a Rage (run7 L9-casters Barbarian r2).
const { readCombatState } = await import("../../rules/combat-state.js");
const effect = (name, slug) => ({ name, type: "effect", slug, system: { slug } });
const anthem = { items: [effect("Spell Effect: Courageous Anthem", "spell-effect-courageous-anthem")], itemTypes: { effect: [effect("Spell Effect: Courageous Anthem", "spell-effect-courageous-anthem")] } };
assert.equal(readCombatState(anthem).rageActive, false, "Courageous Anthem is not Rage");
const raging = { items: [effect("Effect: Rage", "effect-rage")], itemTypes: { effect: [effect("Effect: Rage", "effect-rage")] } };
assert.equal(readCombatState(raging).rageActive, true, "Effect: Rage is Rage");

console.log("Rage while raging tests passed.");
