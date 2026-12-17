import assert from "node:assert/strict";
import { bestTargetForAction } from "../scoring/targets.js";

// Run 9 (L1 Magus): Spellstrike, a melee Strike with no range of its own, picked the wounded
// Pugwampi 40 ft away over the Soulbound Doll in reach, and the plan made it with no Stride first.
// An activity that makes a Strike without moving targets only what that Strike reaches.
const enemy = (id, distance, hpPercent) => ({ id, name: id, distance, hpPercent, attackTargetable: true, hp: { value: Math.round(hpPercent * 20), max: 20 } });
const doll = enemy("doll", 5, 1);
const pugwampi = enemy("pugwampi", 40, 0.5);
const context = {
  isGM: false,
  actor: { document: { type: "character", system: {}, itemTypes: {} } },
  profile: { actorType: "character", reach: 10, conditions: { slugs: [], values: {} } },
  token: { id: "magus", center: { x: 0, y: 0 } },
  targets: [], battlefield: { targets: [], enemies: [pugwampi, doll], allies: [] },
};
const spellstrike = {
  id: "item-spellstrike", name: "Spellstrike", slug: "spellstrike", source: "custom-curated", role: "damage", actionCost: 2,
  activityProfile: { includes: ["spell", "strike"], includesStrike: true, focusedStrike: true, spellstrike: true },
  targetingProfile: null,
  item: { system: { description: { value: "<p>You cast a spell that takes 1 or 2 actions to cast and requires either a spell attack roll or a saving throw. You imbue its effects into an attack instead of executing the spell normally. Make a melee Strike with a weapon or unarmed attack.</p>" } } },
};
assert.equal(bestTargetForAction(context, spellstrike, "damage")?.id, "doll", "Spellstrike targets the foe its Strike reaches, not one 40 ft away");
const farOnly = { ...context, battlefield: { ...context.battlefield, enemies: [pugwampi] } };
assert.equal(bestTargetForAction(farOnly, spellstrike, "damage"), null, "with no foe in reach Spellstrike has no target here (the approach pool Strides first)");

// A move-and-Strike activity still reaches past its Strike: its Stride comes first.
const sudden = { ...spellstrike, id: "sudden", name: "Sudden Charge", slug: "sudden-charge", activityProfile: { includes: ["stride", "stride", "strike"], includesStrike: true, strideCount: 2 } };
assert.ok(bestTargetForAction(farOnly, sudden, "damage"), "a Stride-and-Strike may still aim at a foe beyond reach");

// Psi Burst: "Target one creature within 30 feet" (AoN). Unleash Psyche's burst at a foe 35 ft away is illegal.
const psiBurst = {
  id: "item-psi", name: "Psi Burst", slug: "psi-burst", source: "custom-curated", role: "damage", actionCost: 1,
  activityProfile: { includes: ["damage"], requiresSelfState: "unleashPsycheActive" },
  targetingProfile: { enemy: true },
  item: { system: { description: { value: "<p>With a passing thought, you direct violent psychic energies at a nearby creature. Target one creature within 30 feet. It takes damage.</p>" } } },
};
const emeritus = enemy("emeritus", 35, 1);
const psychic = { ...context, profile: { ...context.profile, reach: 5 }, battlefield: { ...context.battlefield, enemies: [emeritus] } };
assert.equal(bestTargetForAction(psychic, psiBurst, "damage"), null, "Psi Burst can't target a creature 35 ft away");
const near = enemy("near", 30, 1);
assert.equal(bestTargetForAction({ ...psychic, battlefield: { ...psychic.battlefield, enemies: [emeritus, near] } }, psiBurst, "damage")?.id, "near", "Psi Burst takes the foe within 30 ft");

// Tamper: "a weapon held by an enemy in your reach or a suit of armor worn by an enemy in your reach" (AoN).
const tamper = {
  id: "item-tamper", name: "Tamper", slug: "tamper", source: "custom-curated", role: "setup", actionCost: 1,
  activityProfile: { includes: ["setup"], appliesCondition: "off-guard" },
  targetingProfile: { enemy: true },
  item: { system: { description: { value: "<p>You tamper with a foe's weapon or armor, using a free hand. Choose either a weapon held by an enemy in your reach or a suit of armor worn by an enemy in your reach.</p>" } } },
};
const inventor = { ...context, profile: { ...context.profile, reach: 5 }, battlefield: { ...context.battlefield, enemies: [enemy("pug", 25, 1)] } };
assert.equal(bestTargetForAction(inventor, tamper, "setup"), null, "Tamper can't reach a foe 25 ft away");

console.log("activity-target-reach.test.js passed");
