// The planner's tunable judgment weights: hand-set bonuses and penalties that price a plan or a
// step, gathered in one place so a tuner (scripts/dev/outcome/tune-weights.mjs) can search them.
// Rules math (dice, DCs, ranges, MAP steps, HP thresholds) stays where it lives: only judgment
// calls belong here. Read them at use time through the live `W` binding, never copy one into a
// module-level constant, or an override can't reach it.

export const DEFAULT_WEIGHTS = Object.freeze({
  // ---- whole-plan terms (planner.js) ----
  // Rank margin a full-budget plan holds over one that leaves actions unused (half when it provokes).
  fullBudgetMargin: 60,
  // Score lost per action the plan leaves unspent.
  unusedActionPenalty: 1,
  // Per setup step nothing in the plan pays off (Feint with no Strike, padding Stride).
  orphanSetupPenalty: 20,
  // Share of a reload's score lost when it comes after the turn's last shot.
  trailingReloadShare: 0.25,
  // A plan that leaves a dying ally unhelped while a heal is on offer.
  dyingNeglectPenalty: 120,
  // On top of it when a foe already threatens the dying ally: its next hit raises dying.
  dyingThreatenedNeglectPenalty: 20,
  // Per Stride toward a dying ally too far to heal this turn (up to two).
  dyingApproachBonus: 50,
  // A plan that brings a dying ally back up (restores Hit Points, not just Stabilize).
  dyingRescueBonus: 80,
  // A plan that heals nobody near death (under 30% HP) while an ally heal is on offer.
  criticalAllyNeglectPenalty: 110,
  // A plan that ignores your own self-heal while you are under 25% HP.
  criticalSelfNeglectPenalty: 175,
  // Per point of MAP on a second attack (third attacks scale with the attack's value).
  mapPointsPerPenalty: 3,

  // ---- end square and next turn (planner/danger.js, planner/lookahead.js) ----
  // Per extra enemy that can reach you where the plan ends.
  pointsPerThreat: 3,
  // Per Reactive Strike the plan's movement or manipulate actions provoke.
  pointsPerProvokedStrike: 150,
  // Multiplier on end-square danger for back-line roles (casters, supports).
  backLineFactor: 3.2,
  // Per enemy that can reach you at the end while you are near death, scaled by urgency.
  pointsPerExposedThreat: 200,
  // Cap on the near-death exposure penalty.
  maxNearDeathPenalty: 320,
  // Credit for healing yourself out of near-death danger, scaled by urgency removed.
  healOutOfDangerCredit: 340,
  // Per ally within 15 ft the plan's end square newly covers (defender roles).
  pointsPerCoveredAlly: 80,
  // Per Stride the end square saves before you can attack next turn.
  pointsPerStrideSaved: 30,
  // Ending the turn with an empty reload weapon while a reload was on offer.
  emptyGunEndPenalty: 45,

  // ---- plan synergies (planner/rules.js, planner/projections.js) ----
  // A step that sets up the condition a later payoff needs (trip then a prone-only attack).
  targetConditionChainBonus: 36,
  // Extra on that chain when the setup is a grab rider.
  grabRiderChainBonus: 24,
  // A follow-up Strike on a target a flanking move made off-guard.
  flankFollowUpOffGuardBonus: 6,
  // A spell cast with a Quickened Casting discount.
  quickenedCastingDiscountBonus: 8,
  // A composition extended by Lingering Composition.
  lingeringCompositionBonus: 8,

  // ---- step scoring (scoring.js, scoring/*.js) ----
  // Move-and-Strike that walks into reach to attack (and taken back when the walk is idle).
  walkInAttackBonus: 60,
  // Move-and-Strike that steps out of melee before attacking.
  retreatBeforeStrikeBonus: 66,
  // Retreat-before-Strike with nothing in melee (a wasted Stride).
  retreatWithoutThreatPenalty: 20,
  // Move-and-Strike whose target is already in reach.
  alreadyInReachBonus: 18,
  // Move-and-Strike whose attack square ends in heavier enemy reach (plus 4 per threat).
  crowdedAttackSquarePenalty: 18,
  // Stride to flank: off-guard for the Strikes left this turn.
  setsUpFlankBonus: 40,
  // Focused-Strike activity (Vicious Swing and kin) with its target in reach.
  focusedStrikeBonus: 108,
  // Multi-Strike activity with two or more enemies in reach.
  multiStrikeSpreadBonus: 38,
  // Multi-Strike activity with only its one target in reach.
  multiStrikeSingleBonus: 18,
  // Per extra action a 2-3 action offensive commits to one effect.
  commitActionValue: 55,
  // The same for an area that catches a single enemy.
  singleHitAreaCommitValue: 50,
  // Reloading Strike's free reload while the gun is empty.
  reloadSavedValue: 40,
  // Letting go of a two-handed weapon to free a hand.
  gripReleasePenalty: 15,
  // Dropping a one-handed weapon to free a hand.
  dropWeaponPenalty: 13,
  // Cap on the overkill penalty (a costly attack on a nearly-down foe).
  overkillMaxPenalty: 40,
  // Overkill penalty per point of damage beyond the foe's remaining HP.
  overkillPerExcessHp: 0.6,
  // Extra overkill penalty when the attack spends a spell slot.
  overkillSlottedExtra: 10,
  // Damage that can't miss and covers the foe's seen remaining HP.
  sureFinishBonus: 20,
  // Cap on a heal's value.
  healValueCap: 200,
  // Re-applying a condition the target already has (Demoralize on frightened 2, grab on grabbed).
  redundantDebuffPenalty: 45,
  // Striking unarmed while a weapon is held.
  unarmedWithWeaponPenalty: 60,
  // Drawing a weapon that later turns will use.
  drawArmsLaterTurnsBonus: 25,
  // Eidolon Strikes a Manifest Eidolon buys over the rest of a fresh fight (about 1.5 a round for 3 rounds).
  manifestEidolonFutureStrikes: 4.5,

  // ---- target value (scoring/targets.js, scoring/area.js) ----
  // Per ally (up to two) already in melee with the target.
  focusFirePerAlly: 6,
  // Share of the gap to the best target charged against a worse target.
  targetChoiceWeight: 0.5,
  // Target value per share of HP the target has lost.
  woundedTargetValue: 24,
  // Extra target value under 30% HP.
  nearlyDownTargetBonus: 16,
  // Target value for an enemy threatening someone in melee.
  meleeThreatTargetValue: 14,
  // Base value of each enemy an area placement catches.
  areaEnemyValue: 100,
  // Cost of each ally an area placement catches.
  areaAllyPenalty: 140,
});

// Weights where 0 is not a meaningful setting (a factor or a scale whose neutral value isn't 0).
export const NONZERO_WEIGHTS = Object.freeze(["backLineFactor", "mapPointsPerPenalty", "healValueCap", "areaEnemyValue"]);

// The live weights. ES module bindings are live: every importer sees a reassignment.
export let W = DEFAULT_WEIGHTS;

// Defaults with `overrides` on top (unknown keys and non-finite values are refused).
export function weightsWith(overrides = null) {
  if (!overrides || !Object.keys(overrides).length) return DEFAULT_WEIGHTS;
  for (const [key, value] of Object.entries(overrides)) {
    if (!(key in DEFAULT_WEIGHTS)) throw new Error(`unknown planner weight ${key}`);
    if (!Number.isFinite(Number(value))) throw new Error(`planner weight ${key} is not a number: ${value}`);
  }
  return Object.freeze({ ...DEFAULT_WEIGHTS, ...Object.fromEntries(Object.entries(overrides).map(([key, value]) => [key, Number(value)])) });
}

// Set the weights for everything that follows (null: defaults). onRead(key) is called on every
// read: the tuner records which weights a fixture consulted.
export function setWeights(overrides = null, { onRead = null } = {}) {
  const merged = weightsWith(overrides);
  W = typeof onRead === "function"
    ? new Proxy(merged, { get(target, key) {
      if (typeof key === "string" && key in target) onRead(key);
      return target[key];
    } })
    : merged;
  return merged;
}

// Run fn with these overrides on, then restore the weights that were on before (fn may be async).
export function withWeightOverrides(overrides, fn) {
  const previous = W;
  setWeights(overrides);
  let result;
  try {
    result = fn();
  } catch (error) {
    W = previous;
    throw error;
  }
  if (result && typeof result.then === "function") {
    return result.finally(() => {
      W = previous;
    });
  }
  W = previous;
  return result;
}

// The keys of `weights` that differ from the defaults, with their values.
export function weightDiff(weights) {
  return Object.fromEntries(Object.entries(weights ?? {}).filter(([key, value]) => key in DEFAULT_WEIGHTS && Number(value) !== DEFAULT_WEIGHTS[key]));
}
