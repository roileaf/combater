import assert from "node:assert/strict";
import { readSpellActions } from "../../readers/spell-reader.js";
import { spellOverrideVariants } from "../spell/variants.js";
import { damageAverage } from "../scoring/facts.js";

// Blazing Bolt (AoN Spells 1450): 1 action, one ray for 2d6; 2 or 3 actions, a ray at each of up to
// two or three different targets for 4d6 each. PF2e keeps that damage only in the action-cost
// overlays (system.damage is empty), so the reader priced every version as unknown damage.
// run10 L17-horde Sorcerer r2/r3: a 1-action Blazing Bolt filler beat Chain Lightning | Shield.
const blazingBolt = {
  id: "bb", type: "spell", slug: "blazing-bolt", name: "Blazing Bolt",
  system: {
    slug: "blazing-bolt", location: { value: "arcane" }, level: { value: 2 }, time: { value: "1 to 3" },
    traits: { value: ["attack", "concentrate", "fire", "manipulate"] }, range: { value: "60 feet" },
    target: { value: "1 or more creatures" }, defense: { passive: { statistic: "ac" }, save: null }, damage: {},
    description: { value: "<p>You fire a ray of heat and flame. Make a spell attack roll against a single creature. On a hit, the target takes 2d6 fire damage.</p><p>For each additional action you use when Casting the Spell, you can fire an additional ray at a different target, to a maximum of three rays targeting three different targets for 3 actions. If you spend 2 or more actions Casting the Spell, the damage increases to 4d6 fire damage on a hit.</p>" },
    overlays: {
      multi: { _id: "multi", overlayType: "override", sort: 2, system: {
        damage: { d: { formula: "4d6", type: "fire", kinds: ["damage"] } }, heightening: { damage: { d: "2d6" }, interval: 1, type: "interval" },
        target: { value: "2 or more creatures" }, time: { value: "2 or 3" }, defense: null } },
      one: { _id: "one", overlayType: "override", sort: 1, system: {
        damage: { d: { formula: "2d6", type: "fire", kinds: ["damage"] } }, heightening: { damage: { d: "1d6" }, interval: 1, type: "interval" },
        target: { value: "1 creature" }, time: { value: "1" }, defense: null } },
    },
  },
};
const forceBarrage = {
  id: "fb", type: "spell", slug: "force-barrage", name: "Force Barrage",
  system: {
    slug: "force-barrage", location: { value: "arcane" }, level: { value: 1 }, time: { value: "1 to 3" },
    traits: { value: ["concentrate", "force", "manipulate"] }, range: { value: "120 feet" }, target: { value: "1 creature" },
    damage: { 0: { formula: "1d4+1", type: "force", kinds: ["damage"] } },
    description: { value: "<p>You fire a shard of solidified magic toward a creature that you can see. It automatically hits and deals 1d4+1 force damage. For each additional action you use when Casting the Spell, increase the number of shards you shoot by one, to a maximum of three shards for 3 actions.</p>" },
    overlays: {},
  },
};
const entry = { id: "arcane", system: { prepared: { value: "spontaneous" }, slots: { slot1: { value: 1, max: 1 }, slot2: { value: 1, max: 1 } } } };
const actor = { id: "sorc", type: "character", system: {}, itemTypes: { spell: [blazingBolt, forceBarrage], spellcastingEntry: [entry] }, spellcasting: [entry] };
const context = { actor: { document: actor }, profile: { reach: 5 }, battlefield: { enemies: [], targets: [], allies: [] } };
const actions = readSpellActions(context);

const bolts = actions.filter((action) => action.slug === "blazing-bolt").toSorted((left, right) => left.actionCost - right.actionCost);
assert.deepEqual(bolts.map((action) => action.actionCost), [1, 2, 3], "Blazing Bolt is offered at 1, 2 and 3 actions");
assert.deepEqual(bolts.map((action) => action.damageProfile?.average), [7, 14, 14], "each action cost reads its own ray damage");
assert.deepEqual(bolts.map((action) => damageAverage(action)), [7, 14, 14], "the per-target damage is not multiplied by the actions");
assert.deepEqual(bolts.map((action) => action.targetingProfile?.maxTargets ?? 1), [1, 2, 3], "one ray per action, each at a different target");
assert.ok(bolts.every((action) => action.activityProfile?.damageScalesWithActions === false), "the variant damage is already per cast");

const barrages = actions.filter((action) => action.slug === "force-barrage").toSorted((left, right) => left.actionCost - right.actionCost);
assert.deepEqual(barrages.map((action) => damageAverage(action)), [3.5, 7, 10.5], "Force Barrage still grows with its shards");
assert.ok(barrages.every((action) => !(action.targetingProfile?.maxTargets > 1)), "Force Barrage's shards are not separate targets");

// Casting: the 3-action Blazing Bolt uses the "2 or 3" overlay.
assert.deepEqual(spellOverrideVariants(blazingBolt, 3).map((variant) => variant.id), ["multi"]);
assert.deepEqual(spellOverrideVariants(blazingBolt, 2).map((variant) => variant.id), ["multi"]);
assert.deepEqual(spellOverrideVariants(blazingBolt, 1).map((variant) => variant.id), ["one"]);

console.log("Spell variant damage tests passed.");
