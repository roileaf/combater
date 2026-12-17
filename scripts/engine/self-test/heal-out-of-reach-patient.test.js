import assert from "node:assert/strict";
import { outOfReachHealingPatient } from "../scoring/gates.js";

// A lightly hurt creature in reach (the healer at 84%, an ally at 80% next to it) must not hide a
// dying ally 40 ft away: that patient is worth a Stride, then the heal.
const battleMedicine = { id: "bm", slug: "battle-medicine", name: "Battle Medicine", role: "healing", skill: "medicine", actionCost: 1, targetingProfile: { ally: true, self: true, reach: true } };
const profile = { hpPercent: 0.84, reach: 5, conditions: { slugs: [] } };
const nearby = { id: "creed", name: "Battle Creed", distance: 5, hpPercent: 0.8, conditions: { slugs: [] } };
const dying = { id: "fighter", name: "Fighter", distance: 40, hpPercent: 0, conditions: { slugs: ["dying"] } };
const low = { id: "sniper", name: "Sniper", distance: 30, hpPercent: 0.3, conditions: { slugs: [] } };
const context = (allies) => ({ profile, battlefield: { allies, enemies: [] }, allies });

assert.equal(outOfReachHealingPatient(context([nearby, dying]), profile, battleMedicine)?.id, "fighter", "the dying Fighter out of reach is the patient");
assert.equal(outOfReachHealingPatient(context([nearby, low, dying]), profile, battleMedicine)?.id, "fighter", "dying goes before merely low");
assert.equal(outOfReachHealingPatient(context([nearby]), profile, battleMedicine), null, "nobody badly hurt out of reach");
// Only a dying ally is worth walking away from the fight for: a 30% ally keeps the normal heal path.
assert.equal(outOfReachHealingPatient(context([nearby, low]), profile, battleMedicine), null, "a low but conscious ally out of reach is left to the normal heal gate");
const adjacentDying = { ...dying, distance: 5 };
assert.equal(outOfReachHealingPatient(context([adjacentDying]), profile, battleMedicine), null, "a dying ally already in reach needs no Stride");

console.log("Out-of-reach heal patient tests passed.");
