import assert from "node:assert/strict";
import { kineticGateSatisfied, withChannelElementsFirst } from "../planner/rules.js";
import { readElementalBlastActions } from "../../readers/elemental-blast-reader.js";
import { classTacticAdjustment } from "../../rules/class-tactics.js";

// PF2e refuses an impulse ("No kinetic gate") unless the kinetic aura is active: the planner must
// put Channel Elements first in the turn, or skip the impulse.
const pc = (auraActive) => ({
  actor: { document: { type: "character", system: {} }, profile: { combatState: { kineticistAuraActive: auraActive } } },
  profile: { combatState: { kineticistAuraActive: auraActive } },
});
const blast = { id: "elemental-blast-fire-fire-ranged-1a", slug: "strike", tacticSlug: "elemental-blast", source: "strike", name: "Elemental Blast (Fire) (ranged)", traits: ["attack", "impulse", "kineticist", "fire"] };
const boomerang = { id: "aerial-boomerang", slug: "aerial-boomerang", name: "Aerial Boomerang", item: { system: { traits: { value: ["air", "impulse", "kineticist", "overflow"] } } } };
const channel = { id: "channel-elements", slug: "channel-elements", name: "Channel Elements", traits: ["kineticist"] };
const strike = { id: "fist", slug: "strike", source: "strike", name: "Fist", traits: ["agile"] };

assert.equal(kineticGateSatisfied(pc(false), blast, []), false, "no blast with the gate closed");
assert.equal(kineticGateSatisfied(pc(false), boomerang, []), false, "no impulse with the gate closed");
assert.equal(kineticGateSatisfied(pc(false), blast, [channel]), true, "Channel Elements earlier in the turn opens the gate");
assert.equal(kineticGateSatisfied(pc(true), blast, []), true, "an active aura allows the blast");
assert.equal(kineticGateSatisfied(pc(false), channel, []), true, "Channel Elements itself is never gated");
assert.equal(kineticGateSatisfied(pc(false), strike, []), true, "a plain Strike is not an impulse");
assert.equal(kineticGateSatisfied({ actor: { document: { type: "npc", system: {} } }, profile: { combatState: { kineticistAuraActive: false } } }, blast, []), true, "NPC impulses aren't gated");

// The search adds candidates in list order: with the gate closed, Channel Elements must lead the list
// or a higher-scoring blast is only ever tried before it (and refused), so Channel -> Blast never forms.
assert.deepEqual(withChannelElementsFirst(pc(false), [blast, strike, channel]).map((candidate) => candidate.id), ["channel-elements", blast.id, "fist"], "Channel Elements leads while the aura is down");
assert.deepEqual(withChannelElementsFirst(pc(true), [blast, strike, channel]).map((candidate) => candidate.id), [blast.id, "fist", "channel-elements"], "order is untouched once the aura is up");

// Before the aura is up PF2e's ElementalBlast reports a lone Fire blast whatever the gates: an
// Air/Earth kineticist must plan Air and Earth blasts, never Fire (PF2e errors on it).
{
  const savedGame = globalThis.game;
  globalThis.game = { ...(savedGame ?? {}), pf2e: { ...(savedGame?.pf2e ?? {}), ElementalBlast: class { constructor() { this.configs = [{ element: "fire", dieFaces: 6, damageTypes: [{ value: "fire" }], range: { max: 60 } }]; } } } };
  try {
    const actor = {
      flags: { pf2e: { kineticist: { gate: { one: "air", two: "earth", three: null } } } },
      itemTypes: { action: [{ slug: "elemental-blast", name: "Elemental Blast", system: { slug: "elemental-blast", actionType: { value: "action" }, actions: { value: 1 } } }] },
    };
    const elements = [...new Set(readElementalBlastActions(actor, null).map((action) => action.elementalBlastConfig.element))];
    assert.deepEqual(elements, ["air", "earth"], `cold-start blasts follow the gates, got ${elements.join(", ")}`);
    const air = readElementalBlastActions(actor, null).find((action) => action.elementalBlastConfig.element === "air");
    assert.equal(air.elementalBlastConfig.range, 60, "Air's base blast reaches 60 feet");
  } finally {
    globalThis.game = savedGame;
  }
}

// AoN Elemental Blast: "If you make a 2-action Elemental Blast, you gain a status bonus to the damage
// roll equal to your Constitution modifier." The 2-action estimate adds the actor's Con, not the dice count.
{
  const actor = {
    level: 5,
    system: { abilities: { con: { mod: 4 } } },
    flags: { pf2e: { kineticist: { gate: { one: "fire" } } } },
    itemTypes: { action: [{ slug: "elemental-blast", name: "Elemental Blast", system: { slug: "elemental-blast", actionType: { value: "action" }, actions: { value: 1 } } }] },
  };
  const blasts = readElementalBlastActions(actor, null).filter((action) => action.id.includes("ranged"));
  const one = blasts.find((action) => action.actionCost === 1);
  const two = blasts.find((action) => action.actionCost === 2);
  assert.equal(two.averageDamage - one.averageDamage, 4, `2-action blast adds Con (+4), got ${two.averageDamage - one.averageDamage}`);
}

// Channel Elements folds a blast, freeing an action: a Stride to Flank for the plain Unarmed Attack
// must not take it (run7 L1-casters / L5-mixed Kineticist_Fire r1 walked a hurt kineticist into
// melee to blast from there). A flank built on the melee Elemental Blast keeps its value.
{
  const kineticist = { classSlug: "kineticist", combatState: { kineticistAuraActive: true } };
  const flank = (item) => ({ id: "flank-strike-x", slug: "flank-strike-x", name: "Stride to Flank", role: "mobility", actionCost: 1, item, activityProfile: { setsUpFlank: true, strideCount: 1 } });
  const signals = { role: "mobility" };
  const fist = classTacticAdjustment(kineticist, flank(null), signals).scoreDelta;
  const meleeBlast = classTacticAdjustment(kineticist, flank({ system: { traits: { value: ["attack", "impulse", "kineticist"] } } }), signals).scoreDelta;
  assert.ok(fist < meleeBlast, `a flank for the fist is worth less to a kineticist (${fist} vs ${meleeBlast})`);
}

console.log("Kinetic gate regressions passed");
