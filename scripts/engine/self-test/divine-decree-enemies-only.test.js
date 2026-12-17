import assert from "node:assert/strict";
import { classifySpell } from "../spell/classifier.js";

// Divine Decree: "You deal 7d10 spirit damage to your enemies in the area" -- allies in the
// emanation are never hurt, so the area is enemies-only.
const decree = {
  id: "decree", type: "spell", name: "Divine Decree", slug: "divine-decree",
  system: {
    level: { value: 7 }, time: { value: "2" }, traits: { value: ["concentrate", "manipulate"] },
    area: { type: "emanation", value: 40 }, target: { value: "" },
    defense: { save: { statistic: "fortitude", basic: false } },
    damage: { 0: { formula: "7d10", type: "spirit" } },
    description: { value: "<p>You utter a potent litany from your faith, a mandate that harms those who oppose your ideals. You deal 7d10 spirit damage to your enemies in the area; each enemy must attempt a Fortitude save.</p>" },
  },
};
assert.equal(classifySpell(decree)?.targetingProfile?.enemiesOnly, true, "Divine Decree hurts only your enemies");

const fireball = {
  ...decree, id: "fireball", name: "Fireball", slug: "fireball",
  system: { ...decree.system, area: { type: "burst", value: 20 }, description: { value: "<p>A roaring blast of fire detonates at a spot you designate, dealing 6d6 fire damage.</p>" } },
};
assert.notEqual(classifySpell(fireball)?.targetingProfile?.enemiesOnly, true, "Fireball hurts everyone in the burst");

console.log("Divine Decree enemies-only tests passed.");
