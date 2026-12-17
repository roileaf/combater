import assert from "node:assert/strict";
import { strikeAverageDamage } from "../../readers/action/reader.js";

// A Strike's average damage counted only the weapon dice: a +3 greater striking flaming shock frost longsword
// read 13.5, missing Strength, weapon specialization and three 1d6 energy runes (run7 L17-horde Exemplar_17:
// a foe at 16.5 HP read as a two-hit kill). PF2e: weapon specialization 2/3/4 at expert/master/legendary,
// doubled by greater weapon specialization; melee and thrown Strikes add Strength, propulsive half.
const actor = {
  abilities: { str: { mod: 6 }, dex: { mod: 4 } },
  items: [{ type: "feat", slug: "weapon-specialization", system: { slug: "weapon-specialization" } }],
};
const longsword = {
  breakdown: "Strength +6, Master +23, Weapon Potency +3",
  item: { isMelee: true, isRanged: false, system: { damage: { dice: 3, die: "d8", damageType: "slashing", modifier: 0 }, runes: { property: ["flaming", "shock", "frost", "ghost-touch"] }, traits: { value: [] } } },
};
// 3d8 (13.5) + Str 6 + master specialization 3 + 3 x 1d6 (10.5)
assert.equal(strikeAverageDamage(longsword, actor), 33);

const greater = { ...actor, items: [...actor.items, { type: "feat", slug: "greater-weapon-specialization", system: { slug: "greater-weapon-specialization" } }] };
assert.equal(strikeAverageDamage(longsword, greater), 36, "greater weapon specialization doubles it");

const longbow = {
  breakdown: "Dexterity +4, Expert +12",
  item: { isMelee: false, isRanged: true, system: { damage: { dice: 1, die: "d8", damageType: "piercing" }, runes: { property: [] }, traits: { value: ["deadly-d10", "volley-30"] } } },
};
assert.equal(strikeAverageDamage(longbow, { abilities: actor.abilities, items: [] }), 4.5, "a plain ranged Strike adds no attribute");
const sling = { ...longbow, item: { ...longbow.item, system: { ...longbow.item.system, traits: { value: ["propulsive"] } } } };
assert.equal(strikeAverageDamage(sling, { abilities: actor.abilities, items: [] }), 7.5, "propulsive adds half Strength");

console.log("Strike damage average tests passed.");
