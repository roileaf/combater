import assert from "node:assert/strict";
import { spellTacticalAdjustment } from "../scoring/spells.js";
import { isWeaponFocusedCaster } from "../../rules/class-tactics.js";

// Casters spend slots on a boss or a horde, not cantrips; a variable-action spell cast for fewer
// actions than it can take is a poor use of the slot.
{
  const actor = { type: "character", level: 9, system: {}, items: [], itemTypes: {} };
  const context = (enemies, allies = [{ id: "ally-1" }, { id: "ally-2" }]) => ({
    isGM: true,
    actor: { document: actor, profile: { level: 9 } },
    profile: { level: 9 },
    targets: enemies,
    battlefield: { enemies, targets: enemies, allies },
    allies,
  });
  const enemy = (id, hpPercent = 1, level = 7) => ({ id, name: id, hpPercent, level, distance: 30, conditions: { slugs: [], values: {} } });
  const cantrip = { id: "ray", name: "Ray of Frost", source: "spell", isCantrip: true, actionCost: 2, role: "damage" };
  const topSlot = { id: "cone", name: "Cone of Cold", source: "spell", rank: 5, castRank: 5, actionCost: 2, role: "area-damage" };

  const skirmish = context([enemy("a", 0.4), enemy("b", 0.4)]);
  assert.ok(spellTacticalAdjustment(cantrip, "damage", skirmish).scoreDelta > 0, "a cantrip saves slots in a small fight");
  assert.ok(spellTacticalAdjustment(topSlot, "area-damage", skirmish).scoreDelta < 0, "a slot costs a little in a small fight");

  const horde = context([enemy("a"), enemy("b"), enemy("c")]);
  assert.equal(spellTacticalAdjustment(cantrip, "damage", horde).scoreDelta, 0, "no cantrip bonus against a horde");
  assert.ok(spellTacticalAdjustment(topSlot, "area-damage", horde).scoreDelta >= 12, "a top-rank slot is worth it against a horde");

  const boss = context([enemy("boss", 1, 11)]);
  const killer = { id: "pk", name: "Phantasmal Killer", source: "spell", rank: 4, castRank: 4, actionCost: 2, role: "save-damage" };
  assert.ok(spellTacticalAdjustment(killer, "save-damage", boss).scoreDelta > 0, "a top-rank slot is worth it against a boss");
  assert.equal(spellTacticalAdjustment(cantrip, "damage", boss).scoreDelta, 0, "no cantrip bonus against a solo boss");

  const barrage = { id: "fb", name: "Force Barrage", source: "spell", rank: 1, castRank: 1, role: "damage", variableActionCost: true, actionCostOptions: [1, 2, 3] };
  const one = spellTacticalAdjustment({ ...barrage, actionCost: 1 }, "damage", skirmish).scoreDelta;
  const three = spellTacticalAdjustment({ ...barrage, actionCost: 3 }, "damage", skirmish).scoreDelta;
  assert.ok(three - one >= 28, `one missile from a whole slot is a poor use of it (${one} vs ${three})`);
}

// Weapon-focused casters aren't pushed off their weapon by the spellcaster preference.
{
  assert.equal(isWeaponFocusedCaster({ classSlug: "cleric", subclassSlugs: ["warpriest"] }), true);
  assert.equal(isWeaponFocusedCaster({ classSlug: "bard", subclassSlugs: ["warrior"] }), true);
  assert.equal(isWeaponFocusedCaster({ classSlug: "magus" }), true);
  assert.equal(isWeaponFocusedCaster({ classSlug: "cleric", subclassSlugs: ["cloistered-cleric"] }), false);
  assert.equal(isWeaponFocusedCaster({ classSlug: "wizard" }), false);
}

console.log("Caster slot tests passed.");
