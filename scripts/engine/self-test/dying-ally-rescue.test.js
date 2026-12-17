import assert from "node:assert/strict";
import { REJECTED_SCORE, ownHealBeforeConsumable, scoredNextToDyingPatient } from "../candidates.js";
import { dyingAllyNeglect, dyingAllyRescueCredit, withStrideToDyingPatient } from "../planner.js";
import { approachBaseScore } from "../planner/rescoring.js";
import { scoreCandidate } from "../scoring.js";
import { tacticPersonalityPlanAdjustment } from "../../rules/tactic-personality.js";

// Pilot runs 10-11 (L9-casters Ranger_9-r2/r3, L1-mixed Necromancer_1-r2, L17-mixed Necromancer_17-r2):
// an ally lies dying 10-15 ft away, the actor carries a Healing Potion or Elixir of Life, and the
// expert Strides over and feeds it to them; Combater shot the foe or drank the potion itself.

// 1. An unhurt potion carrier: from here the potion has no patient in reach (-999), so its
//    Stride-then-feed copy was offered at -999 and never priced. Scored next to the dying ally, it
//    brings them back up.
const psychic = { id: "psychic", name: "Psychic", type: "ally", distance: 10, hp: { value: 0, max: 98 }, hpPercent: 0, conditions: { slugs: ["dying", "unconscious"], values: { dying: 1 } } };
const profile = { actorType: "character", level: 9, speed: 25, reach: 5, hpPercent: 1, hp: { value: 140, max: 140 }, conditions: { slugs: [], values: {} }, skills: {}, effects: [] };
const context = { isGM: false, actor: { id: "ranger", name: "Ranger", profile }, profile, targets: [], battlefield: { targets: [], enemies: [], allies: [psychic] }, allies: [psychic] };
const potion = {
  id: "item-potion", name: "Interact -> Healing Potion (Moderate)", slug: "healing-potion-moderate", actionCost: 2, interactDrawCost: 1,
  source: "system-inferred", confidence: "high", executable: "open-item", available: true, role: "healing", category: "potion",
  activityProfile: { includes: ["healing", "interact"], includesStrike: false, consumable: true, interactDraw: true },
  targetingProfile: { ally: true, self: true, reach: true, maxRange: 5 },
  damageProfile: { formula: "3d8+10", type: "healing" },
  traits: ["consumable", "healing", "magical", "potion", "vitality"],
  item: { id: "potion", type: "consumable", system: { description: { value: "<p>When you drink a <em>healing potion</em>, you regain @Damage[(3d8+10)[healing]] Hit Points.</p>" } } },
};
assert.ok(scoreCandidate(context, potion, [], [potion]).score <= REJECTED_SCORE, "from 10 ft nobody is in the potion's reach");
const priced = scoredNextToDyingPatient(context, potion, psychic, [], [potion]);
assert.ok(priced && priced.score > 100, `next to the dying ally the potion brings them back up (${priced?.score})`);
assert.equal(scoredNextToDyingPatient(context, potion, { ...psychic, conditions: { slugs: [] } }, [], [potion]), null, "only for a dying patient");
// A Medicine check (Battle Medicine) can fail and needs a healer's toolkit: not priced as a sure
// rescue at the patient (run9 Barbarian_13-r1 swapped a Greater potion for Strike + Battle Medicine).
for (const slug of ["battle-medicine", "treat-wounds", "administer-first-aid", "stabilize"]) {
  assert.equal(scoredNextToDyingPatient(context, { ...potion, id: slug, slug, name: slug, activityProfile: { includes: ["healing"] }, item: undefined }, psychic, [], []), null, `${slug} is not priced at the patient`);
}

// 2. The plan rescorer prices an approach step from the score it carries when the turn-start board
//    blocks it, so the heal isn't counted twice (the difference from -999).
assert.equal(priced.pricedAtPatient, true, "marked as priced where it lands");
assert.equal(priced.patientPrice, priced.score);
assert.equal(approachBaseScore({ needsApproach: true, pricedAtPatient: true, patientPrice: 388, score: 300 }, -999), 388, "a demoted price stays demoted after the move");
assert.equal(approachBaseScore({ needsApproach: true, pricedAtPatient: true, score: 388 }, -999), 388);
assert.equal(approachBaseScore({ needsApproach: true, pricedAtPatient: true, score: 388 }, -5), 388, "a self-scored turn-start price doesn't count either");
assert.equal(approachBaseScore({ needsApproach: true, score: -999 }, -999), -999);
assert.equal(approachBaseScore({ needsApproach: true, score: 120 }, 90), 90);
assert.equal(approachBaseScore({ score: 120 }, -999), -999);

// 3. Drinking the potion yourself is not helping the dying ally (L17-mixed Necromancer_17-r2).
const toPatient = { id: "psychic", name: "Psychic", type: "ally" };
const toSelf = { id: "ranger", name: "Ranger", type: "self" };
const feed = { ...potion, suggestedTarget: toPatient, preferredTarget: toPatient, needsApproach: true };
const drink = { ...potion, suggestedTarget: toSelf };
const strike = { id: "strike", slug: "shortbow", name: "Shortbow", role: "damage", actionCost: 1 };
const stride = { id: "stride-toward-psychic", slug: "stride", name: "Stride", role: "mobility", actionCost: 1, suggestedTarget: toPatient };
assert.ok(dyingAllyNeglect(context, [drink, strike], [drink, feed, strike]) < 0, "a self-drunk potion leaves the dying ally neglected");
assert.equal(dyingAllyNeglect(context, [stride, feed], [drink, feed, strike]), 0, "feeding them clears it");

// 4. Bringing a dying ally back up is worth more than one round of damage: a plan that does it is
//    credited on top of escaping the neglect penalty. Stabilize (left at 0 HP) and self-heals are not.
//    Only while they are in danger (dying 2+, wounded, or a foe over them): an unthreatened dying-1
//    ally can wait a round for a turn that kills (run7 L17-horde Summoner_17-r3, Massacre).
{
  const atRisk = { ...psychic, conditions: { slugs: ["dying", "unconscious"], values: { dying: 2 } } };
  const endangered = { ...context, battlefield: { ...context.battlefield, allies: [atRisk] }, allies: [atRisk] };
  assert.ok(dyingAllyRescueCredit(endangered, [stride, feed]) > 0, "feeding the dying-2 ally is credited");
  assert.equal(dyingAllyRescueCredit(context, [stride, feed]), 0, "an unthreatened dying-1 ally: no extra credit");
  const blaster = { effectiveRole: "spell-damage", role: "spell-damage" };
  const npc = { isGM: true, profile: { ...profile, actorType: "npc" } };
  assert.equal(tacticPersonalityPlanAdjustment({ ...endangered, ...npc }, [stride, feed], blaster, null).scoreDelta, 0, "reviving a dying-2 ally is not off-role");
  assert.ok(tacticPersonalityPlanAdjustment({ ...context, ...npc }, [stride, feed], blaster, null).scoreDelta < 0, "an unthreatened dying-1 ally: the heal stays off-role");
  // The neglect penalty isn't charged on top of a rescue that is priced where it lands.
  const pricedFeed = { ...feed, pricedAtPatient: true, score: 380 };
  assert.equal(dyingAllyNeglect(context, [strike], [pricedFeed, strike]), 0, "unthreatened dying 1, priced rescue on offer: no neglect penalty");
  assert.ok(dyingAllyNeglect(endangered, [strike], [pricedFeed, strike]) < 0, "dying 2: neglect still charged");
}
const atRiskPsychic = { ...psychic, conditions: { slugs: ["dying", "unconscious"], values: { dying: 2 } } };
const endangeredContext = { ...context, battlefield: { ...context.battlefield, allies: [atRiskPsychic] }, allies: [atRiskPsychic] };
assert.ok(dyingAllyRescueCredit(endangeredContext, [stride, feed]) > 0, "feeding the dying ally is credited");
assert.equal(dyingAllyRescueCredit(context, [drink, strike]), 0, "drinking it yourself is not");
const stabilize = { id: "stabilize", slug: "stabilize", name: "Stabilize", role: "healing", actionCost: 2, suggestedTarget: toPatient };
assert.equal(dyingAllyRescueCredit(context, [stride, stabilize]), 0, "Stabilize leaves them at 0 HP");
const battleMedicine = { id: "battle-medicine", slug: "battle-medicine", name: "Battle Medicine", role: "healing", actionCost: 1, suggestedTarget: toPatient };
assert.equal(dyingAllyRescueCredit(context, [stride, battleMedicine]), 0, "a Medicine check can fail: not a sure rescue (run10 L17-casters Kineticist_17-r2)");
const healthy = { ...context, battlefield: { ...context.battlefield, allies: [{ ...psychic, conditions: { slugs: [] }, hpPercent: 0.5 }] }, allies: [{ ...psychic, conditions: { slugs: [] }, hpPercent: 0.5 }] };
assert.equal(dyingAllyRescueCredit(healthy, [stride, feed]), 0, "no dying ally, no credit");

// 5. Feeding a dying ally a potion is never "off-role": a ranged striker or blaster (run10 L17-casters
//    Kineticist_17-r2) was charged the healing penalty for it and lost the bonus for shooting.
{
  const blaster = { effectiveRole: "spell-damage", role: "spell-damage" };
  const tacticContext = { ...endangeredContext, isGM: true, profile: { ...profile, actorType: "npc" } };
  const rescue = tacticPersonalityPlanAdjustment(tacticContext, [stride, feed], blaster, null);
  const lightHeal = tacticPersonalityPlanAdjustment({ ...tacticContext, allies: [], battlefield: { ...tacticContext.battlefield, allies: [] } }, [stride, feed], blaster, null);
  assert.ok(lightHeal.scoreDelta < 0, `healing nobody dying stays off-role for a blaster (${lightHeal.scoreDelta})`);
  assert.equal(rescue.scoreDelta, 0, "reviving a dying ally is not off-role");
}

// 6. The field is narrowed to the top dozen before the search; a Stride scored -10 (nothing but the
//    patient to walk toward) fell out, and every Stride-then-feed plan with it (run9 L17-horde
//    Exemplar_17-r3). It is kept while a heal waits on reaching a dying ally.
{
  const plainStride = { id: "stride", slug: "stride", name: "Stride", role: "mobility", actionCost: 1, score: -10, activityProfile: { includes: ["stride"], strideCount: 1 } };
  const strikes = [{ ...strike, score: 200 }];
  const kept = withStrideToDyingPatient(context, strikes, [...strikes, plainStride], [{ ...feed, score: 382 }]);
  assert.ok(kept.some((entry) => entry.slug === "stride"), "the plain Stride is kept for the dying patient");
  assert.equal(withStrideToDyingPatient(healthy, strikes, [...strikes, plainStride], [{ ...feed, score: 382 }]).length, 1, "no dying ally: untouched");
}

// 7. More HP back is a bigger buffer before the next hit drops a revived ally again. Every heal on a
//    dying ally hits the heal-value cap, so a Greater Healing Potion (6d8+20) tied a Moderate Elixir
//    of Life (5d6+12), and a 1-action Heal (1d8) nearly tied an Elixir (run11 L5-horde Animist_5-r3).
{
  const withFormula = (formula, slug) => ({ ...potion, slug, damageProfile: { formula, type: "healing" },
    item: { ...potion.item, system: { description: { value: `<p>You regain @Damage[(${formula})[healing]] Hit Points.</p>` } } } });
  const greater = scoredNextToDyingPatient(context, withFormula("6d8+20", "healing-potion-greater"), psychic, [], []);
  const elixir = scoredNextToDyingPatient(context, withFormula("5d6+12", "elixir-of-life-moderate"), psychic, [], []);
  assert.ok(greater.score > elixir.score, `the bigger heal brings them back with more buffer (${greater.score} vs ${elixir.score})`);
}

// 8. A caster who can reach the dying ally with its own Heal casts it and keeps the elixir (run5
//    L11-horde Cleric_Warpriest_11-r3); a Medicine check is no sure substitute, so it doesn't count.
{
  const toFighter = { id: "fighter", name: "Fighter", type: "ally" };
  const elixir = { id: "elixir", slug: "elixir-of-life-moderate", role: "healing", score: 432, needsApproach: true, pricedAtPatient: true, activityProfile: { consumable: true }, suggestedTarget: toFighter };
  const heal = { id: "heal", slug: "heal", role: "healing", score: 357, needsApproach: true, pricedAtPatient: true, activityProfile: {}, suggestedTarget: toFighter };
  const medicine = { id: "bm", slug: "battle-medicine", role: "healing", score: 400, needsApproach: true, pricedAtPatient: true, activityProfile: {}, suggestedTarget: toFighter };
  const kept = ownHealBeforeConsumable([elixir, heal]);
  assert.ok(kept[0].score < heal.score, `the elixir waits behind the Heal spell (${kept[0].score})`);
  assert.equal(ownHealBeforeConsumable([elixir, medicine])[0].score, 432, "Battle Medicine doesn't push the elixir back");
  assert.equal(ownHealBeforeConsumable([elixir, { ...heal, suggestedTarget: { id: "other", type: "ally" } }])[0].score, 432, "another patient's heal doesn't");
}

console.log("Dying ally rescue tests passed.");
