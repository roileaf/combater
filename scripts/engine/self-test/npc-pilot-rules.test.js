// Rules the NPC pilot caught the planner breaking (2026-12-15).
import assert from "node:assert/strict";
import { classifySpell } from "../spell/classifier.js";
import { targetFullyImmuneToDamage } from "../scoring/facts.js";

// A spell with no range, no target and no area affects only its caster.
const elementalForm = classifySpell({
  name: "Elemental Form",
  system: { range: { value: "" }, target: { value: "" }, area: null, traits: { value: ["polymorph"] }, description: { value: "<p>You call upon the power of the planes to transform into a Medium elemental battle form. You gain resistance against the creature you target.</p>" } },
});
assert.deepEqual(elementalForm.targetingProfile, { self: true }, "Elemental Form targets only its caster");
const harmonizeSelf = classifySpell({
  name: "Harmonize Self",
  system: { range: { value: "" }, target: { value: "" }, area: null, traits: { value: ["healing", "vitality"] }, description: { value: "<p>You regain Hit Points.</p>" } },
});
assert.deepEqual(harmonizeSelf.targetingProfile, { self: true }, "a self-only healing spell can't heal allies");

// Vitality damage harms only undead and void-healing creatures.
const vitality = { role: "save-damage", damageProfile: { type: "vitality" }, damageTypes: ["vitality"] };
assert.equal(targetFullyImmuneToDamage({}, vitality, { traits: ["human", "humanoid"] }), true, "vitality damage leaves the living untouched");
assert.equal(targetFullyImmuneToDamage({}, vitality, { traits: ["undead", "zombie"] }), false, "vitality damage harms undead");
assert.equal(targetFullyImmuneToDamage({}, vitality, { traits: [] }), false, "unknown traits are not assumed living");
