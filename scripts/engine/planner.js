import { actionBudget, quickenedEligible } from "./action/budget.js";
import { withDnd5eTurnPasses } from "../systems/dnd5e/planning.js";
import { slugify as normalizeSlug } from "./action/text.js";
import { combineConfidence } from "./confidence.js";
import { normalizedActionFacts } from "./action/facts.js";
import { scoredAreaPlacement } from "./scoring/area.js";
import { attackableEnemies } from "./scoring/targets.js";
import { hpPercent as entityHpPercent, maxRange } from "./scoring/facts.js";
import { strikeDamageScore } from "./scoring/tactic-helpers.js";
import { isRaiseAShieldStep, raisesShield } from "./action/raises-shield.js";
import { isBattleFormStep } from "../rules/battle-forms.js";
import {
  actionKey,
  candidateTraitSlugs,
  currentAttackRange,
  inheritPlannedTarget,
  isAttackAction,
  isCompositionExtenderCandidate,
  isGrabRider,
  isPressAction,
  isSpellAction,
  isStrikeAction,
  isStrikeLikeCandidate,
  kineticGateSatisfied,
  foldsIntoPrevious,
  withChannelElementsFirst,
  withSelfHealFirstNearDeath,
  selfStateSatisfied,
  withSelfStateOpenersFirst,
  withReloadFeatsFirst,
  withoutPointlessReloads,
  withFreeSetupsKept,
  previousActionRequirements,
  previousActionSatisfied,
  pressStepsAfterAttack,
  requiresPreviousAction,
  requiresTargetCondition,
  sameTargetReference,
  stepSatisfiesPreviousRequirements,
  stepSatisfiesTargetConditionRequirement,
  targetConditionChainBonus,
  targetConditionRequirementOptions,
  targetConditionSatisfied,
  targetForCandidate,
  targetHasCondition,
  targetIdentity,
  values,
} from "./planner/rules.js";
import {
  isCompositionExtensionEligible,
  projectedFollowUpSatisfied,
  projectedVolleyPenalty,
  withLingeringCompositionCandidates,
  withProjectedFollowUpStrikeCandidates,
  withQuickenedCastingDiscountCandidates,
} from "./planner/projections.js";
import { planSignature } from "./planner/plan-signature.js";
import { createPlanRescorer } from "./planner/rescoring.js";
import { allyThreatensTarget, movementGridMetrics, movementReachableCenters, plannedMoveDestination } from "../readers/action/reach.js";
import { bestAreaSquare, candidateEndSquares, includesMovement, movementActionDestination } from "./planner/end-squares.js";
import { defenderCoverage, endPositionDanger, nearDeathExposure, planEndState } from "./planner/danger.js";
import { evaluatePlanOutcome, outcomePlanDelta, planScoringMode } from "./planner/outcome.js";
import { placementVariants, targetVariants, widenedStateBudget } from "./planner/widening.js";
import { emptyGunAtEnd, nextTurnReadiness } from "./planner/lookahead.js";
import { scoreCandidate } from "./scoring.js";
import {
  advancePlanState,
  createPlanState,
  evaluatePlan,
  planStateSignature,
  projectContextFromPlanState,
} from "./plan-state.js";
import {
  BASIC_MOVE_SLUGS,
  hasAttackPathAvailable,
  hasPlanConflict,
  includesStand,
  isRepeatablePlanningAction,
  isSpellstrikeStep,
  rechargesSpellstrike,
} from "./planner/conflicts.js";
import { contextAllies, contextEnemies, contextTargets } from "./target-pool.js";
import { t } from "../i18n.js";
import { contextActorDocument } from "./actor-context.js";
import { readMovementAvailability } from "../readers/generic-action-reader.js";
import { actionReloadCost, npcWeaponNeedsReloadAfterSteps } from "./npc-reload-state.js";
import {
  boundedPlanPreferenceDelta,
  deterministicPlanPreferenceAdjustment,
} from "../state/preference-profile.js";
import { HARD_BLOCK_SCORE, MAP_PENALTY_BY_ATTACK_INDEX, mapScoreCost } from "./scoring/weights.js";
import { W } from "./planner/weights.js";
import {
  dyingAllyInDanger,
  resolveTacticPersonality,
  tacticPersonalityAdjustment,
  tacticPersonalityPlanAdjustment,
} from "../rules/tactic-personality.js";
import {
  activeTurnIntentCount,
  applyTurnIntentToPlan,
  requiredTurnIntentCandidate,
  turnIntentActionBudget,
  turnIntentCandidateAllowed,
  turnIntentPlanAllowed,
} from "./planner/turn-intent.js";

export { isAttackAction } from "./planner/rules.js";

const MAX_CANDIDATES = 12;
const PRIMARY_CANDIDATES = 8;
// The best one-action options always make the pool: a top-eight of two-action spells would
// otherwise leave nothing good for the third action.
const ONE_ACTION_FILLERS = 2;
const CONDITION_SETUP_CANDIDATES = 4;
const MAX_FREE_STEPS = 1;
const MAX_PLANS = 256;
// How far a plan that leaves an action unused must outscore one that uses them all to rank above it.
const MAX_SEARCH_STATES = 1024;
const MAX_COVERAGE_SEARCH_STATES = 48;
const MAX_COVERAGE_PLANS = 8;
const DIVERSITY_SCORE_WINDOW = 6;
const DIVERSITY_LOOKAHEAD = 12;
const MAX_STRIKE_STEPS = 2;
const MAX_APPROACH_CANDIDATES = 5;
const DIVERSE_CANDIDATE_CATEGORIES = [
  "strike",
  "class",
  "skill",
  "support",
  "movement",
  "item",
  "spell",
];
const AC_SETUP_CONDITIONS = new Set(["off-guard", "frightened", "clumsy", "sickened", "prone", "grabbed", "restrained"]);
const AC_PENALTY_FIELDS = [
  "acPenalty",
  "armorClassPenalty",
  "defensePenalty",
  "targetAcPenalty",
  "targetDefensePenalty",
];
const PLANNER_EXCLUDED_UTILITY_ROLES = new Set(["exploration-utility"]);
const PLANNER_EXCLUDED_COMBAT_USE = new Set(["browse-only", "context-only", "never-auto-fill"]);

function emptyPlan(context) {
  return {
    id: "empty",
    actor: context.actor,
    target: null,
    steps: [],
    totalCost: 0,
    score: 0,
    confidence: combineConfidence([]),
    summary: t("Plan.NoRecommendation", "No recommendation"),
    reason: t("Plan.NoUsableActions", "No usable combat actions were detected."),
  };
}

function hasAgileTrait(candidate) {
  return normalizedActionFacts(candidate).traits.includes("agile");
}

// Where the actor stands after the prior plan steps: a move-and-strike composite's attack square,
// or a committed Stride destination. Null when nothing moved the actor (base score already fits).
// Per-step projected volley penalty: a Volley weapon fired from where a prior move lands the actor
// may be within its volley range even when the unmoved base position was not. Only the penalty the
// base score did NOT already include is added here, so scoring's base-position penalty isn't doubled.
// Matches the granting ability's own wording: "an arcane spontaneous spell." Rank caps ("8th level
// or lower") aren't enforced -- see the design doc for why this is an accepted simplification.
function candidateCategory(candidate) {
  return normalizedActionFacts(candidate).category;
}

function bossAutoFillCandidateAllowed(resolvedTactic, candidate) {
  if (resolvedTactic?.effectiveRole !== "boss") return true;
  return candidateCategory(candidate) !== "skill";
}

function arrayValues(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (value instanceof Set) return Array.from(value);
  return [value];
}

function conditionSlugs(entity) {
  const conditions = entity?.conditions;
  if (!conditions) return new Set();
  if (Array.isArray(conditions)) {
    return new Set(conditions.map((condition) => normalizeSlug(condition?.slug ?? condition?.name ?? condition)).filter(Boolean));
  }
  return new Set([
    ...arrayValues(conditions.slugs),
    ...Object.entries(conditions.values ?? {})
      .filter(([, value]) => Number(value) > 0)
      .map(([slug]) => slug),
  ].map(normalizeSlug).filter(Boolean));
}

function entityHasAnyCondition(entity, conditions) {
  const wanted = arrayValues(conditions).map(normalizeSlug).filter(Boolean);
  if (!wanted.length) return false;
  const current = conditionSlugs(entity);
  return wanted.some((condition) => current.has(condition));
}

function contextAutoFillMatches(context, candidate) {
  const gate = candidate?.activityProfile?.contextAutoFill;
  if (!gate || typeof gate !== "object") return false;
  const profile = context?.profile ?? context?.actor?.profile ?? {};
  if (entityHasAnyCondition(profile, gate.selfAnyCondition)) return true;
  if (arrayValues(gate.alliesAnyCondition).length) {
    return contextAllies(context).some((ally) => entityHasAnyCondition(ally, gate.alliesAnyCondition));
  }
  return false;
}

export function autoFillEligibleCandidate(context, candidate) {
  if (candidate?.autoFillEligible === false) return false;
  const facts = normalizedActionFacts(candidate);
  const { combatUse, role, utilitySubtype } = facts;
  if (combatUse === "context-only" && contextAutoFillMatches(context, candidate)) return true;
  if (PLANNER_EXCLUDED_COMBAT_USE.has(combatUse)) return false;
  if (PLANNER_EXCLUDED_UTILITY_ROLES.has(role) || PLANNER_EXCLUDED_UTILITY_ROLES.has(utilitySubtype)) return false;
  if (!facts.automation.confidenceAllowsAutoFill) return false;
  return true;
}

function isMajorCriticalFailureAttackSkill(candidate) {
  const facts = normalizedActionFacts(candidate);
  return facts.resolution.attack
    && Boolean(facts.resolution.skill)
    && facts.resolution.criticalFailureRisk === "major";
}

function selectPlanningCandidates(allCandidates) {
  // A stowed weapon's follow-up Strike rides along with its Draw (added at the end, over the cap)
  // instead of taking a slot from a real option.
  const followUps = allCandidates.filter((candidate) => candidate?.requiresDrawnWeaponId);
  const sortedCandidates = allCandidates.filter((candidate) => !candidate?.requiresDrawnWeaponId);
  const selected = [];
  const selectedKeys = new Set();

  function add(candidate) {
    if (!candidate || selected.length >= MAX_CANDIDATES) return;
    const key = actionKey(candidate);
    if (selectedKeys.has(key)) return;
    selected.push(candidate);
    selectedKeys.add(key);
  }

  for (const candidate of sortedCandidates.slice(0, PRIMARY_CANDIDATES)) add(candidate);
  for (const candidate of sortedCandidates.filter((entry) => Number(entry?.actionCost) === 1 && Number(entry?.score) > 0).slice(0, ONE_ACTION_FILLERS)) add(candidate);

  for (const payoff of sortedCandidates.filter(requiresTargetCondition).slice(0, PRIMARY_CANDIDATES)) {
    for (const group of targetConditionRequirementOptions(payoff)) {
      let added = 0;
      const setupCandidates = sortedCandidates
        .filter((candidate) => candidate !== payoff && stepSatisfiesTargetConditionRequirement(candidate, group))
        .toSorted((left, right) => Number(isGrabRider(right)) - Number(isGrabRider(left)));
      for (const setup of setupCandidates) {
        if (added >= CONDITION_SETUP_CANDIDATES) break;
        add(setup);
        added += 1;
      }
    }
  }

  for (const category of DIVERSE_CANDIDATE_CATEGORIES) {
    if (selected.some((candidate) => candidateCategory(candidate) === category)) continue;
    add(sortedCandidates.find((candidate) => candidateCategory(candidate) === category));
  }

  for (const candidate of sortedCandidates) add(candidate);
  const drawnIds = new Set(selected.filter((candidate) => candidate?.activityProfile?.drawsWeapon === true)
    .map((candidate) => candidate?.item?.id).filter(Boolean));
  for (const followUp of followUps) {
    if (!drawnIds.has(followUp.requiresDrawnWeaponId) || selectedKeys.has(actionKey(followUp))) continue;
    selected.push(followUp);
    selectedKeys.add(actionKey(followUp));
  }
  // SF2e: a Solar Flare in another aspect needs its Attune in the pool too.
  for (const flare of selected.filter((candidate) => candidate?.requiresAttunement)) {
    const attune = allCandidates.find((candidate) => candidate?.activityProfile?.attune === true && candidate.activityProfile.attuneAspect === flare.requiresAttunement);
    if (attune && !selectedKeys.has(actionKey(attune))) {
      selected.push(attune);
      selectedKeys.add(actionKey(attune));
    }
  }
  return selected.toSorted((left, right) => {
    const targetConditionDelta = Number(requiresTargetCondition(left)) - Number(requiresTargetCondition(right));
    if (targetConditionDelta !== 0) return targetConditionDelta;
    // Searched after the Attune they need (the search only adds a step whose prerequisite is in).
    const attunementDelta = Number(Boolean(left?.requiresAttunement)) - Number(Boolean(right?.requiresAttunement));
    if (attunementDelta !== 0) return attunementDelta;
    const previousDelta = Number(requiresPreviousAction(left)) - Number(requiresPreviousAction(right));
    if (previousDelta !== 0) return previousDelta;
    const criticalFailureRiskDelta = Number(isMajorCriticalFailureAttackSkill(right))
      - Number(isMajorCriticalFailureAttackSkill(left));
    if (criticalFailureRiskDelta !== 0) return criticalFailureRiskDelta;
    return selected.indexOf(left) - selected.indexOf(right);
  });
}

function reloadCost(candidate) {
  return actionReloadCost(candidate);
}

// A reload weapon is empty once any earlier step fired it -- a plain Strike, or a composite such as
// Stride Away -> Crossbow -- not only when the very same action repeats.
function isThrownOrBombStrike(candidate) {
  const traits = candidateTraitSlugs(candidate);
  return candidate?.altUsage === "thrown" || traits.includes("bomb")
    || (traits.some((trait) => trait.startsWith("thrown")) && isRangedCandidate(candidate));
}

function isRangedCandidate(candidate) {
  if (typeof candidate?.isRanged === "boolean") return candidate.isRanged;
  return Number(candidate?.range?.increment) > 0 || candidate?.item?.isRanged === true;
}

// Sniper's Aim / Ghost Shot fire "the held gun" without naming it: a loaded reload gun fired that way is empty.
function firesUnnamedHeldGun(step) {
  return step?.activityProfile?.firesHeldGun === true && weaponIdentityValues(step).length === 0;
}

function weaponFiredEarlier(candidate, steps) {
  const weapons = new Set(weaponIdentityValues(candidate));
  if (!weapons.size) return false;
  if (isRangedCandidate(candidate) && Number(reloadCost(candidate)) > 0 && steps.some(firesUnnamedHeldGun)) return true;
  // Reload-then-Strike (Risky Reload) fires the held gun it just loaded: it leaves that gun empty.
  if (isRangedCandidate(candidate) && Number(reloadCost(candidate)) > 0
    && steps.some((step) => step?.activityProfile?.reloadsBeforeOwnStrike === true)) return true;
  return steps.some((step) => (isStrikeAction(step) || step?.activityProfile?.includesStrike === true)
    && step?.activityProfile?.reload !== true
    && weaponIdentityValues(step).some((weapon) => weapons.has(weapon)));
}

// A reload since this weapon last fired: a Reload of it, or a reload feat (Raconteur's Reload,
// Covered Reload, Thoughtful Reload...) that names no other weapon. The next shot needs no reload.
function reloadedSinceLastShot(candidate, steps) {
  const weapons = new Set(weaponIdentityValues(candidate));
  if (!weapons.size) return false;
  let reloaded = false;
  for (const step of steps) {
    const stepWeapons = weaponIdentityValues(step);
    const sameWeapon = stepWeapons.some((weapon) => weapons.has(weapon));
    const profile = step?.activityProfile ?? {};
    // Reload-then-Strike loads, fires, and ends with the gun empty.
    if (profile.reloadsBeforeOwnStrike === true) { reloaded = false; continue; }
    const reloadOnly = step?.executable === "reload-weapon" || profile.reload === true;
    if (reloadOnly && (sameWeapon || (!profile.weaponId && !stepWeapons.length))) {
      reloaded = true;
      continue;
    }
    if (sameWeapon && (isStrikeAction(step) || profile.includesStrike === true)) reloaded = false;
    else if (firesUnnamedHeldGun(step) && isRangedCandidate(candidate) && Number(reloadCost(candidate)) > 0) reloaded = false;
  }
  return reloaded;
}

// Ghost Shot, Sniper's Aim and similar feats fire the gun in hand and need it loaded. Emptiness is tracked
// by weapon identity: a Reload or a shot that names a gun changes only that gun; a step that names none
// acts on the held gun, so it loads or empties every gun seen. Unseen guns follow the turn-start state.
function firesEmptyHeldGun(candidate, steps, loadedAtStart) {
  if (candidate?.activityProfile?.firesHeldGun !== true) return false;
  const loaded = new Map();
  let fallback = loadedAtStart === true;
  const setLoaded = (step, value) => {
    const weapons = weaponIdentityValues(step);
    if (!weapons.length) {
      for (const key of loaded.keys()) loaded.set(key, value);
      fallback = value;
      return;
    }
    for (const weapon of weapons) loaded.set(weapon, value);
    // A named shot also leaves the unnamed "held gun" empty (one gun in hand); a named reload does not load it.
    if (!value) fallback = false;
  };
  for (const step of steps) {
    const profile = step?.activityProfile ?? {};
    // Reload-then-Strike brings its own load, fires it, and leaves the gun empty.
    if (profile.reloadsBeforeOwnStrike === true) { setLoaded(step, false); continue; }
    if (step?.executable === "reload-weapon" || profile.reload === true) { setLoaded(step, true); continue; }
    const fires = profile.firesHeldGun === true
      || ((isStrikeAction(step) || profile.includesStrike === true) && isRangedCandidate(step) && Number(reloadCost(step)) > 0);
    if (fires) setLoaded(step, false);
  }
  const own = weaponIdentityValues(candidate);
  if (!own.length) return ![fallback, ...loaded.values()].some(Boolean);
  const seen = own.filter((weapon) => loaded.has(weapon));
  return seen.length ? !seen.some((weapon) => loaded.get(weapon)) : !fallback;
}
function isReloadStep(step) {
  const profile = step?.activityProfile ?? {};
  const reloads = profile.reload === true || (Array.isArray(profile.includes) && profile.includes.includes("reload"));
  return step?.executable === "reload-weapon"
    || (reloads && step?.source !== "strike" && profile.includesStrike !== true && !(profile.includes ?? []).includes("strike"));
}

// A second reload with nothing fired since the first loads a loaded gun. Two reloads that name
// different weapons (a pistol in each hand) are both fine.
// "As your first action on your first turn, you can Stride as a free action toward an enemy."
function intoTheFrayAvailable(context) {
  const round = Number(context?.combat?.round ?? globalThis.game?.combat?.round);
  if (round !== 1) return false;
  const actor = contextActorDocument(context);
  const items = actor?.items?.contents ?? Array.from(actor?.items ?? []);
  return items.some((item) => (item?.system?.slug ?? item?.slug) === "into-the-fray" || item?.name === "Into the Fray");
}

function redundantReload(candidate, steps, loadedAtStart = false) {
  if (!isReloadStep(candidate)) return false;
  if (loadedAtStart && !steps.some((step) => isStrikeAction(step) || step?.activityProfile?.includesStrike === true)) return true;
  const own = weaponIdentityValues(candidate);
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (isStrikeAction(step) || step?.activityProfile?.includesStrike === true) return false;
    if (!isReloadStep(step)) continue;
    const other = weaponIdentityValues(step);
    if (own.length && other.length && !own.some((weapon) => other.includes(weapon))) continue;
    return true;
  }
  return false;
}

function drawsItem(step) {
  return step?.executable === "draw-weapon" || step?.activityProfile?.drawsWeapon === true;
}

// Drawing a bomb or thrown weapon while one drawn earlier this turn is still unthrown: the second
// draw only fills the other hand (Draw Frost Vial, then Draw Frost Vial -> Strike).
function redundantDraw(candidate, steps) {
  if (!drawsItem(candidate)) return false;
  const itemId = candidate?.item?.id;
  if (!itemId) return false;
  let held = false;
  for (const step of steps) {
    if (step?.item?.id !== itemId) continue;
    if (drawsItem(step)) held = true;
    if (isStrikeAction(step) || step?.activityProfile?.includesStrike === true) held = false;
  }
  return held;
}

function hasOffensiveFollowUp(steps) {
  return steps.some((step) => isAttackAction(step) || normalizedActionFacts(step).resolution.offensive);
}

function hasStrikeFollowUp(steps) {
  return steps.some((step) => {
    const { resolution } = normalizedActionFacts(step);
    return resolution.strike || resolution.includesStrike;
  });
}

function weaponIdentityValues(action) {
  return [
    action?.activityProfile?.weaponId,
    action?.activityProfile?.weaponName,
    action?.weapon?.id,
    action?.weapon?.name,
    action?.backingStrike?.item?.id,
    action?.backingStrike?.item?.name,
    action?.item?.type === "weapon" ? action.item.id : null,
    action?.item?.type === "weapon" ? action.item.name : null,
  ].map(normalizeSlug).filter(Boolean);
}

export function planReloadsAreUseful(steps) {
  return steps.every((step) => {
    if (step?.activityProfile?.reload !== true && !String(step?.slug ?? "").startsWith("reload-")) return true;
    // A Strike that also reloads (Reloading Strike) is useful for its Strike alone.
    if (step?.activityProfile?.includesStrike === true) return true;
    const reloadWeapons = new Set(weaponIdentityValues(step));
    return steps.some((candidate) => {
      if (candidate === step || (!isStrikeAction(candidate) && candidate?.activityProfile?.includesStrike !== true)) return false;
      const attackWeapons = weaponIdentityValues(candidate);
      return reloadWeapons.size === 0 || attackWeapons.some((weapon) => reloadWeapons.has(weapon));
    });
  });
}

function isSpellshapeSetup(step) {
  return step?.activityProfile?.spellshape === true || step?.activityProfile?.rangeBuff === true
    || isCompositionExtenderCandidate(step)
    || candidateTraitSlugs(step).includes("spellshape");
}

const REACH_SPELL_FEET = 30;

// Reach Spell adds 30 ft (a touch spell becomes 30 ft). It's only worth the action when the spell
// it modifies can't reach its target without it but can with it -- never before a 500 ft spell.
function withReachSpellRange(spell) {
  const range = maxRange(spell);
  if (!Number.isFinite(range)) return null;
  const boosted = range <= 5 ? REACH_SPELL_FEET : range + REACH_SPELL_FEET;
  return {
    ...spell,
    range: { ...(spell.range ?? {}), max: boosted },
    targetingProfile: { ...(spell.targetingProfile ?? {}), maxRange: boosted },
    rangeBoostedFrom: range,
  };
}

// Spells out of range now that a Reach Spell is the step before them: each one that reaches its
// target with +30 ft, re-scored at the boosted range. The panel offers these after a drafted
// Reach Spell, like the planner does inside a plan.
export function reachSpellBoostedCandidates(context, approachable = []) {
  const boosted = [];
  for (const candidate of approachable) {
    if (!candidate?.needsApproach || !isSpellAction(candidate)) continue;
    const reached = withReachSpellRange(candidate);
    if (!reached || !approachReaches(context, reached)) continue;
    const scored = scoreCandidate({ ...context, skipNativePreflight: true }, { ...reached, reason: undefined, reasons: undefined });
    if (!(scored.score > HARD_BLOCK_SCORE)) continue;
    boosted.push({ ...scored, needsApproach: false, available: true, rangeBoostedFrom: reached.rangeBoostedFrom });
  }
  return boosted;
}

export function rangeBuffHelpsSpell(context, spell) {
  const range = Number.isFinite(Number(spell?.rangeBoostedFrom)) ? Number(spell.rangeBoostedFrom) : maxRange(spell);
  const distance = Number(targetForCandidate(context, spell)?.distance);
  if (!Number.isFinite(range)) return true; // unknown range: can't rule it out (matches the scoring gate)
  if (!Number.isFinite(distance)) return false;
  const boosted = range <= 5 ? REACH_SPELL_FEET : range + REACH_SPELL_FEET;
  return distance > range && distance <= boosted;
}

function planSpellshapesAreUseful(context, steps) {
  return steps.every((step, index) => {
    if (!isSpellshapeSetup(step)) return true;
    const nextStep = steps[index + 1];
    // Lingering Composition only extends a composition cast right after it.
    if (isCompositionExtenderCandidate(step)) return Boolean(nextStep && isCompositionExtensionEligible(nextStep));
    if (!(nextStep && isSpellAction(nextStep) && !isSpellshapeSetup(nextStep))) return false;
    return step?.activityProfile?.rangeBuff !== true || rangeBuffHelpsSpell(context, nextStep);
  });
}

function planAttackRollSetupsAreUseful(steps) {
  return steps.every((step, index) => {
    const facts = normalizedActionFacts(step);
    const requiresAttackRoll = step?.activityProfile?.nextAttackRollBuff === true
      || ["sure-strike", "true-strike"].includes(facts.identity.slug);
    if (!requiresAttackRoll) return true;
    return steps.slice(index + 1).some((followUp) =>
      normalizedActionFacts(followUp).resolution.type === "attack",
    );
  });
}

function planAreasHitEnemies(context, steps, reservedSteps, cache) {
  return steps.every((step, index) => {
    const facts = normalizedActionFacts(step);
    if (!facts.targeting.area || !facts.resolution.offensive) return true;
    const origin = projectContextFromPlanState(context, createPlanState(context, {
      steps: [...reservedSteps, ...steps.slice(0, index)],
    }));
    const enemies = attackableEnemies(origin);
    // Positionless contexts cannot resolve geometry; live canvas contexts can.
    if (!origin.token?.center || !enemies.every((enemy) => enemy.center ?? enemy.token?.center)) return true;
    const key = JSON.stringify([actionKey(step), origin.token.center, facts.targeting.areaType,
      step.targetingProfile?.distance, maxRange(step), enemies.map((enemy) => [enemy.id, enemy.center ?? enemy.token?.center])]);
    if (!cache.has(key)) {
      cache.set(key, scoredAreaPlacement(step, origin, {
        enemyValues: enemies, allyValues: contextAllies(origin), maxCastRange: maxRange(step),
      }).enemies.length > 0);
    }
    return cache.get(key);
  });
}

function truthyPenalty(value) {
  if (value === true) return true;
  const number = Number(value);
  return Number.isFinite(number) && number !== 0;
}

function appliesAcSetupCondition(profile) {
  return [
    ...values(profile?.appliesCondition),
    ...values(profile?.appliesConditions),
    ...values(profile?.appliedCondition),
    ...values(profile?.conditions),
  ]
    .map((condition) => String(condition?.slug ?? condition?.name ?? condition).toLowerCase())
    .some((condition) => AC_SETUP_CONDITIONS.has(condition));
}

function appliesAcPenalty(profile) {
  return AC_PENALTY_FIELDS.some((field) => truthyPenalty(profile?.[field]));
}

function isOffensiveSetup(step) {
  const profile = step?.activityProfile ?? {};
  const setupFor = Array.isArray(step?.setupFor) ? step.setupFor : [];
  return step?.slug === "demoralize"
    || step?.slug === "feint"
    || step?.role === "setup"
    || setupFor.some((target) => ["strike", "attack", "damage"].includes(target))
    || appliesAcSetupCondition(profile)
    || appliesAcPenalty(profile);
}

function candidateSetupKeys(candidate) {
  return [
    candidate?.slug,
    candidate?.role,
    candidate?.source,
    candidate?.tacticSlug,
    candidate?.activityProfile?.tacticSlug,
    candidate?.activityProfile?.nextAction,
  ].map(normalizeSlug).filter(Boolean);
}

function setupPriority(step, allSteps) {
  // A free action triggered by "your turn begins" (Clockwork Celerity) can only be taken first.
  if (step?.activityProfile?.turnStart === true) return -4;
  if (step?.slug === "escape") return -3;
  // A reload keeps its side of the shot the search planned it on: before it, it loaded this turn's
  // shot (the Strike paid no Reload); after the last one, it loads the gun for next turn.
  if (isReloadStep(step)) {
    const index = allSteps.indexOf(step);
    const isShot = (other) => isStrikeAction(other) || other?.activityProfile?.includesStrike === true;
    const firstShot = allSteps.findIndex(isShot);
    const lastShot = allSteps.findLastIndex(isShot);
    if (firstShot >= 0 && index < firstShot) return 1.75;
    if (lastShot >= 0 && index > lastShot) return 3.5;
  }
  // A plain draw after the turn's last throw of that item readies the next one: keep it last.
  if (drawsItem(step) && step?.activityProfile?.includesStrike !== true && step?.item?.id) {
    const index = allSteps.indexOf(step);
    const lastThrow = allSteps.findLastIndex((other) => other?.item?.id === step.item.id
      && (isStrikeAction(other) || other?.activityProfile?.includesStrike === true));
    if (lastThrow >= 0 && index > lastThrow) return 3.5;
  }
  // Backing off ends the turn: attack first, then get out of reach.
  if (step?.activityProfile?.retreat === true) return 4;
  if (requiresPreviousAction(step)) return 1;
  // A spell buff (Unleash Psyche) goes before the spells it boosts.
  if (step?.activityProfile?.spellBuff === true && allSteps.some((other) => other !== step && other?.source === "spell")) return -0.75;

  // A battle form comes before the Strikes it replaces.
  if (isBattleFormStep(step) && allSteps.some((other) => other !== step && isStrikeAction(other))) return -0.8;

  if (includesStand(step)) return -2;

  if (step?.activityProfile?.preMovementSetup === true && hasStrikeFollowUp(allSteps)) return -1.5;

  if (
    BASIC_MOVE_SLUGS.has(step?.slug)
    && (hasOffensiveFollowUp(allSteps) || allSteps.some((other) => isOffensiveSetup(other)))
  ) {
    return -1;
  }

  const setupFor = Array.isArray(step?.setupFor) ? step.setupFor : [];
  if (setupFor.length) {
    const setupKeys = setupFor.map(normalizeSlug);
    const supportsPlannedStep = allSteps.some((candidate) =>
      candidateSetupKeys(candidate).some((key) => setupKeys.includes(key)),
    );
    if (supportsPlannedStep) return 0;
  }

  // Recall Knowledge first: what it reveals (the weak save, a weakness) should inform the attack.
  if (step?.slug === "recall-knowledge" && hasOffensiveFollowUp(allSteps)) return -0.5;
  if (step?.slug === "demoralize" && hasOffensiveFollowUp(allSteps)) return 0;
  if (step?.slug === "feint" && hasStrikeFollowUp(allSteps)) return 1;
  if (isOffensiveSetup(step) && hasOffensiveFollowUp(allSteps)) return 1;
  if (isMajorCriticalFailureAttackSkill(step) && hasOffensiveFollowUp(allSteps)) return 1.5;
  if (isAttackAction(step)) return 2;
  return 3;
}

function stepDependsOnStep(step, source) {
  const requirements = previousActionRequirements(step);
  if (requirements.length && stepSatisfiesPreviousRequirements(source, requirements)) return true;

  const projectedSource = step?.activityProfile?.requiresProjectedAfterKey;
  if (projectedSource && actionKey(source) === projectedSource) return true;
  const orderSource = step?.activityProfile?.orderAfterKey;
  if (orderSource && actionKey(source) === orderSource) return true;

  return targetConditionRequirementOptions(step).some((group) =>
    stepSatisfiesTargetConditionRequirement(source, group),
  );
}

function dependencyOrderedSteps(steps) {
  const ordered = [...steps];
  let changed = true;

  while (changed) {
    changed = false;
    for (let index = 0; index < ordered.length; index += 1) {
      const dependent = ordered[index];
      const sourceIndex = ordered.findIndex((source, candidateIndex) =>
        candidateIndex > index
        && stepDependsOnStep(dependent, source)
        && !stepDependsOnStep(source, dependent),
      );
      if (sourceIndex < 0) continue;

      const [source] = ordered.splice(sourceIndex, 1);
      ordered.splice(index, 0, source);
      changed = true;
      break;
    }
  }

  return ordered;
}

function orderPlanSteps(steps) {
  const priorityOrdered = [...steps].toSorted((left, right) => {
    const leftDependsOnRight = stepDependsOnStep(left, right);
    const rightDependsOnLeft = stepDependsOnStep(right, left);
    if (leftDependsOnRight && !rightDependsOnLeft) return 1;
    if (rightDependsOnLeft && !leftDependsOnRight) return -1;

    const priorityDelta = setupPriority(left, steps) - setupPriority(right, steps);
    if (priorityDelta !== 0) return priorityDelta;
    return steps.indexOf(left) - steps.indexOf(right);
  });

  return foldedStepsAfterSource(pressStepsAfterAttack(dependencyOrderedSteps(priorityOrdered)));
}

// A step folded into the activity before it (Channel Elements' 1-action Blast) is part of that one
// action: it stays right after it, whatever the setup ordering did around them.
function foldedStepsAfterSource(steps) {
  if (!steps.some((step) => step?.foldedInto)) return steps;
  const ordered = [...steps];
  for (const folded of steps.filter((step) => step?.foldedInto)) {
    const from = ordered.indexOf(folded);
    ordered.splice(from, 1);
    const source = ordered.findIndex((step) => actionKey(step) === folded.foldedInto);
    ordered.splice(source < 0 ? from : source + 1, 0, folded);
  }
  return ordered;
}

export function mapPenalty(candidate, attackIndex) {
  if (!isAttackAction(candidate)) return 0;
  if (candidate.activityProfile?.noAttackRoll === true) return 0;
  if (attackIndex <= 0) return 0;
  // PF2e's MAP stops getting worse after the second extra attack, so a 3rd+ attack in one turn
  // is still capped at the same penalty as the 2nd.
  const tier = MAP_PENALTY_BY_ATTACK_INDEX[Math.min(attackIndex, 2)];
  return hasAgileTrait(candidate) ? tier.agile : tier.standard;
}

// How many attacks this action advances the multiple attack penalty by. Most
// attacks advance it by 1, but some activities count as several (e.g. Focused
// Assault "counts as a number of attacks equal to the number of heads") or none.
export function attacksTowardMap(candidate) {
  if (!isAttackAction(candidate)) return 0;
  const value = candidate.activityProfile?.mapAttacks;
  if (value === "variable") return 3;
  if (Number.isFinite(value)) return Math.max(0, value);
  // Hunted Shot / Flurry of Blows: each of its Strikes takes and advances MAP on its own.
  if (candidate.activityProfile?.mapAppliesPerStrike === true) {
    return Math.max(1, Number(candidate.activityProfile?.countedStrikes)
      || (candidate.activityProfile?.includes ?? []).filter((atom) => atom === "strike").length);
  }
  return 1;
}

function quickenedCapacity(candidate, repeatReloadCost = 0, context = {}) {
  if (quickenedEligible(candidate, candidate.actionCost, context)) return 1;
  // Haste's extra Stride/Strike can pay for one atom of a Stride -> Strike composite.
  const atoms = candidate?.activityProfile?.includes ?? [];
  if (Number(candidate?.actionCost) >= 2 && atoms.some((atom) => quickenedEligible({ slug: atom }, 1, context))) return 1;
  if (repeatReloadCost > 0 && isStrikeAction(candidate) && quickenedEligible({ slug: "strike" }, 1, context)) return 1;
  return 0;
}

// A free step that makes the actor quickened this turn (Clockwork Celerity: "you become quickened") adds that
// quickened action to the plan, limited to what the grant allows (by the actor's subclass when it says so).
function plannedQuickeningAllowed(context, candidate) {
  const profile = candidate?.activityProfile ?? {};
  if (profile.grantsQuickened !== true || Number(candidate?.actionCost) !== 0) return null;
  const subclass = normalizeSlug(context?.profile?.subclassSlug ?? context?.actor?.profile?.subclassSlug ?? "");
  const bySubclass = subclass ? profile.quickenedAllowedBySubclass?.[subclass] : null;
  const allowed = Array.isArray(bySubclass) ? bySubclass : profile.quickenedAllowed;
  return Array.isArray(allowed) && allowed.length ? allowed : null;
}

export { mapScoreCost };

// MAP a step pays when its first attack lands at attackCount. A per-Strike multiattack (Hunted Shot)
// was scored with its own Strikes at MAP 0 and -5; starting later pushes every one of them down a tier,
// so it pays the difference per Strike rather than once for the whole step.
export function stepMapScoreCost(candidate, score, attackCount) {
  const strikes = candidate?.activityProfile?.mapAppliesPerStrike === true ? attacksTowardMap(candidate) : 1;
  if (strikes <= 1) return mapScoreCost({ score }, mapPenalty(candidate, attackCount));
  const each = { score: score / strikes };
  let cost = 0;
  for (let index = 0; index < strikes; index += 1) {
    cost += mapScoreCost(each, mapPenalty(candidate, attackCount + index)) - mapScoreCost(each, mapPenalty(candidate, index));
  }
  return cost;
}

function permutations(values) {
  if (values.length <= 1) return [values];
  return values.flatMap((value, index) =>
    permutations([...values.slice(0, index), ...values.slice(index + 1)]).map((rest) => [value, ...rest]));
}

function withMapAt(step, penalty, attackIndex) {
  const base = step.mapBase;
  return {
    ...step,
    mapPenalty: penalty,
    attackIndex,
    score: base.score - stepMapScoreCost(step, base.score, attackIndex - 1),
    reason: [
      base.reload,
      penalty > 0 ? t("Plan.MapPenalty", "{reason} MAP -{penalty}.", { reason: base.reason, penalty }).trim() : base.reason,
      base.volley,
    ].filter(Boolean).join(" "),
  };
}

// The search charges MAP in the order it happened to pick attacks, and orderPlanSteps reorders steps
// afterwards. Re-deal the plan's Strikes into the order that loses least to MAP (the big hit first,
// the agile one last), then recompute each attack's penalty from its final position.
// A standing multi-Strike (Hunted Shot) re-deals like a Strike; anything that moves stays put.
function isRedealableAttack(step) {
  // A blast folded into Channel Elements is that action: it can't trade places with a paid Strike.
  if (step?.foldedInto) return false;
  if (isStrikeAction(step)) return true;
  return step?.activityProfile?.mapAppliesPerStrike === true && !(Number(step.activityProfile.strideCount) > 0);
}

export function rebalancePlanMap(steps) {
  const strikeSlots = steps.flatMap((step, index) => (step?.mapBase && isRedealableAttack(step) ? [index] : []));
  const attacks = steps.filter((step) => step?.mapBase);
  if (strikeSlots.length < 2 || strikeSlots.length > 4) return steps;
  const start = Math.min(...attacks.map((step) => (Number(step.attackIndex) || 1) - 1));
  const strikes = strikeSlots.map((index) => steps[index]);
  const deal = (order) => {
    const next = [...steps];
    strikeSlots.forEach((slot, position) => { next[slot] = order[position]; });
    let attackCount = start;
    let cost = 0;
    let pressOpens = false;
    const dealt = next.map((step) => {
      if (!step?.mapBase) return step;
      if (attackCount === 0 && isPressAction(step)) pressOpens = true;
      const penalty = mapPenalty(step, attackCount);
      const placed = withMapAt(step, penalty, attackCount + 1);
      cost += stepMapScoreCost(step, step.mapBase.score, attackCount);
      attackCount += attacksTowardMap(step);
      return placed;
    });
    return { dealt, cost: pressOpens ? Infinity : cost };
  };
  const dependencyBroken = (order) => order.some((step, index) => order.slice(index + 1).some((later) => stepDependsOnStep(step, later)));
  // Hunted Shot and plain Strikes with the one weapon roll the same attacks at the same MAP in any
  // order (the cost proxy only differs by how each step was scored): the prey-only shots go first,
  // so the Strikes left can turn to another enemy once the prey drops.
  let best = deal(strikes);
  for (const order of permutations(strikes)) {
    if (dependencyBroken(order)) continue;
    const candidate = deal(order);
    if (candidate.cost < best.cost) best = candidate;
  }
  const lockedFirst = preyLockedFirstOrder(strikes);
  if (!lockedFirst || dependencyBroken(lockedFirst) || !Number.isFinite(best.cost)) return best.dealt;
  const locked = deal(lockedFirst);
  if (!Number.isFinite(locked.cost)) return best.dealt;
  // Same attacks, same MAP: the plan keeps the cheapest deal's value, credited to the prey-only shots.
  const credit = locked.cost - best.cost;
  if (!(credit > 0)) return locked.dealt;
  const first = locked.dealt.findIndex(isPreyLockedMultiStrike);
  return locked.dealt.map((step, index) => (index === first ? { ...step, score: step.score + credit } : step));
}

function isPreyLockedMultiStrike(step) {
  const profile = step?.activityProfile ?? {};
  return profile.mapAppliesPerStrike === true && profile.requiresDualBackingStrike !== true
    && targetConditionRequirementOptions(step).length > 0;
}

// The order with target-locked multi-Strikes first, when every attack is one non-agile weapon's.
function preyLockedFirstOrder(strikes) {
  const locked = strikes.filter(isPreyLockedMultiStrike);
  if (!locked.length || locked.length === strikes.length) return null;
  const rest = strikes.filter((step) => !locked.includes(step));
  if (!rest.every((step) => isStrikeAction(step) && step?.activityProfile?.includesStrike !== true)) return null;
  // A multi-Strike fires its backing Strike's weapon (Hunted Shot: the reload-0 bow).
  const backing = (step) => [step?.activityProfile?.backingStrike, step?.backingStrike].filter(Boolean);
  if (strikes.some((step) => hasAgileTrait(step) || backing(step).some(hasAgileTrait))) return null;
  const weapons = strikes.map((step) => [...weaponIdentityValues(step), ...backing(step).flatMap(weaponIdentityValues)]);
  if (weapons.some((values) => !values.length)) return null;
  if (!weapons.every((values) => values.some((value) => weapons[0].includes(value)))) return null;
  return [...locked, ...rest];
}

function isMovementStep(step) {
  return isPlainMovement(step) || Number(step?.activityProfile?.strideCount) > 0;
}

function strikeWeaponKey(action) {
  const item = action?.item ?? action?.strike?.item;
  return item?.id ?? item?.uuid ?? null;
}

// Out-of-range actions the planner may use once an earlier step closes the distance. A weapon that
// already has a move-and-strike composite is left to the composite (it carries a checked attack
// square); the rest are capped so they can't crowd the search.
export function approachPool(approachCandidates, eligibleCandidates, context, budget, searchPool) {
  // Nothing can close the distance without a plain move (or Reach Spell, for a spell) in the search.
  if (!searchPool.some(isPlainMovement) && !searchPool.some((candidate) => candidate?.activityProfile?.rangeBuff === true)) return [];
  // A weapon with a Stride -> Strike combo still earns its second Strike once the combo is in reach.
  const eligible = (approachCandidates ?? [])
    .filter((candidate) => candidate?.needsApproach)
    .filter((candidate) => autoFillEligibleCandidate(context, candidate))
    .filter((candidate) => turnIntentCandidateAllowed(context?.turnIntent, candidate))
    // PF2e needs an action left for the Stride; a 5e Move is free, so the payoff may use the last one.
    .filter((candidate) => Number.isFinite(candidate.actionCost) && candidate.actionCost >= 0
      && (budget.economy === "dnd5e" ? candidate.actionCost <= budget.totalActions : candidate.actionCost < budget.totalActions))
    .toSorted((left, right) => (Number(right.score) || 0) - (Number(left.score) || 0));
  // Out-of-range spells score -999 from here, so a flat top-N fills up with Feint and Trip. Take the
  // best of each kind in turn: Strikes, spells, everything else.
  const kind = (candidate) => candidate.source === "strike" || candidate?.activityProfile?.includesStrike ? 0
    : String(candidate.source ?? "").startsWith("spell") ? 1 : 2;
  // A heal aimed at an ally (the dying one first) always makes the list: every approach candidate
  // scores -999 until re-scored, so an arbitrary five could leave the cleric's Heal out entirely.
  const patientHeals = eligible
    .filter((candidate) => normalizedActionFacts(candidate).role === "healing" && candidate?.suggestedTarget?.type === "ally")
    // Real HP back (Heal, Soothe) before Stabilize; the 2-action, 30-foot Heal before the touch one.
    .toSorted((left, right) => {
      const restores = (candidate) => /(?:^|-)(?:heal|harm|soothe|life-boost|breath-of-life|vital-beacon)(?:$|-)/.test(normalizeSlug(candidate?.slug ?? candidate?.name)) ? 2 : 0;
      return (restores(right) + Number(right.actionCost === 2)) - (restores(left) + Number(left.actionCost === 2));
    })
    .slice(0, 2);
  // An area attack that catches nobody from here (a breath weapon 50 ft off) only pays off after a
  // move; it scores -999 until re-aimed, so it needs its own slot too: the best-damage one.
  const areaAttacks = eligible
    .filter((candidate) => !patientHeals.includes(candidate) && isAreaAttack(candidate))
    .slice(0, 1);
  // Among Strikes, a Strike that also reloads (Reloading Strike) goes first: it is the gunslinger loop.
  const reloadsToo = (candidate) => (/reload/.test(normalizeSlug(candidate?.slug ?? candidate?.name)) && candidate?.activityProfile?.includesStrike === true ? 1 : 0);
  // Among the rest, one that Raises a Shield as part of it (Shielding Taunt) does two actions' work in one.
  const raisesShieldToo = (candidate) => (raisesShield(candidate) && !isRaiseAShieldStep(candidate) ? 1 : 0);
  // Equal scores (every out-of-range spell is -999) fall back to the action's own average damage, not
  // listing order: Implosion before Fly.
  const ownDamage = (candidate) => Number(candidate?.damageProfile?.average ?? candidate?.averageDamage) || 0;
  const tiedOnDamage = (left, right) => ((Number(right.score) || 0) === (Number(left.score) || 0) ? ownDamage(right) - ownDamage(left) : 0);
  // A multi-Strike activity (Draconic Frenzy) outdoes any one of the Strikes it is made of: with a
  // dragon's four natural attacks out of reach too, listing order left it outside the cap.
  const multiStrike = (candidate) => (candidate?.activityProfile?.multiStrike === true ? 1 : 0);
  const queues = [0, 1, 2].map((key) => eligible.filter((candidate) => kind(candidate) === key && !patientHeals.includes(candidate) && !areaAttacks.includes(candidate))
    .toSorted((left, right) => (multiStrike(right) - multiStrike(left)) || (reloadsToo(right) - reloadsToo(left)) || (raisesShieldToo(right) - raisesShieldToo(left))
      || (key === 1 ? tiedOnDamage(left, right) : 0)));
  const picked = [...patientHeals, ...areaAttacks];
  while (picked.length < MAX_APPROACH_CANDIDATES && queues.some((queue) => queue.length)) {
    for (const queue of queues) if (queue.length && picked.length < MAX_APPROACH_CANDIDATES) picked.push(queue.shift());
  }
  return picked;
}

// The candidate's target as it stands on the projected board (allies too: a heal's patient).
function projectedTargetOf(context, candidate) {
  const reference = candidate?.preferredTarget ?? candidate?.suggestedTarget;
  const ids = new Set(targetIdentity(reference ?? {}));
  if (ids.size) {
    const found = [...contextTargets(context), ...contextEnemies(context), ...contextAllies(context)]
      .find((entity) => targetIdentity(entity).some((id) => ids.has(id)));
    if (found) return found;
  }
  return targetForCandidate(context, candidate);
}

const STAND_OFF_ROLES = new Set(["spell-damage", "ranged-striker", "artillery", "healer", "buffer", "debuffer", "support"]);
const OFFENSIVE_ROLES = new Set(["damage", "save-damage", "area-damage", "multiattack", "control", "debuff"]);

function rangedStandOffRange(tactic, candidates) {
  if (!STAND_OFF_ROLES.has(tactic?.effectiveRole ?? tactic?.role)) return null;
  const ranges = candidates
    .filter((candidate) => OFFENSIVE_ROLES.has(candidate?.role) && (candidate.score > HARD_BLOCK_SCORE || candidate.needsApproach))
    .map((candidate) => Number(candidate?.range?.max ?? candidate?.targetingProfile?.maxRange))
    .filter((range) => Number.isFinite(range) && range > 10);
  return ranges.length ? Math.min(60, Math.max(...ranges)) : null;
}

// A dying ally is an emergency: when this creature can heal or stabilize them (now or after
// moving), a plan that doesn't is worse than any damage it deals.
export function dyingAllyNeglect(context, steps, candidates) {
  const dying = contextAllies(context).filter((ally) => entityHasAnyCondition(ally, ["dying"]) && !entityHasAnyCondition(ally, ["healed"]));
  if (!dying.length) return 0;
  const helps = (step) => step?.role === "healing" || normalizedActionFacts(step).role === "healing" || /(?:^|-)(?:heal|stabilize|battle-medicine|treat-wounds|administer-first-aid|soothe)$/.test(normalizeSlug(step?.slug ?? step?.id));
  const dyingIds = new Set(dying.map((ally) => String(ally?.id ?? "")).filter(Boolean));
  const patientOf = (step) => String(step?.preferredTarget?.id ?? step?.suggestedTarget?.id ?? "");
  // Healing the dying ally this turn is worth at least as much as walking toward them. A potion
  // drunk yourself is no help to them.
  if (steps.some((step) => helps(step) && !healsOnlySelf(step))) return 0;
  if (!(candidates ?? []).some(helps)) return 0;
  // Too far to heal this turn: closing the distance (a Stride toward them) is the help on offer, so
  // that next turn's heal lands. When a Stride already brings the heal into reach, walking over and
  // doing something else neglects them.
  const towardDying = steps.filter((step) => /-toward-/.test(String(step?.id ?? "")) && dyingIds.has(String(step?.suggestedTarget?.id ?? ""))).length;
  if (towardDying && !dyingHealLandsThisTurn(context, dying, candidates, helps, patientOf)) return Math.min(2, towardDying) * W.dyingApproachBonus;
  // A Stride-then-heal priced where it lands (pricedAtPatient) already carries the rescue in its own
  // score; for a dying ally out of danger (dying 1, no foe over them) the penalty on top would count it
  // twice and bury a turn that kills (run7 Summoner_17-r3).
  const offered = (candidates ?? []).filter((candidate) => helps(candidate) && dyingIds.has(patientOf(candidate)) && Number(candidate?.score) > HARD_BLOCK_SCORE);
  if (offered.length && offered.every((candidate) => candidate?.pricedAtPatient === true)
    && !dying.some((ally) => dyingAllyInDanger(context, ally))) return 0;
  // A foe standing over the dying ally makes waiting worse: each hit on them raises dying.
  const metrics = movementGridMetrics();
  const threatened = dying.some((ally) => contextEnemies(context).some((enemy) => allyThreatensTarget(enemy, ally, metrics)));
  return -W.dyingNeglectPenalty - (threatened ? W.dyingThreatenedNeglectPenalty : 0);
}

function healsOnlySelf(step) {
  return step?.suggestedTarget?.type === "self" && step?.targetingProfile?.area !== true;
}

// Bringing a dying ally back up (Hit Points, not Stabilize's 0 HP) ends the death spiral and returns
// their turns: worth more than one round of damage, so a plan that does it is credited. A Medicine
// check (Battle Medicine) can fail and leave them dying: not a sure rescue.
const LEAVES_AT_ZERO_HP = /(?:^|-)(?:stabilize|administer-first-aid|battle-medicine|treat-wounds)$/;
// Only while they are in danger (dyingAllyInDanger): dying 1 with no foe over them can wait a round
// for a turn that kills.
export function dyingAllyRescueCredit(context, steps) {
  const dyingIds = new Set(contextAllies(context)
    .filter((ally) => entityHasAnyCondition(ally, ["dying"]) && !entityHasAnyCondition(ally, ["healed"]) && dyingAllyInDanger(context, ally))
    .map((ally) => String(ally?.id ?? "")).filter(Boolean));
  if (!dyingIds.size) return 0;
  const revives = (step) => (step?.role === "healing" || normalizedActionFacts(step).role === "healing")
    && !LEAVES_AT_ZERO_HP.test(normalizeSlug(step?.slug ?? step?.id))
    && dyingIds.has(String(step?.preferredTarget?.id ?? step?.suggestedTarget?.id ?? ""));
  return steps.some(revives) ? W.dyingRescueBonus : 0;
}

// A heal on a dying ally that one Stride (Speed) brings into its reach, with an action left after it.
function dyingHealLandsThisTurn(context, dying, candidates, helps, patientOf) {
  const speed = Number(context?.profile?.speed ?? context?.actor?.profile?.speed) || 25;
  const budget = Number(actionBudget(context)?.totalActions) || 3;
  return (candidates ?? []).some((candidate) => {
    if (!helps(candidate)) return false;
    const patient = dying.find((ally) => String(ally?.id ?? "") === patientOf(candidate));
    if (!patient) return false;
    const reach = Number(candidate?.targetingProfile?.maxRange ?? candidate?.range?.max) || 5;
    const cost = Number(candidate?.actionCost) || 1;
    return Number(patient.distance) <= reach + speed && cost + 1 <= budget;
  });
}

// Steps are scored on the turn's starting board, where a Sudden Charge backed by the fist is a
// fist hit. After a plain Draw in the same plan it lands with the drawn weapon: rebind its backing
// Strike to that weapon, and credit the fist penalty back plus the damage the weapon adds.
const DRAWN_BACKING_PENALTY_REFUND = 60;
function isFistStrike(strike) {
  return strike?.item?.slug === "basic-unarmed" || strike?.item?.id === "xxPF2ExUNARMEDxx";
}
function withDrawnWeaponBacking(steps) {
  let credit = 0;
  let drawn = null;
  const rebound = (steps ?? []).map((step) => {
    const profile = step?.activityProfile ?? {};
    if (profile.drawsWeapon === true && profile.includesStrike !== true && step?.item?.system?.range == null) {
      drawn = step.drawnStrike ?? null;
      return step;
    }
    if (!drawn || profile.requiresBackingStrike !== true || !isFistStrike(profile.backingStrike)) return step;
    credit += DRAWN_BACKING_PENALTY_REFUND
      + Math.max(0, strikeDamageScore(Number(drawn.averageDamage) || 0) - strikeDamageScore(Number(profile.backingStrike.averageDamage) || 0));
    return { ...step, activityProfile: { ...profile, backingStrike: drawn } };
  });
  return { steps: rebound, credit };
}

// An ally one hit from going down (under a quarter HP, not yet dying): when this creature can heal
// them this turn, a plan that heals nobody that hurt is worse, nearly as bad as leaving a dying ally.
const CRITICAL_ALLY_HP = 0.3;
const CRITICAL_PINNED_ALLY_HP = 0.4;
function criticalAllyNeglect(context, steps, candidates) {
  const critical = contextAllies(context).filter((ally) => {
    const hp = entityHpPercent(ally);
    // Grabbed, restrained or burning (persistent damage) at a third of HP is just as close to dropping.
    const pinned = entityHasAnyCondition(ally, ["grabbed", "restrained", "persistent-damage", "prone"]);
    return Number.isFinite(hp) && hp > 0 && hp < (pinned ? CRITICAL_PINNED_ALLY_HP : CRITICAL_ALLY_HP)
      && !entityHasAnyCondition(ally, ["dying", "dead"]);
  });
  if (!critical.length) return 0;
  const criticalIds = new Set(critical.map((ally) => String(ally?.id ?? "")).filter(Boolean));
  const heals = (step) => step?.role === "healing" || normalizedActionFacts(step).role === "healing";
  const target = (step) => String(step?.suggestedTarget?.id ?? step?.preferredTarget?.id ?? "");
  if (steps.some((step) => heals(step) && criticalIds.has(target(step)))) return 0;
  // A heal that can reach an ally (not a self-only potion) counts, whoever it was first aimed at.
  const allyHeal = (candidate) => heals(candidate) && (criticalIds.has(target(candidate))
    || (candidate?.targetingProfile?.ally === true && candidate?.targetingProfile?.selfOnly !== true));
  if (!(candidates ?? []).some(allyHeal)) return 0;
  return -W.criticalAllyNeglectPenalty;
}

// One hit from dropping yourself (under a quarter HP) with a potion, elixir or heal to hand: a turn
// that only attacks leaves you to the next enemy swing.
const CRITICAL_SELF_HP = 0.25;
function criticalSelfNeglect(context, steps, candidates) {
  const profile = context?.profile ?? context?.actor?.profile;
  const hp = entityHpPercent(profile);
  if (!Number.isFinite(hp) || hp <= 0 || hp >= CRITICAL_SELF_HP) return 0;
  const heals = (step) => step?.role === "healing" || normalizedActionFacts(step).role === "healing";
  if (steps.some(heals)) return 0;
  const selfHeal = (candidate) => heals(candidate) && (candidate?.targetingProfile?.self === true
    || candidate?.suggestedTarget?.type === "self" || candidate?.targetingProfile?.ally !== true);
  if (!(candidates ?? []).some(selfHeal)) return 0;
  return -W.criticalSelfNeglectPenalty;
}

// Spellstrike is scored on the turn's starting board, where a spent one is heavily penalised. When
// this plan recharges it first, that penalty doesn't apply: credit it back (and the usual payoff bonus).
const SPELLSTRIKE_RECHARGE_CREDIT = 138;
function spellstrikeRechargeCredit(context, steps) {
  if ((context?.profile ?? context?.actor?.profile)?.combatState?.spellstrikeNeedsRecharge !== true) return 0;
  const recharge = steps.findIndex(rechargesSpellstrike);
  const strike = steps.findIndex(isSpellstrikeStep);
  return recharge >= 0 && strike > recharge ? SPELLSTRIKE_RECHARGE_CREDIT : 0;
}

function isSwarmContext(context) {
  const raw = contextActorDocument(context)?.system?.traits?.value;
  return (raw instanceof Set ? [...raw] : Array.isArray(raw) ? raw : []).includes("swarm");
}

// A Strike with no target of its own, after a move toward a foe (Stride -> Katana at the Fighter):
// it swings at that foe, not at the default target the re-score would otherwise pick.
export function aimAtMoveTarget(context, candidate, mover) {
  if (!candidate?.needsApproach || candidate.preferredTarget || candidate.suggestedTarget) return candidate;
  // Only a melee Strike following a move-and-Strike (Stride -> Katana): the move was made for that foe.
  if (!(Number(mover?.activityProfile?.strideCount) > 0) || mover?.activityProfile?.includesStrike !== true) return candidate;
  if (candidate.source !== "strike" || candidate.isRanged === true) return candidate;
  const reference = mover.preferredTarget ?? mover.suggestedTarget;
  const ids = new Set(targetIdentity(reference ?? {}));
  if (!ids.size || !contextEnemies(context).some((enemy) => targetIdentity(enemy).some((id) => ids.has(id)))) return candidate;
  const ref = { id: reference.id, name: reference.name, type: "enemy" };
  const aimed = { ...candidate, preferredTarget: ref, suggestedTarget: ref };
  return approachReaches(context, aimed) ? aimed : candidate;
}

export function approachReaches(context, candidate) {
  // Swarming Bites hits whoever the swarm is on top of; no particular target.
  if (candidate?.activityProfile?.inOwnSpace === true) {
    return contextEnemies(context).some((enemy) => Number(enemy?.distance) <= 0);
  }
  const target = projectedTargetOf(context, candidate);
  const strides = Number(candidate?.activityProfile?.strideCount) || 0;
  const speed = Number(context?.profile?.speed ?? context?.actor?.profile?.speed) || 25;
  const reach = Number(candidate?.activityProfile?.strikeReach) || currentAttackRange(candidate) || 5;
  const areaSize = candidate?.targetingProfile?.area === true ? Number(candidate.targetingProfile.distance) || 0 : 0;
  const range = strides > 0 ? speed * strides + reach
    : areaSize > 0 ? (Number(candidate?.targetingProfile?.maxRange ?? candidate?.range?.max) || 0) + areaSize
    : candidate?.activityProfile?.inOwnSpace === true ? 0
    : Number(candidate?.targetingProfile?.maxRange) > 0 ? Number(candidate.targetingProfile.maxRange)
      : currentAttackRange(candidate) ?? 5;
  return Number(target?.distance ?? Infinity) <= range;
}

// A heal offered for a dying ally out of reach is reached by a plain Stride; narrowing the field to
// the top dozen can drop a low-scored Stride (nobody to walk toward but the patient), and with it
// every Stride-then-heal plan. Keep it.
export function withStrideToDyingPatient(context, sortedCandidates, eligibleCandidates, approachCandidates) {
  const plainStride = (candidate) => isPlainMovement(candidate) && /(?:^|-)stride$/.test(normalizeSlug(candidate?.slug ?? candidate?.id));
  if (sortedCandidates.some(plainStride)) return sortedCandidates;
  const dyingIds = new Set(contextAllies(context).filter((ally) => entityHasAnyCondition(ally, ["dying"]))
    .map((ally) => String(ally?.id ?? "")).filter(Boolean));
  const healsDying = (approachCandidates ?? []).some((candidate) => candidate?.needsApproach
    && normalizedActionFacts(candidate).role === "healing" && Number(candidate?.score) > HARD_BLOCK_SCORE
    && dyingIds.has(String(candidate?.suggestedTarget?.id ?? "")));
  const stride = healsDying ? eligibleCandidates.find(plainStride) : null;
  return stride ? [...sortedCandidates, stride] : sortedCandidates;
}

// An out-of-reach heal needs a Stride toward its patient, not toward the enemy the plain Stride
// is aimed at: offer a copy of the Stride aimed at each such patient.
function strideTowardPatients(searchPool, approach) {
  const stride = searchPool.find((candidate) => isPlainMovement(candidate) && /(?:^|-)stride$/.test(normalizeSlug(candidate?.slug ?? candidate?.id)));
  if (!stride) return [];
  const patients = new Map();
  for (const candidate of approach) {
    const target = candidate?.suggestedTarget;
    if (normalizedActionFacts(candidate).role === "healing" && target?.type === "ally" && target.id) patients.set(target.id, target);
  }
  return [...patients.values()].map((patient) => ({
    ...stride,
    id: `${stride.id ?? stride.slug}-toward-${patient.id}`,
    suggestedTarget: patient,
    preferredTarget: patient,
    reason: t("Plan.StrideTowardAlly", "Stride toward {name}.", { name: patient.name }),
    reasons: [t("Plan.StrideTowardAlly", "Stride toward {name}.", { name: patient.name })],
  }));
}

// An area attack that catches nobody yet (a 15-foot cone, everyone 25 feet off) needs a Stride that
// ends close enough to aim it, not the plain Stride's stand-off square: offer that copy per target.
// An area aimed at enemies: enemy-flagged, or a damaging area with no target flags (an NPC breath
// weapon or cone carries none).
function isAreaAttack(candidate) {
  const profile = candidate?.targetingProfile ?? {};
  if (profile.area !== true) return false;
  if (profile.enemy === true) return true;
  if (profile.ally === true || profile.self === true) return false;
  return candidate?.role === "area-damage" || normalizedActionFacts(candidate).role === "area-damage";
}

export function strideIntoArea(searchPool, approach) {
  const stride = searchPool.find((candidate) => isPlainMovement(candidate) && /(?:^|-)stride$/.test(normalizeSlug(candidate?.slug ?? candidate?.id)));
  if (!stride) return [];
  const targets = new Map();
  for (const candidate of approach) {
    const profile = candidate?.targetingProfile ?? {};
    const target = candidate?.suggestedTarget;
    const size = Number(profile.distance) || 0;
    if (!isAreaAttack(candidate) || size <= 0 || !target?.id) continue;
    // Close enough that the template still reaches past the nearest creature to the ones behind it.
    const reach = Math.max(5, (Number(profile.maxRange ?? candidate?.range?.max) || 0) + size - 5);
    const known = targets.get(target.id);
    if (!known || reach < known.reach) targets.set(target.id, { target, reach, area: candidate });
  }
  return [...targets.values()].map(({ target, reach, area }) => ({
    ...stride,
    intoAreaFor: area,
    id: `${stride.id ?? stride.slug}-into-area-${target.id}`,
    suggestedTarget: target,
    preferredTarget: target,
    activityProfile: { ...(stride.activityProfile ?? {}), approachReach: reach },
    reason: t("Plan.StrideIntoArea", "Stride within area range of {name}.", { name: target.name }),
    reasons: [t("Plan.StrideIntoArea", "Stride within area range of {name}.", { name: target.name })],
  }));
}

// A ranged striker's Stride stops at stand-off range, so a melee payoff (Reloading Strike's rapier,
// a plain rapier) never comes into reach: offer a copy of the Stride that ends in melee reach.
function isMeleePayoff(candidate) {
  if (!candidate?.needsApproach) return false;
  if (candidate.activityProfile?.pricedAsMeleeStrike === true) return true;
  if (candidate.source === "strike") return candidate.isRanged !== true && !(Number(candidate.range?.increment) > 0);
  return candidate.targetingProfile?.reach === true && candidate.targetingProfile?.enemy === true && isAttackPayoff(candidate);
}

export function strideIntoMelee(searchPool, approach, standOffRange, meleeReach = 5) {
  if (!standOffRange) return [];
  const stride = searchPool.find((candidate) => isPlainMovement(candidate) && /(?:^|-)stride$/.test(normalizeSlug(candidate?.slug ?? candidate?.id)));
  if (!stride) return [];
  const targets = new Map();
  for (const candidate of approach) {
    if (!isMeleePayoff(candidate)) continue;
    const target = candidate.suggestedTarget ?? stride.suggestedTarget;
    if (target?.id && String(target.type ?? "enemy") === "enemy") targets.set(target.id, target);
  }
  return [...targets.values()].map((target) => ({
    ...stride,
    id: `${stride.id ?? stride.slug}-into-melee-${target.id}`,
    suggestedTarget: target,
    preferredTarget: target,
    activityProfile: { ...(stride.activityProfile ?? {}), approachReach: meleeReach },
    reason: t("Plan.StrideIntoMelee", "Stride into melee with {name}.", { name: target.name }),
    reasons: [t("Plan.StrideIntoMelee", "Stride into melee with {name}.", { name: target.name })],
  }));
}

function isAttackPayoff(step) {
  return isAttackAction(step) || step?.activityProfile?.includesStrike === true;
}

function isPlainMovement(step) {
  if (step?.activityProfile?.includesStrike === true) return false;
  return /(?:^|-)(?:stride|step)$/.test(normalizeSlug(step?.slug ?? step?.id));
}

// A prepared spell the reader saw with every copy unexpended: nothing of it has been cast today.
function preparedSpellNeverCast(step) {
  const resource = step?.spellResource;
  if (resource?.type !== "prepared") return false;
  const available = Number(resource.preparedAvailable);
  const total = Number(resource.preparedTotal);
  return Number.isFinite(available) && Number.isFinite(total) && total > 0 && available >= total;
}

function isAttackSetup(step) {
  // Feint, Create a Diversion, Bespell Strikes: all only pay off on a later attack this turn.
  return /(?:^|-)(?:feint|create-a-diversion|bespell-strikes|bespell-weapon)$/.test(normalizeSlug(step?.slug ?? step?.id));
}

// Setup steps that nothing in the plan pays off: a Diversion or Feint with no attack after it, or a
// plain Stride/Step followed by non-attack filler while an attack was on offer. These score on their
// own ("closes distance", "creates an opening") but waste the action in that plan.
export function orphanSetupSteps(steps, candidates = []) {
  // Only an attack usable without moving makes a Stride "padding": when every attack needs a move
  // first (enemy 40 ft away), a Stride is progress even if the rest of the turn is defensive.
  const attackOnOffer = candidates.some((candidate) =>
    candidate?.available !== false && !candidate?.needsApproach && !candidate?.requiresDrawnWeaponId && Number(candidate?.score) > 0 && isAttackPayoff(candidate)
    && !(Number(candidate?.activityProfile?.strideCount) > 0));
  const targetOf = (step) => step?.suggestedTarget?.id ?? step?.preferredTarget?.id ?? step?.targetingProfile?.preferredTargetId ?? null;
  return steps.filter((step, index) => {
    const later = steps.slice(index + 1);
    // Feint and Create a Diversion only open up the creature they targeted: a Strike on someone
    // else doesn't pay them off.
    if (/(?:^|-)(?:feint|create-a-diversion)$/.test(normalizeSlug(step?.slug ?? step?.id)) && targetOf(step)) {
      return !later.some((next) => isAttackPayoff(next) && (!targetOf(next) || targetOf(next) === targetOf(step)));
    }
    // Bespell Strikes / Bespell Weapon charge a Strike: a spell attack (Ignition) doesn't use them.
    if (/(?:^|-)(?:bespell-strikes|bespell-weapon)$/.test(normalizeSlug(step?.slug ?? step?.id))) {
      return !later.some((next) => next?.source === "strike" || next?.activityProfile?.includesStrike === true);
    }
    // Drain Bonded Item (and kin) only pays off when a slotted spell is cast after it this turn, and Drain
    // only recasts "one spell you prepared today and already cast": a prepared spell with every copy
    // still unexpended spends its own slot anyway.
    if (step?.activityProfile?.recoversSpellResource === true && step?.activityProfile?.npcFamily !== "recharge") {
      return !later.some((next) => String(next?.source ?? "").startsWith("spell")
        && Number(next?.castRank ?? next?.rank) > 0
        && !candidateTraitSlugs(next).some((trait) => trait === "cantrip" || trait === "focus")
        && !preparedSpellNeverCast(next));
    }
    // A spell discount (Quickened Casting, Apparition's Quickening: "if your next action is to cast" an
    // eligible spell) is spent by the very next action; anything else wastes it (and the daily use).
    if (step?.activityProfile?.actionDiscount === true) {
      const next = later[0];
      return !(next && (next.activityProfile?.previousActionRequirements ?? []).includes("quickened-casting"));
    }
    // SF2e Attune: switching aspect only pays off with a Strike in the new aspect (from unattuned it
    // brings the manifestations back, which is worth it on its own).
    if (step?.activityProfile?.attune === true) {
      if (step.activityProfile.fromUnattuned === true) return false;
      return !later.some((next) => next?.requiresAttunement === step.activityProfile.attuneAspect);
    }
    // SF2e Get 'Em! pays off on your own later attack on its target, or on your allies' attacks.
    if (step?.activityProfile?.getEm === true && step?.activityProfile?.leadByExample !== true) {
      if ((Number(step.directiveAllies) || 0) > 0) return false;
      return !later.some((next) => isAttackPayoff(next) && (!targetOf(step) || !targetOf(next) || targetOf(next) === targetOf(step)));
    }
    // SF2e Aim only pays off with a ranged Strike on the creature it marked.
    if (step?.activityProfile?.aimMark === true) {
      return !later.some((next) => next?.source === "strike" && next?.isRanged === true
        && (!targetOf(step) || !targetOf(next) || targetOf(next) === targetOf(step)));
    }
    const plainDraw = step?.activityProfile?.drawsWeapon === true && step?.activityProfile?.includesStrike !== true;
    if (!plainDraw && later.some(isAttackPayoff)) return false;
    if (isAttackSetup(step)) return true;
    // A plain Draw is wasted unless a later step attacks with the weapon it drew.
    if (step?.activityProfile?.drawsWeapon === true && step?.activityProfile?.includesStrike !== true) {
      const drawn = new Set(weaponIdentityValues(step));
      // A melee weapon drawn before a Sudden Charge (or kin) that would otherwise land with the fist.
      const meleeDraw = step?.item?.system?.range == null;
      return !later.some((next) => (isAttackPayoff(next) && weaponIdentityValues(next).some((weapon) => drawn.has(weapon)))
        || (meleeDraw && step.drawnStrike && next?.activityProfile?.requiresBackingStrike === true
          && (isFistStrike(next.activityProfile.backingStrike)
            || (next.activityProfile.backingStrike?.item?.id ?? next.activityProfile.backingStrike?.item?._id) === (step.item?.id ?? step.item?._id))));
    }
    // A move that brings an out-of-reach action into range (a heal on a distant ally) is paid off.
    if (later.some((next) => next?.needsApproach)) return false;
    return attackOnOffer && isPlainMovement(step) && later.some((next) => !isPlainMovement(next));
  });
}

const candidateRankCache = new WeakMap();

// Rank by actionKey, not identity: MAP'd attack copies are new objects and must pay their
// candidate's rank like any other step.
function candidateRank(sortedCandidates, step) {
  let ranks = candidateRankCache.get(sortedCandidates);
  if (!ranks) {
    ranks = new Map();
    sortedCandidates.forEach((candidate, index) => {
      const key = actionKey(candidate);
      if (!ranks.has(key)) ranks.set(key, index);
    });
    candidateRankCache.set(sortedCandidates, ranks);
  }
  return ranks.get(actionKey(step)) ?? 0;
}

export function planScore(context, steps, sortedCandidates, budget) {
  const totalCost = steps.reduce((total, step) => total + step.actionCost, 0);
  const stepScore = steps.reduce((total, step) => total + step.score - candidateRank(sortedCandidates, step), 0);

  return stepScore
    + targetConditionChainBonus(context, steps)
    - orphanSetupSteps(steps, sortedCandidates).length * W.orphanSetupPenalty
    - (budget.totalActions - totalCost) * W.unusedActionPenalty
    - trailingReloadDiscount(steps);
}

// A reload after the turn's last shot only loads the gun for next turn: worth less than a second
// shot now (Strike, Reload, Strike beats Strike, Covered Reload, Demoralize), but more than a
// filler Recall Knowledge or Demoralize: ending loaded saves next turn's first action.
function trailingReloadDiscount(steps) {
  const isShot = (step) => isStrikeAction(step) || step?.activityProfile?.includesStrike === true;
  const lastShot = steps.findLastIndex(isShot);
  if (lastShot < 0) return 0;
  return steps.slice(lastShot + 1).filter(isReloadStep)
    .reduce((total, step) => total + Math.max(0, Number(step.score) || 0) * W.trailingReloadShare, 0);
}

// SF2e Aim: ranged Strikes after it shoot the creature it marked. The search may have picked their
// target before Aim joined the plan (it visits candidates by score, not in execution order).
export function aimTargetsFollowMark(context, steps) {
  let mark = null;
  let rangedOnly = true;
  return steps.map((step) => {
    // Aim marks for ranged Strikes; Get 'Em! (1 action) for any Strike.
    const getEm = step?.activityProfile?.getEm === true && step?.activityProfile?.leadByExample !== true;
    if (step?.activityProfile?.aimMark === true || getEm) {
      mark = targetForCandidate(context, step);
      rangedOnly = !getEm;
      return step;
    }
    if (!mark || step?.source !== "strike" || (rangedOnly && step?.isRanged !== true)) return step;
    if (sameTargetReference(targetForCandidate(context, step), mark)) return step;
    const distance = Number(mark?.distance);
    if (Number.isFinite(distance) && distance > maxRange(step)) return step;
    return { ...step, suggestedTarget: mark, preferredTarget: mark };
  });
}

function toPlan(context, steps, sortedCandidates, budget, resolvedTactic = null, simulation = null) {
  const scoring = planScoringMode(context);
  const executionOrder = aimTargetsFollowMark(context, pressStepsAfterAttack(applyTurnIntentToPlan(context?.turnIntent, orderPlanSteps(steps))));
  const simulated = simulation ? simulation.rescorer.simulate(context, simulation.initialState, executionOrder) : executionOrder;
  const drawnBacking = withDrawnWeaponBacking(rebalancePlanMap(simulated));
  const orderedSteps = drawnBacking.steps;
  const evaluation = evaluatePlan(context, orderedSteps);
  const totalCost = steps.reduce((total, step) => total + step.actionCost, 0);
  const targets = context.targets ?? context.battlefield?.targets ?? [];
  // The enemy's turn: how many more (or fewer) enemies can hit you where this plan ends.
  const endState = simulation ? planEndState(context, simulation.initialState, orderedSteps) : null;
  const danger = simulation
    ? endPositionDanger(context, simulation.initialState, orderedSteps, resolvedTactic?.effectiveTemperament ?? resolvedTactic?.temperament, endState, resolvedTactic?.effectiveRole ?? resolvedTactic?.role)
    : { delta: 0, scoreDelta: 0 };
  // Next turn: Strides saved before you can attack again (a positioning turn has value).
  const readiness = simulation
    ? nextTurnReadiness(context, simulation.initialState, orderedSteps, sortedCandidates, endState)
    : { saved: 0, scoreDelta: 0 };
  const tacticalScore = planScore(context, orderedSteps, sortedCandidates, budget) + danger.scoreDelta + readiness.scoreDelta
    + emptyGunAtEnd(context, orderedSteps, sortedCandidates)
    + dyingAllyNeglect(context, orderedSteps, sortedCandidates) + dyingAllyRescueCredit(context, orderedSteps)
    + criticalAllyNeglect(context, orderedSteps, sortedCandidates)
    + criticalSelfNeglect(context, orderedSteps, sortedCandidates)
    + drawnBacking.credit + spellstrikeRechargeCredit(context, orderedSteps)
    + (simulation ? defenderCoverage(context, simulation.initialState, orderedSteps, resolvedTactic?.effectiveRole ?? resolvedTactic?.role, endState).scoreDelta : 0)
    + (simulation ? nearDeathExposure(context, simulation.initialState, orderedSteps, resolvedTactic?.effectiveTemperament ?? resolvedTactic?.temperament, endState).scoreDelta : 0);
  // Outcome scoring (dev flag): the legacy score stands; outcome adds kill chance, target choice
  // and end-square safety (see outcomePlanDelta).
  const outcome = scoring === "outcome"
    ? evaluatePlanOutcome(context, simulation?.initialState ?? null, orderedSteps, endState, { tactic: resolvedTactic })
    : null;
  const outcomeDelta = outcome
    ? outcomePlanDelta(context, orderedSteps, sortedCandidates, { outcome, tactic: resolvedTactic })
    : 0;
  const tacticPlanAdjustment = tacticPersonalityPlanAdjustment(context, orderedSteps, resolvedTactic, sortedCandidates);
  const componentScoreDelta = orderedSteps.reduce(
    (total, step) => total + (Number(step?.preference?.scoreDelta) || 0),
    0,
  );
  const directPreference = deterministicPlanPreferenceAdjustment(context, { steps: orderedSteps, totalCost });
  const preferenceScoreDelta = boundedPlanPreferenceDelta(componentScoreDelta, directPreference.scoreDelta);
  const preferenceQueueDemoted = directPreference.negative === true;

  return {
    id: orderedSteps.map((step) => step.id).join("+"),
    actor: context.actor,
    target: targets[0] ?? null,
    steps: orderedSteps,
    totalCost,
    actionBudget: budget,
    scoring,
    orphanSetups: orphanSetupSteps(orderedSteps, sortedCandidates).length,
    danger,
    readiness,
    score: tacticalScore + outcomeDelta + tacticPlanAdjustment.scoreDelta - componentScoreDelta + preferenceScoreDelta,
    ...(outcome ? { outcome } : {}),
    tactic: tacticPlanAdjustment,
    preference: {
      ...directPreference,
      componentScoreDelta,
      scoreDelta: preferenceScoreDelta,
      queueDemoted: preferenceQueueDemoted,
    },
    evaluation: {
      score: evaluation.score,
      legal: evaluation.legal,
      projectedState: evaluation.projectedState,
      reasons: evaluation.reasons,
    },
    confidence: combineConfidence(orderedSteps.map((step) => step.confidence)),
    summary: orderedSteps.map((step) => step.name).join(" -> "),
    reason: orderedSteps[0]?.reason ?? "",
    turnIntent: {
      activeCount: activeTurnIntentCount(context?.turnIntent),
      constrained: activeTurnIntentCount(context?.turnIntent) > 0,
    },
  };
}

function withProjectedConditionalBonuses(context, candidate) {
  const bonuses = candidate.activityProfile?.conditionalBonuses ?? [];
  if (!bonuses.length) return candidate;
  const reference = targetForCandidate(context, candidate);
  const ids = new Set([
    reference?.id, reference?.uuid, reference?.actor?.id, reference?.actor?.uuid,
    reference?.token?.id, reference?.token?.uuid,
  ].filter(Boolean).map(String));
  const entities = [...contextTargets(context), ...contextEnemies(context)];
  const target = entities.find((entity) => targetIdentity(entity).some((alias) => ids.has(alias)))
    ?? (!ids.size ? entities.find((entity) => entity.name === reference?.name) : null)
    ?? reference;
  const spent = bonuses.filter((bonus) => targetHasCondition(target, bonus.condition));
  if (!spent.length) return candidate;
  const spentConditions = new Set(spent.map((bonus) => bonus.condition));
  const profile = candidate.activityProfile ?? {};
  const projectedCandidate = {
    ...candidate,
    activityProfile: {
      ...profile,
      ...(Array.isArray(profile.appliesConditions)
        ? { appliesConditions: profile.appliesConditions.filter((condition) => !spentConditions.has(condition)) }
        : {}),
      ...(spentConditions.has(profile.appliesCondition) ? { appliesCondition: null } : {}),
    },
  };
  const role = candidate.curated?.role ?? candidate.role;
  const originalTactic = tacticPersonalityAdjustment(context, candidate, { role });
  const projectedTactic = tacticPersonalityAdjustment(context, projectedCandidate, { role });
  const spentReasons = new Set(spent.map((bonus) => bonus.reason));
  if (originalTactic.scoreDelta !== projectedTactic.scoreDelta) {
    for (const reason of originalTactic.reasons) spentReasons.add(reason);
  }
  const reasons = (candidate.reasons ?? []).filter((reason) => !spentReasons.has(reason));
  if (originalTactic.scoreDelta !== projectedTactic.scoreDelta) {
    reasons.push(...projectedTactic.reasons);
  }
  return {
    ...projectedCandidate,
    score: candidate.score - spent.reduce((total, bonus) => total + bonus.score, 0)
      - (originalTactic.scoreDelta - projectedTactic.scoreDelta),
    reasons,
    reason: reasons[0] ?? candidate.reason,
  };
}

function dedupePlans(plans) {
  const deduped = [];
  const seen = new Set();
  for (const plan of plans) {
    const signature = planSignature(plan);
    if (signature && seen.has(signature)) continue;
    if (signature) seen.add(signature);
    deduped.push(plan);
  }
  return deduped;
}

function planUsesFullBudget(plan, budget, ignoreProvokes = false) {
  const hasNegativeStep = (plan?.steps ?? [])
    .some((step) => Number.isFinite(step?.score) && step.score < 0);
  // A turn filled only by walking through a known Reactive Strike hasn't earned the full-budget preference:
  // the provoke is a priced cost, and the margin would otherwise outweigh it (274 beat a safe 329).
  const provokes = !ignoreProvokes && Number(plan?.danger?.provoked) > 0;
  return !hasNegativeStep && !provokes && !(plan?.orphanSetups > 0) && Number(plan?.totalCost) >= Number(budget?.totalActions);
}

function comparePlanQuality(left, right, budget) {
  const leftDemoted = left.preference?.queueDemoted === true;
  const rightDemoted = right.preference?.queueDemoted === true;
  if (leftDemoted !== rightDemoted) return leftDemoted ? 1 : -1;
  // A transitive key (a pairwise "full budget wins unless..." rule formed cycles and made the sort
  // arbitrary): plans with a wasted step (orphan setup, negative step) rank below clean ones; among
  // clean plans, leaving an action unused costs a fixed margin, so a 2-action Cataclysm still beats
  // a 3-action Mist but not a near-equal full turn.
  // A move scored below zero (it ends in danger) isn't wasted when it brings an attack in range:
  // its cost is already in the plan's score (Stride + Thunderstrike over a lone Ray of Frost).
  const wastedStep = (step, steps) => Number.isFinite(step?.score) && step.score < 0
    && !(BASIC_MOVE_SLUGS.has(step?.slug) && hasOffensiveFollowUp(steps.slice(steps.indexOf(step) + 1)));
  const tier = (plan) => ((plan?.orphanSetups > 0)
    || (plan?.steps ?? []).some((step) => wastedStep(step, plan.steps)) ? 1 : 0);
  const tierDelta = tier(left) - tier(right);
  if (tierDelta !== 0) return tierDelta;
  // A full turn that provokes keeps half the margin: none of it let a priced provoke beat a safe 2-action
  // pair (274 over 329), all of it cost a full turn 60 more than its priced provoke (304 lost to 258).
  const fullBudgetMargin = (plan) => (planUsesFullBudget(plan, budget) ? 0
    : planUsesFullBudget(plan, budget, true) ? W.fullBudgetMargin / 2
      : W.fullBudgetMargin);
  const rankScore = (plan) => Number(plan.score) - fullBudgetMargin(plan);
  const delta = rankScore(right) - rankScore(left);
  if (delta !== 0) return delta;
  return right.totalCost - left.totalCost;
}

function offerPlan(plans, plan, cap, budget) {
  if (plans.length < cap) {
    plans.push(plan);
    return;
  }
  let worstIndex = 0;
  for (let index = 1; index < plans.length; index += 1) {
    if (comparePlanQuality(plans[index], plans[worstIndex], budget) > 0) worstIndex = index;
  }
  if (comparePlanQuality(plan, plans[worstIndex], budget) < 0) plans[worstIndex] = plan;
}

function plannerStateKey({ startIndex, normalCost, quickenedEligibleActions, freeSteps, usedActions, planState }) {
  const uses = [...usedActions.entries()]
    .toSorted(([left], [right]) => String(left).localeCompare(String(right)))
    .map(([key, count]) => `${key}:${count}`)
    .join(",");
  return [
    startIndex,
    normalCost,
    quickenedEligibleActions,
    freeSteps,
    uses,
    planStateSignature(planState),
  ].join("|");
}

function partialPlanValue(steps) {
  return steps.reduce((total, step) => total + (Number(step?.score) || 0), 0);
}

// A widened variant (another target, area placement or end square) keeps its action's id, so the
// plan key adds what makes it different; ordinary steps key by action as before.
function searchStepKey(step) {
  const key = actionKey(step);
  if (!step?.widenedFrom && !step?.endSquareOrigin) return key;
  const target = step.preferredTarget ?? step.suggestedTarget;
  const center = step.activityProfile?.areaPlacementCenter ?? step.activityProfile?.areaPlacementAimPoint;
  return [key, target?.id ?? "", step.destination ? `${step.destination.x},${step.destination.y}` : "", center ? `${center.x},${center.y}` : "", step.activityProfile?.areaHitCount ?? ""].join("@");
}

function createSearch(maxStates) {
  return { maxStates, expanded: 0, pruned: 0, limitHit: false, bestByState: new Map() };
}

function planFeatureKeys(plan) {
  return new Set((plan?.steps ?? []).flatMap((step) => [
    `action:${actionKey(step)}`,
    `category:${candidateCategory(step)}`,
    step?.suggestedTarget?.id ? `target:${step.suggestedTarget.id}` : null,
    step?.destination ? `destination:${step.destination.x},${step.destination.y},${step.destination.elevation ?? ""}` : null,
    step?.routeMode ? `route:${step.routeMode}` : null,
  ].filter(Boolean)));
}

function planSimilarity(left, right) {
  const leftFeatures = planFeatureKeys(left);
  const rightFeatures = planFeatureKeys(right);
  const union = new Set([...leftFeatures, ...rightFeatures]);
  if (!union.size) return 0;
  let intersection = 0;
  for (const feature of leftFeatures) if (rightFeatures.has(feature)) intersection += 1;
  return intersection / union.size;
}

function diversifyPlanOrder(sortedPlans, budget) {
  if (sortedPlans.length < 3) return sortedPlans;
  const ordered = [sortedPlans[0]];
  const remaining = sortedPlans.slice(1, DIVERSITY_LOOKAHEAD);
  const tail = sortedPlans.slice(DIVERSITY_LOOKAHEAD);
  while (remaining.length) {
    const anchor = remaining[0];
    const anchorFull = planUsesFullBudget(anchor, budget);
    const anchorDemoted = anchor.preference?.queueDemoted === true;
    const candidates = remaining
      .slice(0, DIVERSITY_LOOKAHEAD)
      .filter((plan) => planUsesFullBudget(plan, budget) === anchorFull)
      .filter((plan) => (plan.preference?.queueDemoted === true) === anchorDemoted)
      .filter((plan) => Number(anchor.score) - Number(plan.score) <= DIVERSITY_SCORE_WINDOW);
    const pool = candidates.length ? candidates : [anchor];
    const chosen = pool.toSorted((left, right) => {
      const leftSimilarity = Math.max(...ordered.map((plan) => planSimilarity(left, plan)));
      const rightSimilarity = Math.max(...ordered.map((plan) => planSimilarity(right, plan)));
      if (leftSimilarity !== rightSimilarity) return leftSimilarity - rightSimilarity;
      return comparePlanQuality(left, right, budget);
    })[0];
    ordered.push(chosen);
    remaining.splice(remaining.indexOf(chosen), 1);
  }
  return [...ordered, ...tail];
}

// Real-square destinations for planned Strides: the pathing is the costliest part of a search and
// the same (from, target, speed, reach) recurs across many plan prefixes. Cleared per search, since the
// board can change between searches.
const moveDestinationCache = new Map();
function cachedMoveDestination(projectedContext, target, speed, reach) {
  const from = projectedContext?.token?.center;
  const to = target?.center ?? target?.token?.center;
  const key = [from?.x, from?.y, target?.id, to?.x, to?.y, speed, reach].join("|");
  if (!moveDestinationCache.has(key)) moveDestinationCache.set(key, plannedMoveDestination(projectedContext, target, speed, reach));
  return moveDestinationCache.get(key);
}

export function buildTurnPlans(context, candidates, options = {}) {
  const plans = buildTurnPlansForEconomy(context, candidates, options);
  if (actionBudget(context).economy !== "dnd5e") return plans;
  return withDnd5eTurnPasses(plans, context, candidates, {
    bonusActions: actionBudget(context).bonusActions,
    normalActions: actionBudget(context).normalActions,
    reservedSteps: options.reservedSteps ?? [],
  });
}

function buildTurnPlansForEconomy(context, candidates, { reservedSteps = [], includeCoverage = true, includePendingQuickened = true, approachCandidates = [] } = {}) {
  moveDestinationCache.clear();
  if (includePendingQuickened && context?.actionTracker?.quickenedPending
    && context.actionTracker.nextTurnPool?.quickenedActions > 0 && context.quickenedAllowed?.length) {
    // A future recommendation is separate from this turn's search: it cannot buy a
    // fourth action now, satisfy a prerequisite, reserve a resource, or increase MAP.
    const currentPlans = buildTurnPlans(context, candidates, { reservedSteps, includeCoverage, includePendingQuickened: false, approachCandidates });
    const futureContext = {
      ...context,
      turnActionPool: { ...context.actionTracker.nextTurnPool, normalActions: 0, quickenedActions: 1, totalActions: 1 },
      actionsSpent: { normal: 0, quickened: 0, total: 0 },
      turnIntent: null,
    };
    const allowed = candidates.filter((action) => quickenedEligible(action, action.actionCost, context));
    const recommendation = buildTurnPlans(futureContext, allowed, { includeCoverage: false, includePendingQuickened: false })
      .find((plan) => plan.steps.length === 1)?.steps[0];
    if (!recommendation) return currentPlans;
    return currentPlans.map((plan) => ({
      ...plan,
      steps: [...plan.steps, { ...recommendation, quickenedNextTurn: true }],
      nextTurnCost: 1,
    }));
  }
  const budget = turnIntentActionBudget(context?.turnIntent, actionBudget(context));
  const planningActor = contextActorDocument(context, { allowActorFallback: true });
  const initialPlanState = createPlanState(context, { steps: reservedSteps });
  const initialProjectedContext = projectContextFromPlanState(context, initialPlanState);
  const requiresEscape = entityHasAnyCondition(initialProjectedContext.profile ?? initialProjectedContext.actor?.profile, ["restrained"]);
  const resolvedTactic = resolveTacticPersonality(context);
  // selectPlanningCandidates narrows the field to MAX_CANDIDATES (12) before the combinatorial
  // search below runs, for performance — a real actor can easily have 20-40+ legal candidates
  // (cantrips, spell ranks, strikes, item actions, skill actions), and searching all of them in
  // combination would be too expensive. But that means any candidate ranked outside the top 12
  // (and not lucky enough to win a "one per category" diversity slot) never reaches the search at
  // all, so it can never appear in any generated plan or alt-plan cycle slot — keep the full,
  // pre-narrowing list around so the coverage backfill below can still reach it.
  const eligibleCandidates = withoutPointlessReloads(candidates)
    .filter((candidate) => autoFillEligibleCandidate(context, candidate))
    .filter((candidate) => bossAutoFillCandidateAllowed(resolvedTactic, candidate))
    .filter((candidate) => turnIntentCandidateAllowed(context?.turnIntent, candidate))
    .filter((candidate) => Number.isFinite(candidate.actionCost))
    .filter((candidate) => candidate.actionCost >= 0 && candidate.actionCost <= budget.totalActions)
    .filter((candidate) => Number.isFinite(candidate.score))
    .filter((candidate) => candidate.score > HARD_BLOCK_SCORE)
    .toSorted((left, right) => right.score - left.score);
  // Where a caster or archer should stop when it Strides: at the range of its ranged attack, not
  // in melee. Melee roles keep closing to reach.
  const standOffRange = rangedStandOffRange(resolvedTactic, [...candidates, ...(approachCandidates ?? [])]);
  let sortedCandidates = withLingeringCompositionCandidates(
    withProjectedFollowUpStrikeCandidates(
      withQuickenedCastingDiscountCandidates(selectPlanningCandidates(eligibleCandidates)),
    ),
  );
  sortedCandidates = withChannelElementsFirst(context, sortedCandidates, eligibleCandidates);
  sortedCandidates = withSelfHealFirstNearDeath(context, sortedCandidates, eligibleCandidates);
  sortedCandidates = withSelfStateOpenersFirst(context, sortedCandidates);
  sortedCandidates = withFreeSetupsKept(sortedCandidates, eligibleCandidates);
  sortedCandidates = withReloadFeatsFirst(sortedCandidates);
  sortedCandidates = withStrideToDyingPatient(context, sortedCandidates, eligibleCandidates, approachCandidates);
  // Escape must survive candidate narrowing and lead the search while Restrained.
  const requiredEscape = requiresEscape ? eligibleCandidates.find((candidate) => candidate.slug === "escape") : null;
  if (requiredEscape) {
    sortedCandidates = [requiredEscape, ...sortedCandidates.filter((candidate) => actionKey(candidate) !== actionKey(requiredEscape))];
  }
  const requiredCandidate = requiredTurnIntentCandidate(context?.turnIntent, eligibleCandidates);
  if (requiredCandidate && !sortedCandidates.some((candidate) => actionKey(candidate) === actionKey(requiredCandidate))) {
    sortedCandidates = [requiredCandidate, ...sortedCandidates];
  }

  const approach = approachPool(approachCandidates, eligibleCandidates, context, budget, sortedCandidates);
  const meleeReach = Number(context.profile?.reach ?? context.profile?.meleeReach) || 5;
  sortedCandidates = [...sortedCandidates, ...strideTowardPatients(sortedCandidates, approach), ...strideIntoArea(sortedCandidates, approach),
    ...strideIntoMelee(sortedCandidates, approach, standOffRange, meleeReach), ...approach];
  // A turn-start quickening (no quickened action yet, nothing spent this turn) widens the budget once it is planned.
  // Restrained, it can't be a manipulate action (Clockwork Celerity is): Escape comes first, and by then the turn has begun.
  const quickeningAllowed = budget.quickenedActions > 0 || budget.spent > 0 || reservedSteps.length ? null
    : sortedCandidates
      .filter((candidate) => !(requiresEscape && (candidate?.traits ?? []).map(normalizeSlug).includes("manipulate")))
      .map((candidate) => plannedQuickeningAllowed(context, candidate)).find(Boolean) ?? null;
  const quickenedContext = quickeningAllowed ? { ...context, quickenedAllowed: quickeningAllowed } : context;
  const rescorer = createPlanRescorer(context, initialPlanState);
  const rescore = rescorer.rescore;
  const simulation = { rescorer, initialState: initialPlanState };

  const plans = [];
  const areaHitCache = new Map();
  const seenPlans = new Set();
  const attackPathAvailable = hasAttackPathAvailable(initialProjectedContext, sortedCandidates);
  const intoTheFrayFree = intoTheFrayAvailable(context);
  // Every reload weapon starts loaded: a reload before anything has fired loads a loaded gun.
  const reloadWeaponsLoaded = eligibleCandidates.some((candidate) => candidate?.source === "strike" && candidate?.startsLoaded === true)
    && !eligibleCandidates.some((candidate) => candidate?.startsUnloaded === true);

  const mainSearch = createSearch(MAX_SEARCH_STATES);
  const outcomeMode = planScoringMode(context) === "outcome";
  const rangedStrike = sortedCandidates.find((candidate) => candidate?.source === "strike" && candidate?.isRanged === true) ?? null;
  // Wall-aware squares a move from here can end on (canvas only), per search.
  const reachableCache = new Map();
  // A movement action's chosen square, per action and starting square.
  const destinationCache = new Map();
  function reachableFrom(projected, feet) {
    const origin = projected?.token?.center;
    if (!origin || !globalThis.canvas?.grid) return [];
    const key = [origin.x, origin.y, feet].join("|");
    if (!reachableCache.has(key)) {
      const token = globalThis.canvas.tokens?.get?.(projected.token.id) ?? null;
      reachableCache.set(key, movementReachableCenters(origin, feet, movementGridMetrics(), token, projected));
    }
    return reachableCache.get(key);
  }
  const actorSpeed = (projected) => Number(projected?.profile?.speed ?? projected?.actor?.profile?.speed) || 25;

  function visit(startIndex, steps, normalCost, quickenedEligibleActions, freeSteps, usedActions, planState, targetPlans = plans, cap = MAX_PLANS, candidatePool = sortedCandidates, search = mainSearch, seen = seenPlans) {
    if (search.expanded >= search.maxStates) {
      search.limitHit = true;
      return;
    }
    search.expanded += 1;
    const stateKey = plannerStateKey({
      startIndex,
      normalCost,
      quickenedEligibleActions,
      freeSteps,
      usedActions,
      planState,
    });
    const stateValue = partialPlanValue(steps);
    const previousStateValue = search.bestByState.get(stateKey);
    if (previousStateValue !== undefined && previousStateValue >= stateValue) {
      search.pruned += 1;
      return;
    }
    search.bestByState.set(stateKey, stateValue);
    const projectedContext = projectContextFromPlanState(context, planState);

    if (
      steps.length
      && turnIntentPlanAllowed(context?.turnIntent, steps)
      && planReloadsAreUseful(steps)
      && planSpellshapesAreUseful(context, orderPlanSteps(steps))
      && planAttackRollSetupsAreUseful(orderPlanSteps(steps))
      && planAreasHitEnemies(context, orderPlanSteps(steps), reservedSteps, areaHitCache)
      // A planned quickening (an unstable Clockwork Celerity) is only worth it when it can be taken at turn start
      // and its extra action is spent.
      && (!steps.some((step) => plannedQuickeningAllowed(context, step)) || (quickeningAllowed && normalCost > budget.normalActions))
    ) {
      const key = steps.map(searchStepKey).join("|");
        if (!seen.has(key)) {
          seen.add(key);
        offerPlan(targetPlans, toPlan(context, [...steps], sortedCandidates, budget, resolvedTactic, simulation), cap, budget);
      }
    }

    for (let index = startIndex; index < candidatePool.length; index += 1) {
      const candidate = candidatePool[index];
      const prerequisiteSteps = steps.length || !planState.lastStep ? steps : [planState.lastStep];
      // An approach candidate is only legal once an earlier move has brought its target in range;
      // check that cheaply before paying for a re-score.
      // Reach Spell right before an out-of-range spell can bring it in range without moving.
      // A Reach Spell already in the draft (filling the rest of the turn) boosts the next spell too.
      const lastStep = steps.at(-1) ?? planState.lastStep;
      const boosted = candidate.needsApproach && isSpellAction(candidate) && lastStep?.activityProfile?.rangeBuff === true
        ? withReachSpellRange(candidate) : null;
      const boostReaches = Boolean(boosted && approachReaches(projectedContext, boosted));
      const mover = candidate.needsApproach ? (boostReaches ? lastStep : steps.findLast(isMovementStep)) : null;
      if (candidate.needsApproach && !boostReaches && (!mover || !approachReaches(projectedContext, candidate))) continue;
      let linkedCandidate;
      if (boostReaches) {
        const scored = scoreCandidate({ ...projectedContext, skipNativePreflight: true }, { ...boosted, reason: undefined, reasons: undefined });
        if (!(scored.score > HARD_BLOCK_SCORE)) continue;
        linkedCandidate = { ...scored, needsApproach: true, rangeBoostedFrom: boosted.rangeBoostedFrom };
      } else {
        const inherited = inheritPlannedTarget(projectedContext, aimAtMoveTarget(projectedContext, candidate, mover), prerequisiteSteps);
        // Re-score against the board the earlier steps leave behind; the re-score already accounts
        // for conditions those steps applied, so the conditional-bonus adjustment is for the rest.
        const rescored = rescore(projectedContext, planState, inherited);
        if (!rescored) continue;
        linkedCandidate = rescored === inherited ? withProjectedConditionalBonuses(projectedContext, inherited) : rescored;
      }
      if (candidate.needsApproach) {
        if (!approachReaches(projectedContext, linkedCandidate)) continue;
        // An area attack re-aimed after moving must actually catch someone.
        if (linkedCandidate.targetingProfile?.area === true && linkedCandidate.activityProfile?.areaHitCount === 0) continue;
        // Name whoever the swarm ends up on, not the far-off target it was first scored against.
        const underneath = linkedCandidate.activityProfile?.inOwnSpace === true
          ? contextEnemies(projectedContext).find((enemy) => Number(enemy?.distance) <= 0) : null;
        const reference = underneath ? { id: underneath.id, name: underneath.name, type: "enemy" } : null;
        linkedCandidate = {
          ...linkedCandidate,
          ...(reference ? { suggestedTarget: reference, preferredTarget: reference } : {}),
          activityProfile: { ...(linkedCandidate.activityProfile ?? {}), requiresProjectedAfterKey: actionKey(mover) },
        };
      }
      // In reach only because an earlier step moved us (a Knockdown after Stride -> Jaws): it must
      // stay after that move when the plan is put in execution order.
      if (!candidate.needsApproach && !linkedCandidate.activityProfile?.requiresProjectedAfterKey && !linkedCandidate.activityProfile?.orderAfterKey) {
        const moved = steps.findLast(isMovementStep);
        if (moved && (linkedCandidate.targetingProfile?.enemy === true || isAttackAction(linkedCandidate))) {
          // Attacks without a listed range need melee reach; anything else needs only its own range
          // (Exploit Vulnerability has none, so it may still lead the plan before the move).
          const ownRange = Number(linkedCandidate.targetingProfile?.maxRange ?? linkedCandidate.range?.max);
          const range = currentAttackRange(linkedCandidate)
            ?? (isAttackAction(linkedCandidate) ? (Number(context.profile?.reach ?? context.profile?.meleeReach) || 5)
              : (ownRange > 0 ? ownRange : Infinity));
          const now = Number(projectedTargetOf(projectedContext, linkedCandidate)?.distance);
          const before = Number(projectedTargetOf(context, linkedCandidate)?.distance);
          if (now <= range && before > range) {
            linkedCandidate = { ...linkedCandidate, activityProfile: { ...(linkedCandidate.activityProfile ?? {}), orderAfterKey: actionKey(moved) } };
          }
        }
      }
      // On a real canvas, a plain Stride/Step gets an actual destination square, so distances to
      // every creature, danger and next-turn readiness use real geometry (and the draft step
      // arrives with it preset).
      // A Stride into an area attack's range ends where that area catches the most enemies.
      if (linkedCandidate.intoAreaFor && !linkedCandidate.destination && projectedContext.token?.center && globalThis.canvas?.grid) {
        const from = projectedContext.token.center;
        const areaKey = ["area", actionKey(linkedCandidate.intoAreaFor), from.x, from.y].join("|");
        if (!destinationCache.has(areaKey)) {
          const enemyValues = contextEnemies(projectedContext);
          const allyValues = contextAllies(projectedContext);
          const squares = reachableFrom(projectedContext, actorSpeed(projectedContext));
          // Cheap bound: enemies whose square lies within the area's reach from there.
          const gridSize = Number(globalThis.canvas.grid.size) || 100;
          const gridFeet = Number(globalThis.canvas.scene?.grid?.distance) || 5;
          const areaReach = (Number(maxRange(linkedCandidate.intoAreaFor)) || 0) + (Number(linkedCandidate.intoAreaFor.targetingProfile?.distance) || 0) + gridFeet;
          const centers = enemyValues.map((enemy) => enemy.center ?? enemy.token?.center).filter(Boolean);
          // Ties: nearer the enemies' middle (a cone or burst from there spreads over the group).
          const middle = centers.length ? { x: centers.reduce((sum, center) => sum + center.x, 0) / centers.length, y: centers.reduce((sum, center) => sum + center.y, 0) / centers.length } : null;
          const estimate = (square) => {
            const inReach = centers.filter((center) => Math.hypot(center.x - square.x, center.y - square.y) / gridSize * gridFeet <= areaReach).length;
            if (!inReach || !middle) return inReach;
            const fromMiddle = Math.hypot(middle.x - square.x, middle.y - square.y) / gridSize * gridFeet;
            return inReach + 0.5 * (1 - Math.min(1, fromMiddle / 200));
          };
          destinationCache.set(areaKey, bestAreaSquare(squares, (square) => scoredAreaPlacement(linkedCandidate.intoAreaFor,
            { ...projectedContext, token: { ...projectedContext.token, center: { x: square.x, y: square.y } } },
            { enemyValues, allyValues, maxCastRange: maxRange(linkedCandidate.intoAreaFor) }), { estimate }));
        }
        const square = destinationCache.get(areaKey);
        if (square) linkedCandidate = { ...linkedCandidate, destination: { x: square.x, y: square.y }, plannedDestination: true };
      }
      if (isPlainMovement(linkedCandidate) && !linkedCandidate.destination && projectedContext.token?.center) {
        const target = projectedTargetOf(projectedContext, linkedCandidate);
        const step = /(?:^|-)step$/.test(normalizeSlug(linkedCandidate.slug ?? linkedCandidate.id));
        const speed = Number(projectedContext.profile?.speed ?? projectedContext.actor?.profile?.speed) || 25;
        // A swarm attacks the creatures in its own space: it Strides onto them, not next to them.
        const reach = isSwarmContext(projectedContext) ? 0
          : Number(linkedCandidate.activityProfile?.approachReach) > 0 ? Number(linkedCandidate.activityProfile.approachReach)
          : standOffRange && !contextAllies(projectedContext).includes(target) ? standOffRange
            : Number(projectedContext.profile?.reach ?? projectedContext.profile?.meleeReach) || 5;
        const destination = target ? cachedMoveDestination(projectedContext, target, step ? 5 : speed, reach) : null;
        if (destination) linkedCandidate = { ...linkedCandidate, destination: { x: destination.x, y: destination.y }, plannedDestination: true };
      }
      // Outcome scoring: an action that moves as part of it gets a chosen end square.
      if (outcomeMode && includesMovement(linkedCandidate) && !linkedCandidate.destination && projectedContext.token?.center) {
        const from = projectedContext.token.center;
        const destinationKey = [actionKey(linkedCandidate), from.x, from.y].join("|");
        if (!destinationCache.has(destinationKey)) {
          destinationCache.set(destinationKey, movementActionDestination(projectedContext, linkedCandidate, { reachable: reachableFrom(projectedContext, actorSpeed(projectedContext)), rangedStep: rangedStrike }));
        }
        const destination = destinationCache.get(destinationKey);
        if (destination) linkedCandidate = { ...linkedCandidate, destination: { x: destination.x, y: destination.y }, plannedDestination: true };
      }
      // An end-square variant was measured from the turn's starting square.
      if (linkedCandidate.endSquareOrigin) {
        const at = projectedContext.token?.center;
        if (!at || at.x !== linkedCandidate.endSquareOrigin.x || at.y !== linkedCandidate.endSquareOrigin.y) continue;
      }
      if (entityHasAnyCondition(projectedContext.profile ?? projectedContext.actor?.profile, ["restrained"]) && linkedCandidate.slug !== "escape") continue;
      if (!readMovementAvailability(projectedContext, linkedCandidate).available) continue;
      const key = actionKey(candidate);
      const attackAction = isAttackAction(linkedCandidate);
      const strikeAction = isStrikeAction(linkedCandidate);
      const currentUses = usedActions.get(key) ?? 0;
      const repeatableAction = isRepeatablePlanningAction(projectedContext, linkedCandidate, attackPathAvailable);
      if (currentUses > 0 && !repeatableAction) continue;
      // The same feat or action reached through a composite ("Stride -> Flurry of Blows") is still one
      // use of it: Flurry of Blows twice in a turn is not allowed either way.
      const abilityKey = !repeatableAction && ["action", "feat"].includes(linkedCandidate.item?.type) && linkedCandidate.item?.id
        ? `item:${linkedCandidate.item.id}` : null;
      if (abilityKey && usedActions.has(abilityKey)) continue;
      if (currentUses >= 3) continue;
      if (strikeAction && planState.strikeCount >= MAX_STRIKE_STEPS) continue;
      // Press: only once the turn already has a multiple attack penalty.
      if (isPressAction(linkedCandidate) && !(planState.attackCount > 0)) continue;
      if (!projectedFollowUpSatisfied(context, linkedCandidate, steps)) continue;
      if (!previousActionSatisfied(projectedContext, linkedCandidate, prerequisiteSteps)) continue;
      if (!targetConditionSatisfied(projectedContext, linkedCandidate, steps)) continue;
      if (!kineticGateSatisfied(projectedContext, linkedCandidate, [...reservedSteps, ...steps])) continue;
      if (!selfStateSatisfied(projectedContext, linkedCandidate, [...reservedSteps, ...steps])) continue;
      if (redundantReload(linkedCandidate, [...reservedSteps, ...steps], reloadWeaponsLoaded)) continue;
      // A melee+ranged pair with the gun empty pays for its own Reload first; other held-gun shots wait for one.
      const mixedPairNeedsReload = linkedCandidate?.activityProfile?.mixedStrikePair === true
        && firesEmptyHeldGun(linkedCandidate, [...reservedSteps, ...steps], reloadWeaponsLoaded);
      if (!mixedPairNeedsReload && firesEmptyHeldGun(linkedCandidate, [...reservedSteps, ...steps], reloadWeaponsLoaded)) continue;
      if (redundantDraw(linkedCandidate, [...reservedSteps, ...steps])) continue;
      if (hasPlanConflict(projectedContext, linkedCandidate, steps, attackPathAvailable)) continue;
      const nextPlanState = advancePlanState(context, planState, linkedCandidate);
      if (!nextPlanState.resourceLegal) continue;

      const npcReloadRequired = strikeAction && npcWeaponNeedsReloadAfterSteps(
        planningActor,
        linkedCandidate,
        [...reservedSteps, ...steps],
      );
      const firesWeapon = strikeAction || linkedCandidate?.activityProfile?.includesStrike === true;
      // Unloaded at turn start (PF2e ammunition tracking): the first shot needs its Reload too,
      // unless an explicit Reload of this weapon already came earlier in the plan.
      const firstShotUnloaded = firesWeapon && linkedCandidate?.startsUnloaded === true && currentUses === 0
        && !weaponFiredEarlier(linkedCandidate, [...reservedSteps, ...steps])
        && ![...reservedSteps, ...steps].some((step) => step?.executable === "reload-weapon" && strikeWeaponKey(step) === strikeWeaponKey(linkedCandidate));
      const repeatReloadCost = mixedPairNeedsReload ? (Number(linkedCandidate.activityProfile.pairedReload) || 1) : firesWeapon && !reloadedSinceLastShot(linkedCandidate, [...reservedSteps, ...steps])
        && (currentUses > 0 || npcReloadRequired || firstShotUnloaded || weaponFiredEarlier(linkedCandidate, [...reservedSteps, ...steps]))
        ? (Number(reloadCost(linkedCandidate)) > 0 ? reloadCost(linkedCandidate) : firstShotUnloaded ? 1 : 0) : 0;
      // A thrown weapon or bomb leaves your hand: throwing again needs another one drawn first.
      const redrawCost = firesWeapon && repeatReloadCost === 0 && isThrownOrBombStrike(linkedCandidate)
        && (currentUses > 0 || weaponFiredEarlier(linkedCandidate, [...reservedSteps, ...steps])) ? 1 : 0;
      // Into the Fray (Drifter): the first action of the first turn may be a free Stride toward a foe.
      const frayStride = intoTheFrayFree && !reservedSteps.length && !steps.length && linkedCandidate?.slug === "stride"
        && Number(linkedCandidate.actionCost) === 1 && String(linkedCandidate?.suggestedTarget?.type ?? "enemy") !== "ally";
      // Channel Elements: "as a part of this action, you can use a 1-action Elemental Blast or a
      // 1-action stance impulse". The matching step right after it is part of that one action.
      const previousStep = [...reservedSteps, ...steps].at(-1);
      const folded = !frayStride && repeatReloadCost === 0 && redrawCost === 0 && foldsIntoPrevious(previousStep, linkedCandidate);
      const candidateActionCost = frayStride || folded ? 0 : Number(linkedCandidate.actionCost) + repeatReloadCost + redrawCost;

      let nextNormalCost = normalCost + candidateActionCost;
      const nextQuickenedEligibleActions = quickenedEligibleActions + (folded ? 0 : quickenedCapacity(candidate, repeatReloadCost, quickenedContext));
      const plannedQuickened = quickeningAllowed
        && [...steps, linkedCandidate].some((step) => plannedQuickeningAllowed(context, step)) ? 1 : 0;
      const quickenedApplied = Math.min(
        budget.quickenedActions + plannedQuickened,
        nextQuickenedEligibleActions,
        Math.max(0, nextNormalCost - budget.normalActions),
      );
      const nextFreeSteps = freeSteps + (candidateActionCost === 0 && !folded ? 1 : 0);
      if (
        nextNormalCost - quickenedApplied > budget.normalActions
        || nextFreeSteps > MAX_FREE_STEPS
      ) {
        continue;
      }

      const penalty = mapPenalty(linkedCandidate, planState.attackCount);
      const projectedVolley = attackAction ? projectedVolleyPenalty(linkedCandidate, steps) : 0;
      const plannedCandidate = attackAction
        ? {
          ...linkedCandidate,
          id: currentUses > 0 ? `${linkedCandidate.id ?? key}-map-${currentUses}` : linkedCandidate.id,
          name: repeatReloadCost > 0 ? `Reload -> ${linkedCandidate.name}`
            : redrawCost > 0 ? t("Plan.DrawThen", "Draw -> {name}", { name: linkedCandidate.name }) : linkedCandidate.name,
          ...(redrawCost > 0 ? { redrawCost } : {}),
          actionCost: candidateActionCost,
          ...(folded ? { foldedInto: actionKey(previousStep) } : {}),
          reloadCost: repeatReloadCost,
          activityProfile: repeatReloadCost > 0
            ? {
              ...(linkedCandidate.activityProfile ?? {}),
              reloadBeforeStrike: true,
              reloadCost: repeatReloadCost,
            }
            : linkedCandidate.activityProfile,
          mapPenalty: penalty,
          attackIndex: planState.attackCount + 1,
          mapBase: {
            score: linkedCandidate.score - projectedVolley,
            reason: linkedCandidate.reason ?? "",
            reload: repeatReloadCost > 0 ? t("Plan.ReloadsBeforeFiring", "Reloads before firing {name}.", { name: linkedCandidate.name }) : "",
            volley: projectedVolley > 0 ? t("Plan.VolleyMoved", "Volley -2 when fired from the moved-in position.") : "",
          },
          score: linkedCandidate.score - stepMapScoreCost(linkedCandidate, linkedCandidate.score, planState.attackCount) - projectedVolley,
          reason: [
            repeatReloadCost > 0 ? t("Plan.ReloadsBeforeFiring", "Reloads before firing {name}.", { name: linkedCandidate.name }) : "",
            penalty > 0 ? t("Plan.MapPenalty", "{reason} MAP -{penalty}.", { reason: linkedCandidate.reason ?? "", penalty }).trim() : linkedCandidate.reason,
            projectedVolley > 0 ? t("Plan.VolleyMoved", "Volley -2 when fired from the moved-in position.") : "",
          ].filter(Boolean).join(" "),
        }
        : frayStride
          ? { ...linkedCandidate, actionCost: 0, intoTheFray: true, name: t("Plan.IntoTheFrayStride", "Into the Fray: Stride"), reason: t("Plan.IntoTheFrayReason", "Into the Fray: a free Stride toward a foe on the first turn.") }
          : folded
            ? { ...linkedCandidate, actionCost: 0, foldedInto: actionKey(previousStep) }
            : linkedCandidate;

      usedActions.set(key, currentUses + 1);
      if (abilityKey) usedActions.set(abilityKey, 1);
      steps.push(plannedCandidate);
      const nextStartIndex = linkedCandidate.slug === "escape" || frayStride || folded || (requiresPreviousAction(linkedCandidate) && candidateActionCost === 0)
        ? 0
        : repeatableAction ? index : index + 1;
      visit(
        nextStartIndex,
        steps,
        nextNormalCost,
        nextQuickenedEligibleActions,
        nextFreeSteps,
        usedActions,
        nextPlanState,
        targetPlans,
        cap,
        candidatePool,
        search,
        seen,
      );
      steps.pop();
      if (currentUses) usedActions.set(key, currentUses);
      else usedActions.delete(key);
      if (abilityKey) usedActions.delete(abilityKey);
    }
  }

  // Steps the player already chose count as used: filling in around a hand-picked Raise a Shield
  // (or any once-a-turn action) must not add the same action again.
  const reservedUses = new Map();
  for (const step of reservedSteps) {
    const key = step ? actionKey(step) : null;
    if (key) reservedUses.set(key, (reservedUses.get(key) ?? 0) + 1);
  }

  visit(0, [], 0, 0, 0, new Map(reservedUses), initialPlanState);

  // Outcome scoring: after today's search, try other targets and area placements while the state
  // budget lasts (the main search's plans are kept, so no turn plans worse than before).
  let widenedStates = null;
  // Plain moves to chosen end squares (reach, first increment, flank, out of reach).
  function endSquareVariants() {
    const origin = initialProjectedContext?.token?.center;
    if (!origin) return [];
    const reach = Number(initialProjectedContext.profile?.reach ?? initialProjectedContext.profile?.meleeReach) || 5;
    return sortedCandidates.filter((candidate) => isPlainMovement(candidate) && !candidate.destination).slice(0, 2).flatMap((candidate) => {
      const target = projectedTargetOf(initialProjectedContext, candidate);
      if (!target) return [];
      const step = /(?:^|-)step$/.test(normalizeSlug(candidate.slug ?? candidate.id));
      const squares = candidateEndSquares(initialProjectedContext, rangedStrike ?? candidate, target, { reach, reachable: reachableFrom(initialProjectedContext, step ? 5 : actorSpeed(initialProjectedContext)) });
      return squares.map((square) => ({ ...candidate, destination: { x: square.x, y: square.y }, plannedDestination: true, endSquareKind: square.kind, endSquareOrigin: { x: origin.x, y: origin.y } }));
    });
  }
  if (outcomeMode) {
    widenedStates = 0;
    const variants = [...targetVariants(initialProjectedContext ?? context, sortedCandidates), ...placementVariants(sortedCandidates), ...endSquareVariants()];
    const states = widenedStateBudget(mainSearch.expanded);
    if (variants.length && states > 0) {
      const widenSearch = createSearch(states);
      visit(0, [], 0, 0, 0, new Map(reservedUses), initialPlanState, plans, MAX_PLANS, [...variants, ...sortedCandidates], widenSearch, new Set());
      widenedStates = widenSearch.expanded;
    }
  }

  // Two ways a fully legal candidate can end up in zero generated plans, both silently, no matter
  // how many alt-plan cycle slots exist:
  // 1. It's in sortedCandidates, but the DFS above enumerates combinations in score-sorted order
  //    and stops at MAX_PLANS — a candidate pool near the cap can exhaust MAX_PLANS via
  //    combinations of the top-ranked few before ever trying a lower-ranked one.
  // 2. It never made it into sortedCandidates at all — selectPlanningCandidates narrows to
  //    MAX_CANDIDATES (12) before the DFS runs, and a candidate outside the top 12 only gets in
  //    via a "one per category" diversity slot, which a higher-ranked same-category candidate
  //    (e.g. another spell) can already claim.
  // Run a bounded coverage search with each still-uncovered candidate promoted to the front, so
  // every available action remains reachable in a complete legal turn somewhere in the cycle.
  const coveredKeys = new Set(plans.flatMap((plan) => plan.steps.map(actionKey)));
  function backfillCoverage(pool) {
    for (let index = 0; index < pool.length; index += 1) {
      const candidate = pool[index];
      const key = actionKey(candidate);
      if (coveredKeys.has(key)) continue;
      // A negative score means the scoring engine has flagged this as actively bad standalone (the
      // canonical case: a bare Stride/Step with nothing to chain into — see CombaterPanel.js's
      // isRedundantAutoFillMove, which strips exactly this shape back out when a plan is applied to
      // the draft). Backfilling it produced a "valid" 1-step plan that immediately reduced to zero
      // steps once applied, showing an empty draft. Only backfill candidates worth showing at all.
      if (Number(candidate.score) < 0) continue;
      const coverageAttempt = [];
      const coveragePool = [candidate, ...pool.filter((entry) => entry !== candidate)];
      const coverageSearch = createSearch(MAX_COVERAGE_SEARCH_STATES);
      visit(
        0,
        [],
        0,
        0,
        0,
        new Map(reservedUses),
        initialPlanState,
        coverageAttempt,
        MAX_COVERAGE_PLANS,
        coveragePool,
        coverageSearch,
        new Set(),
      );
      const coveragePlan = coverageAttempt
        .filter((plan) => plan.steps.some((step) => actionKey(step) === key))
        .toSorted((left, right) => comparePlanQuality(left, right, budget))[0];
      if (coveragePlan?.steps.some((step) => actionKey(step) === key)) {
        plans.push(coveragePlan);
        coveredKeys.add(key);
      }
    }
  }
  if (includeCoverage) {
    backfillCoverage(sortedCandidates);
    backfillCoverage(eligibleCandidates);
  }

  if (!plans.length) return [emptyPlan(context)];

  const sortedPlans = dedupePlans(plans.toSorted((left, right) => comparePlanQuality(left, right, budget)));
  const diagnostics = {
    eligibleCandidates: eligibleCandidates.length,
    searchedCandidates: sortedCandidates.length,
    statesExpanded: mainSearch.expanded + (widenedStates ?? 0),
    widenedStates,
    statesPruned: mainSearch.pruned,
    searchLimitHit: mainSearch.limitHit,
    planCap: MAX_PLANS,
  };
  for (const plan of sortedPlans) plan.searchDiagnostics = diagnostics;
  return diversifyPlanOrder(sortedPlans, budget);
}

export function bestTurnPlan(context, candidates) {
  return buildTurnPlans(context, candidates)[0] ?? emptyPlan(context);
}
