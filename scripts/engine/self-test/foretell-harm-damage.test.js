import assert from "node:assert/strict";
import { readPreviousActionGate } from "../action/classifier.js";
import { stepSatisfiesPreviousRequirements } from "../planner/rules.js";

// Run 9: Foretell Harm followed a Heal the oracle cast on herself. AoN (Player Core 2):
// "Requirements Your previous action was to Cast a non-cantrip Spell that dealt damage."
const foretell = {
  name: "Foretell Harm",
  system: { description: { value: "<p><strong>Frequency</strong> once per round</p><p><strong>Requirements</strong> Your previous action was to Cast a non-cantrip Spell that dealt damage</p><hr /><p>At the beginning of your target's next turn, it takes damage equal to twice the triggering spell's rank.</p>" } },
};
const gate = readPreviousActionGate(foretell);
assert.ok(gate.previousActionRequirements.includes("non-cantrip-spell"), "still needs a non-cantrip spell");

const spell = (name, role, extra = {}) => ({
  id: `spell-${name}`, name, slug: name.toLowerCase(), source: "spell-curated", role, rank: 1, isCantrip: false,
  activityProfile: { spell: true, rank: 1, cantrip: false }, ...extra,
});
const heal = spell("Heal", "healing", { damageProfile: { formula: "1d8", kinds: ["damage", "healing"], average: 4.5 }, suggestedTarget: { type: "self", id: "oracle" } });
const fireball = spell("Breathe Fire", "area-damage", { damageProfile: { formula: "2d6", kinds: ["damage"], average: 7 } });
const fear = spell("Fear", "debuff");
assert.equal(stepSatisfiesPreviousRequirements(heal, gate.previousActionRequirements), false, "a Heal deals no damage: Foretell Harm can't follow it");
assert.equal(stepSatisfiesPreviousRequirements(fear, gate.previousActionRequirements), false, "nor a non-damaging Fear");
assert.equal(stepSatisfiesPreviousRequirements(fireball, gate.previousActionRequirements), true, "a damaging non-cantrip spell enables it");

// A plain "previous action was to Cast a non-cantrip spell" requirement keeps accepting any such spell.
const plain = readPreviousActionGate({ name: "X", system: { description: { value: "<p><strong>Requirements</strong> Your previous action was to Cast a non-cantrip spell.</p>" } } });
assert.equal(stepSatisfiesPreviousRequirements(fear, plain.previousActionRequirements), true, "no damage clause: any non-cantrip spell");

console.log("foretell-harm-damage.test.js passed");
