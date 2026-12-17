import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";
import { selfStateSatisfied, withSelfStateOpenersFirst } from "../planner/rules.js";

const feat = (name, slug, description, traits = []) => ({
  name, slug,
  system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: traits }, description: { value: description } },
});
const classify = (action) => classifySystemAction(action, { actionCost: 1 });

// The actor's own Requirements line is read: free hand, own condition, active mutagen.
{
  const parry = classify(feat("Dueling Parry", "dueling-parry", "<p><strong>Requirements</strong> You are wielding only a single one-handed melee weapon and have your other hand or hands free.</p><hr /><p>You gain a +2 circumstance bonus to AC.</p>", ["fighter"]));
  assert.equal(parry.activityProfile.requiresFreeHand, true, "Dueling Parry needs the other hand free");

  const breakFree = classify(feat("Break Free", "break-free", "<p><strong>Requirements</strong> You are grabbed, immobilized, or restrained.</p><hr /><p>You break free.</p>", ["exemplar"]));
  assert.deepEqual(breakFree.activityProfile.requiresSelfConditionAny, ["grabbed", "restrained", "immobilized"]);

  const revive = classify(feat("Revivifying Mutagen", "revivifying-mutagen", "<p><strong>Requirements</strong> You are under the effect of a mutagen.</p><hr /><p>You metabolize the mutagen, ending its duration and regaining HP.</p>", ["alchemist", "manipulate"]));
  assert.equal(revive.activityProfile.requiresSelfState, "mutagenActive", "the whole Requirements line is read, past 'effect'");
  assert.equal(revive.activityProfile.endsSelfState, "mutagenActive");
}

// A check against an enemy's DC targets an enemy, not the actor.
{
  const leading = classify(feat("Leading Dance", "leading-dance", "<p>You sweep your foe into your dance. Attempt a Performance check against an adjacent enemy's Will DC.</p>", ["move", "swashbuckler"]));
  assert.equal(leading.targetingProfile.enemy, true);
  assert.notEqual(leading.targetingProfile.self, true);
  const assess = classify(feat("Battle Assessment", "battle-assessment", "<p>The GM rolls a secret Perception check for you against the Deception or Stealth DC of an enemy of your choice.</p>", ["rogue", "secret"]));
  assert.equal(assess.targetingProfile.enemy, true);
}

// In-turn state: Psi Burst after Unleash Psyche; one mutagen-ending step per mutagen.
{
  const context = (state = {}) => ({ profile: { combatState: state }, actor: { profile: { combatState: state } } });
  const psiBurst = { name: "Psi Burst", slug: "psi-burst", activityProfile: { requiresSelfState: "unleashPsycheActive" } };
  const unleash = { name: "Unleash Psyche", slug: "unleash-psyche" };
  assert.equal(selfStateSatisfied(context(), psiBurst, []), false, "no Psi Burst with the psyche calm");
  assert.equal(selfStateSatisfied(context(), psiBurst, [unleash]), true, "Psi Burst after Unleash Psyche this turn");
  assert.equal(selfStateSatisfied(context({ unleashPsycheActive: true }), psiBurst, []), true);
  assert.equal(withSelfStateOpenersFirst(context(), [psiBurst, unleash])[0], unleash, "Unleash Psyche leads while it's needed");

  const revive = { name: "Revivifying Mutagen", activityProfile: { requiresSelfState: "mutagenActive", endsSelfState: "mutagenActive" } };
  const regurgitate = { name: "Regurgitate Mutagen", activityProfile: { requiresSelfState: "mutagenActive", endsSelfState: "mutagenActive" } };
  assert.equal(selfStateSatisfied(context({ mutagenActive: true }), regurgitate, [revive]), false, "the first ends the mutagen the second needs");
  assert.equal(selfStateSatisfied(context(), revive, []), false, "no mutagen, no Revivifying Mutagen");
}

console.log("Self requirement tests passed.");

// "You're wielding ..." requirements: the weapon in hand must fit (Touch and Go, Reloading Strike).
{
  const { heldWeaponMeets } = await import("../scoring/gates.js");
  const touch = classify(feat("Touch and Go", "touch-and-go", "<p><strong>Requirements</strong> You're wielding a combination weapon.</p><hr /><p>You Step and switch modes.</p>", ["gunslinger"]));
  assert.deepEqual(touch.activityProfile.requiresHeldWeapon, { trait: "combination" });
  const reloading = classify(feat("Reloading Strike", "reloading-strike", "<p><strong>Requirements</strong> You're wielding a firearm or crossbow in one hand, and your other hand either wields a one-handed melee weapon or is empty.</p><hr /><p>Strike and reload.</p>", ["gunslinger"]));
  assert.deepEqual(reloading.activityProfile.requiresHeldWeapon, { hands: 1, groups: ["firearm", "crossbow"] });
  const weapon = (group, handsHeld, range, traits = []) => ({ type: "weapon", system: { group, range, equipped: { carryType: "held", handsHeld }, traits: { value: traits } } });
  const contextWith = (...items) => ({ actor: { document: { items: { contents: items } } }, token: null });
  const arquebus = weapon("firearm", 2, 150);
  const pistol = weapon("firearm", 1, 30);
  const rapierPistol = weapon("firearm", 1, 30, ["combination"]);
  assert.equal(heldWeaponMeets(contextWith(arquebus), touch.activityProfile.requiresHeldWeapon), false, "an arquebus is no combination weapon");
  assert.equal(heldWeaponMeets(contextWith(rapierPistol), touch.activityProfile.requiresHeldWeapon), true);
  assert.equal(heldWeaponMeets(contextWith(arquebus), reloading.activityProfile.requiresHeldWeapon), false, "a two-handed arquebus isn't held in one hand");
  assert.equal(heldWeaponMeets(contextWith(pistol), reloading.activityProfile.requiresHeldWeapon), true);
}

// "You're wielding a loaded firearm" (Black Powder Boost): an empty gun doesn't meet it.
{
  const { heldWeaponMeets } = await import("../scoring/gates.js");
  const boost = classify(feat("Black Powder Boost", "black-powder-boost", "<p><strong>Requirements</strong> You're wielding a loaded firearm.</p><hr /><p>You Leap and discharge your firearm.</p>", ["gunslinger"]));
  assert.deepEqual(boost.activityProfile.requiresHeldWeapon, { loaded: true, groups: ["firearm"] });
  const gun = { id: "g", type: "weapon", system: { group: "firearm", range: 60, equipped: { carryType: "held", handsHeld: 2 }, traits: { value: [] } } };
  const actorWith = (loaded) => ({ items: { contents: [gun] }, system: { actions: [{ item: gun, ammunition: { requiresReload: true, loaded: loaded ? [{ quantity: 1 }] : [] } }] } });
  assert.equal(heldWeaponMeets({ actor: { document: actorWith(false) } }, boost.activityProfile.requiresHeldWeapon), false, "empty gun");
  assert.equal(heldWeaponMeets({ actor: { document: actorWith(true) } }, boost.activityProfile.requiresHeldWeapon), true, "loaded gun");
}
