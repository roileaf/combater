import assert from "node:assert/strict";
import { canBlast, channelBlasts, channelStances, defaultDamageType, isKineticAura, mapSteps, planHasFollowUp, shouldAskChannel } from "../../kineticist/channel-options.js";
import { includedActions } from "../../state/included-actions.js";

// Channel Elements (AoN, Kineticist): "as a part of this action, you can use a 1-action Elemental Blast
// or a 1-action stance impulse."
const aura = { type: "effect", slug: "effect-kinetic-aura" };
const impulse = (id, { traits = ["impulse", "stance"], actions = 1, type = "action", selfEffect = null } = {}) => ({
  id, name: id, slug: id, type: "feat",
  system: { traits: { value: traits }, actionType: { value: type }, actions: { value: actions }, selfEffect: selfEffect ? { uuid: selfEffect } : null },
});

assert.equal(isKineticAura(aura), true);
assert.equal(isKineticAura({ type: "effect", slug: "effect-rage" }), false);
assert.equal(isKineticAura({ type: "feat", slug: "effect-kinetic-aura" }), false, "only the effect is the aura");

// --- What is offered -----------------------------------------------------------------------------

const actor = {
  itemTypes: {
    feat: [
      impulse("winter-sleet", { selfEffect: "sleet-effect" }),
      impulse("aerial-boomerang", { traits: ["impulse"], actions: 2 }),
      impulse("two-action-stance", { actions: 2 }),
      impulse("dragon-stance", { traits: ["stance"] }),
    ],
    action: [{ slug: "elemental-blast" }],
    effect: [aura],
  },
  flags: { pf2e: { kineticist: { gate: { one: "water" } } } },
};
assert.deepEqual(channelStances(actor).map((item) => item.id), ["winter-sleet"], "only 1-action stance impulses");
const inStance = { ...actor, itemTypes: { ...actor.itemTypes, effect: [aura, { sourceId: "sleet-effect" }] } };
assert.deepEqual(channelStances(inStance), [], "not the stance they are already in");
assert.deepEqual(channelStances({}), [], "an actor without items offers nothing");
assert.equal(canBlast({ itemTypes: {} }), false, "no blast without the kineticist's action");

const [water] = channelBlasts({
  configs: [{
    element: "water", label: "Water", img: "water.webp", range: { label: "Range 30 ft." },
    damageTypes: [{ value: "bludgeoning", label: "Bludgeoning", selected: false }, { value: "cold", label: "Cold", selected: true }],
    maps: { melee: { map0: "+12", map1: "+7 (MAP -5)", map2: "+2 (MAP -10)" }, ranged: { map0: "+11", map1: "+6 (MAP -5)", map2: "+1 (MAP -10)" } },
  }],
});
assert.deepEqual(water.bonuses, { melee: ["+12", "+7", "+2"], ranged: ["+11", "+6", "+1"] });
assert.deepEqual(mapSteps(water.bonuses.melee), [0, -5, -10]);
assert.deepEqual(mapSteps(["", "", ""]), [0, 0, 0], "no numbers, no penalty shown");
assert.equal(defaultDamageType(water), "cold", "the type picked on the sheet comes first");
assert.equal(defaultDamageType({ damageTypes: [{ value: "fire" }] }), "fire");
assert.deepEqual(channelBlasts(null), []);

// --- When it asks --------------------------------------------------------------------------------

const ask = { enabled: true, item: aura, userId: "me", currentUserId: "me", combatant: { id: "c" }, draft: { steps: [] } };
assert.equal(shouldAskChannel(ask), true);
assert.equal(shouldAskChannel({ ...ask, enabled: false }), false, "turned off");
assert.equal(shouldAskChannel({ ...ask, currentUserId: "gm" }), false, "only whoever put the aura up");
assert.equal(shouldAskChannel({ ...ask, combatant: null }), false, "not outside an encounter");
assert.equal(shouldAskChannel({ ...ask, item: { type: "effect", slug: "effect-rage" } }), false);

const folded = { foldedInto: "channel-elements" };
assert.equal(shouldAskChannel({ ...ask, draft: { steps: [{}, folded] } }), false, "the plan already has the follow-up");
assert.equal(planHasFollowUp({ steps: [{ ...folded, execution: { status: "done" } }] }), false, "a follow-up already used is an earlier Channel's");
assert.equal(planHasFollowUp({ steps: [{ ...folded, stale: true }] }), false);
assert.equal(planHasFollowUp(null), false);

// The blast costs nothing because Channel Elements' own text includes it.
assert.equal(includedActions("<p>Your kinetic aura activates, and as a part of this action, you can use a 1-action Elemental Blast or a 1-action stance impulse.</p>")["elemental-blast"], 1);
