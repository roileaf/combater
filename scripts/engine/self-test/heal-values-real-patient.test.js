import assert from "node:assert/strict";
import { healingPatient, scoreCuratedRoleTactics } from "../scoring/role-tactics.js";

// A heal is worth what it does for the creature it goes to. A potion fed to the dying ally next to
// you is a revival, not a self top-up; an Elixir for the 30% ally beside you doesn't "bring up" the
// dying ally 40 ft away.
const potion = { id: "potion", slug: "healing-potion", name: "Healing Potion", source: "system-inferred", role: "healing", actionCost: 2, targetingProfile: { ally: true, self: true, reach: true }, damageProfile: { average: 30 },
  item: { id: "potion-item", type: "consumable", name: "Healing Potion", system: { description: { value: "<p>When you drink a healing potion, you regain 3d8+10 Hit Points.</p>" } } } };
const score = (context) => scoreCuratedRoleTactics(context, potion, { role: "healing", profile: context.profile, score: 0, reasons: [] });
const reasonsOf = (result) => result.reasons.join(" | ");

const hurtSelf = { hpPercent: 0.4, reach: 5, conditions: { slugs: [] } };
const dyingAdjacent = { id: "cleric", name: "Cleric", distance: 5, hpPercent: 0, conditions: { slugs: ["dying"] } };
const reviveContext = { profile: hurtSelf, battlefield: { allies: [dyingAdjacent], enemies: [] } };
assert.equal(healingPatient(reviveContext, potion).entity, dyingAdjacent, "the potion goes to the dying Cleric");
const revive = score(reviveContext);
assert.match(reasonsOf(revive), /Brings Cleric back up/);
assert.doesNotMatch(reasonsOf(revive), /is badly injured.*Gunslinger|You is badly injured/, "valued for the Cleric, not the drinker");

const healthySelf = { hpPercent: 0.9, reach: 5, conditions: { slugs: [] } };
const hurtAdjacent = { id: "spellshot", name: "Spellshot", distance: 5, hpPercent: 0.3, conditions: { slugs: [] } };
const dyingFar = { id: "sniper", name: "Sniper", distance: 40, hpPercent: 0, conditions: { slugs: ["dying"] } };
const elixirContext = { profile: healthySelf, battlefield: { allies: [hurtAdjacent, dyingFar], enemies: [] } };
assert.equal(healingPatient(elixirContext, potion).entity, hurtAdjacent, "in reach: the Spellshot");
const elixir = score(elixirContext);
assert.doesNotMatch(reasonsOf(elixir), /Brings Sniper back up/, "no revival credit for a patient it can't reach");
assert.match(reasonsOf(elixir), /Spellshot is badly injured/);

console.log("Heal values its real patient tests passed.");
