import assert from "node:assert/strict";
import { readSpellActions } from "../../readers/spell-reader.js";
import { healAmount } from "../scoring/role-tactics.js";

// Run 9 (L5 Animist): the 2-action Heal was priced at 1d8 (4.5). AoN Heal/Harm (remaster): the
// 2-action version has range 30 feet and restores 8 more Hit Points ("increase the Hit Points restored
// by 8"), and the heightened (+1) entry raises that extra healing by 8. The 1-action (touch) and
// 3-action (30-ft emanation) versions get no +8; nor does the damage the spell deals.
const healItem = (slug, name, rank) => ({
  id: slug, uuid: `Actor.c.Item.${slug}`, type: "spell", slug, name,
  system: {
    slug, location: { value: "divine" }, level: { value: rank }, time: { value: "1 to 3" },
    traits: { value: ["healing", "manipulate", slug === "heal" ? "vitality" : "void"] }, range: { value: "varies" },
    target: { value: "1 willing living creature or 1 undead" },
    defense: { save: { basic: true, statistic: "fortitude" } },
    damage: { 0: { formula: "1d8", kinds: ["damage", "healing"], type: slug === "heal" ? "vitality" : "void" } },
  },
});
const average = (action) => Number(action?.damageProfile?.average ?? action?.activityProfile?.averageDamage);
const read = (item) => {
  const entry = { id: "divine", system: { prepared: { value: "spontaneous" } } };
  const actor = { id: "c", type: "character", system: {}, itemTypes: { spell: [item], spellcastingEntry: [entry] }, spellcasting: [entry] };
  const zombie = { id: "zombie", name: "Zombie", distance: 20, traits: ["undead"] };
  return readSpellActions({ actor: { document: actor }, profile: { reach: 5 }, battlefield: { enemies: [zombie], targets: [], allies: [] } });
};

for (const rank of [1, 3]) {
  const heals = read(healItem("heal", "Heal", rank)).filter((action) => action.slug === "heal" && action.role === "healing");
  const byCost = Object.fromEntries(heals.map((action) => [action.actionCost, action]));
  assert.ok(byCost[1] && byCost[2] && byCost[3], `Heal rank ${rank}: 1-, 2- and 3-action healing variants`);
  assert.equal(byCost[2].targetingProfile.maxRange, 30, "2-action Heal reaches 30 ft");
  assert.equal(average(byCost[2]) - average(byCost[1]), 8 * rank, `2-action Heal rank ${rank} restores 8×rank more than the touch version`);
  assert.equal(average(byCost[3]), average(byCost[1]), "the 3-action emanation restores the base dice only");
  assert.equal(healAmount(byCost[2], {}) - healAmount(byCost[1], {}), 8 * rank, "the scorer prices the +8 too");
  const vsUndead = read(healItem("heal", "Heal", rank)).filter((action) => action.slug === "heal" && action.actionCost === 2 && action.role !== "healing");
  for (const action of vsUndead) assert.equal(average(action), average(byCost[1]), "Heal's damage to undead gets no +8");
}

// Harm: the +8 is for healing an undead creature only, never the damage to the living.
const harms = read(healItem("harm", "Harm", 2)).filter((action) => action.slug === "harm");
const harmHeal = harms.filter((action) => action.role === "healing");
const harmHurt = harms.filter((action) => action.role !== "healing" && action.actionCost === 2);
const harmHealBy = Object.fromEntries(harmHeal.map((action) => [action.actionCost, action]));
assert.ok(harmHealBy[1] && harmHealBy[2] && harmHurt.length, "Harm reads healing-undead and damage variants");
assert.equal(average(harmHealBy[2]) - average(harmHealBy[1]), 16, "2-action Harm healing undead at rank 2: +16");
const harmHurtTouch = harms.find((action) => action.role !== "healing" && action.actionCost === 1);
for (const action of harmHurt) assert.equal(average(action), average(harmHurtTouch), "2-action Harm damage gets no +8");

console.log("heal-two-action-amount.test.js passed");
