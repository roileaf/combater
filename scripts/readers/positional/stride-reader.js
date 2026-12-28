import { slugify } from "../../engine/action/text.js";
import { canAttackTarget, contextEnemies, contextTargets } from "../../engine/target-pool.js";
import {
  bestReachableAttackCenter,
  canMoveIntoReach,
  readyStrikeCanReach,
} from "../action/reach.js";
import { t } from "../../i18n.js";
import { interestValue, judgesByFight } from "../../rules/npc-targeting.js";
import {
  canStandBeforeMovement,
  contextProfile,
  meleeReach,
  movementBlockingCondition,
  movementRange,
} from "../action/reader-helpers.js";
import { candidateAverageDamage, countedStrikeReach, isRangedStrike, strikeMeleeReach } from "./tactic-helpers.js";

function strideStrikePlan(context, profile, strike, readyStrikes, maxStrides = 2, canStep = false) {
  const reach = strikeMeleeReach(strike);
  const speed = movementRange(profile);
  const oneStride = speed + reach;
  const twoStrides = speed * 2 + reach;
  // Only a Strike of the same kind makes the approach redundant: a pistol that already reaches the
  // target says nothing about whether the rapier needs a Stride first.
  const ranged = isRangedStrike(strike);
  const sameKindStrikes = readyStrikes.filter((ready) => isRangedStrike(ready) === ranged);
  const slack = diagonalReachSlack(reach);
  const approach = (target) => {
    const distance = target?.distance ?? Infinity;
    if (readyStrikeCanReach(sameKindStrikes, target)) return null;
    if (canStep && distance <= reach + 5 + slack) {
      const attackCenter = bestReachableAttackCenter(context, target, 5, reach);
      if (attackCenter) return { target, strides: 1, movement: "step", attackCenter };
      if (distance <= reach + 5 && canMoveIntoReach(context, target, 5, reach)) return { target, strides: 1, movement: "step" };
    }
    if (maxStrides >= 1 && distance <= oneStride + slack) {
      const attackCenter = bestReachableAttackCenter(context, target, speed, reach);
      if (attackCenter) return { target, strides: 1, attackCenter };
      if (distance <= oneStride && canMoveIntoReach(context, target, speed, reach)) return { target, strides: 1 };
    }
    if (maxStrides >= 2 && distance <= twoStrides + slack) {
      const attackCenter = bestReachableAttackCenter(context, target, speed * 2, reach);
      if (attackCenter) return { target, strides: 2, attackCenter };
      if (distance <= twoStrides && canMoveIntoReach(context, target, speed * 2, reach)) return { target, strides: 2 };
    }
    return null;
  };
  // Enemies arrive in canvas order; the target that is cheapest to reach wins (a Step beats a
  // Stride, one Stride beats two), then the user's own target, then the nearest.
  const targets = [...contextTargets(context), ...contextEnemies(context)].filter(canAttackTarget);
  const userTargets = new Set(contextTargets(context).map((target) => target?.id ?? target?.name));
  // Every reachable target gets a plan (cheapest first); scoring then picks between them with the
  // full target ranking (focus fire, wounded enemies), not canvas order.
  const ranked = targets
    .map((target, order) => ({ plan: approach(target), order }))
    .filter((entry) => entry.plan)
    .toSorted((left, right) => approachCost(left.plan) - approachCost(right.plan)
      || Number(!userTargets.has(left.plan.target?.id ?? left.plan.target?.name)) - Number(!userTargets.has(right.plan.target?.id ?? right.plan.target?.name))
      || (left.plan.target?.distance ?? Infinity) - (right.plan.target?.distance ?? Infinity)
      || left.order - right.order)
    .map((entry) => entry.plan);
  // A foe this turn's Strikes can drop is worth the walk even past the three cheapest approaches.
  const kept = ranked.slice(0, MAX_COMPOSITE_TARGETS);
  const finisher = ranked.slice(MAX_COMPOSITE_TARGETS).find((plan) => droppableThisTurn(strike, plan));
  const plans = finisher ? [...kept, finisher] : kept;
  // So is the foe an NPC most wants.
  const wanted = judgesByFight(context) ? mostWanted(context, ranked) : null;
  return wanted && !plans.includes(wanted) ? [...plans, wanted] : plans;
}

function mostWanted(context, plans) {
  return plans.toSorted((left, right) => interestValue(context, right.target) - interestValue(context, left.target))[0] ?? null;
}

const MAX_COMPOSITE_TARGETS = 3;

// A reach weapon's target distance counts diagonals from the actor's square, but after a move the
// count restarts: a foe one diagonal past Speed + reach may still be in reach after the move. Only
// the grid check (an attack square found) may accept a target in that band.
function diagonalReachSlack(reach) {
  return reach >= 10 ? 5 : 0;
}

// The approach's Strike plus one Strike per action left this turn, at average damage, drop the
// target's known remaining HP.
function droppableThisTurn(strike, plan) {
  const left = Number(plan.target?.hpValue);
  const damage = candidateAverageDamage(strike);
  if (!Number.isFinite(left) || left <= 0 || !(damage > 0)) return false;
  const hits = 1 + Math.max(0, 2 - plan.strides);
  return damage * hits >= left;
}

function approachCost(plan) {
  return plan.strides * 2 - (plan.movement === "step" ? 1 : 0);
}

export function readStrideStrikeActivities(context, readyStrikes) {
  const profile = contextProfile(context);
  const standFirst = canStandBeforeMovement(profile);
  // After Standing, a Step is legal again (and avoids the Reactive Strike a Stride would draw).
  const stepAllowed = standFirst || !movementBlockingCondition(profile, { slug: "step" });
  if (!standFirst && movementBlockingCondition(profile, { slug: "stride" }) && !stepAllowed) return [];

  // One composite per target: the cheapest approach, then the hardest-hitting weapon -- not
  // whichever Strike PF2e happens to list first (Fist before Greatsword).
  const ranked = [...readyStrikes].toSorted((left, right) => candidateAverageDamage(right) - candidateAverageDamage(left));
  const seenTargets = new Map();
  const composites = ranked.flatMap((strike) => {
    const reach = strikeMeleeReach(strike);
    const plans = strideStrikePlan(
      context,
      profile,
      strike,
      readyStrikes,
      standFirst ? 1 : 2,
      stepAllowed && !isRangedStrike(strike),
    );
    return plans.flatMap((plan) => {
    const { target, strides, movement = "stride", attackCenter } = plan;
    const actionCost = strides + 1 + (standFirst ? 1 : 0);
    if (actionCost > 3) return [];

    const key = target.id ?? target.name;
    if (seenTargets.has(key) && seenTargets.get(key) <= actionCost) return [];
    seenTargets.set(key, actionCost);

    const slug = slugify(strike.name ?? strike.slug ?? "strike");
    const movePrefix = `${standFirst ? t("Action.StandArrow", "Stand -> ") : ""}${movement === "step" ? t("Action.StepArrow", "Step -> ") : t("Action.StrideArrow", "Stride -> ").repeat(strides)}`;
    return [{
      // One per target (the first keeps the plain id, so existing drafts still resolve).
      id: `${standFirst ? "stand-" : ""}${movement}-strike-${strike.id ?? slug}${plans.indexOf(plan) > 0 ? `-${slugify(String(target.id ?? target.name))}` : ""}`,
      name: `${movePrefix}${strike.name}`,
      slug: `${standFirst ? "stand-" : ""}${movement}-strike-${slug}`,
      actionCost,
      actionType: "action",
      source: "system-inferred",
      confidence: "medium",
      executable: "open-item",
      detected: true,
      available: true,
      item: strike.item ?? null,
      traits: strike.traits,
      averageDamage: candidateAverageDamage(strike) || null,
      damageProfile: strike.damageProfile ?? null,
      // An empty reload weapon: the planner charges its Reload before this shot.
      ...(strike.startsUnloaded ? { startsUnloaded: true } : {}),
      preferredTarget: target,
      role: "mobility-attack",
      activityProfile: {
        includes: [...(standFirst ? ["stand"] : []), ...Array(strides).fill(movement), "strike"],
        includesStrike: true,
        removesCondition: standFirst ? "prone" : null,
        strideCount: strides,
        ...(movement === "step" ? { fixedDistance: 5, safeMovement: true } : {}),
        strikeReach: reach,
        attackCenter,
      },
      targetingProfile: {
        enemy: true,
        reachAfterMove: true,
        preferredTargetId: target.id ?? null,
        preferredTargetName: target.name ?? null,
      },
      attackTrait: true,
      setupFor: [],
      reasons: [standFirst
        ? t("Reason.StandStrideStrike", "Stand, Stride into reach, and Strike {target}.", { target: target.name })
        : strides > 1
          ? t("Reason.StrideTwiceStrike", "Stride twice into reach and Strike {target}.", { target: target.name })
          : t("Reason.StrideStrike", "Stride into reach and Strike {target}.", { target: target.name })],
    }];
    });
  });
  // A cheaper approach found later (by a lower-damage weapon) replaces the costlier one for that target.
  return composites.filter((action) => seenTargets.get(action.preferredTarget?.id ?? action.preferredTarget?.name) === action.actionCost)
    .filter((action, index, list) => list.findIndex((other) =>
      (other.preferredTarget?.id ?? other.preferredTarget?.name) === (action.preferredTarget?.id ?? action.preferredTarget?.name)) === index);
}

function strideMultiattackPlan(context, profile, reach, maxStrides, canStep = false, intrinsicStrides = 0) {
  const speed = movementRange(profile);
  const intrinsicMovement = speed * Math.max(0, Number(intrinsicStrides) || 0);
  const slack = diagonalReachSlack(reach);
  const pool = [...contextTargets(context), ...contextEnemies(context)].filter(canAttackTarget);
  // One composite per activity: an NPC walks to the foe it most wants, anyone else to the first in line.
  const targets = judgesByFight(context)
    ? pool.toSorted((left, right) => interestValue(context, right) - interestValue(context, left)) : pool;
  for (const target of targets) {
    const distance = target?.distance ?? Infinity;
    if (distance <= intrinsicMovement + reach) continue;
    if (canStep && distance <= intrinsicMovement + reach + 5 + slack) {
      const attackCenter = bestReachableAttackCenter(context, target, intrinsicMovement + 5, reach);
      if (attackCenter) return { target, strides: 1, movement: "step", attackCenter };
      if (distance <= intrinsicMovement + reach + 5 && canMoveIntoReach(context, target, intrinsicMovement + 5, reach)) return { target, strides: 1, movement: "step" };
    }
    if (maxStrides >= 1 && distance <= intrinsicMovement + speed + reach + slack) {
      const attackCenter = bestReachableAttackCenter(context, target, intrinsicMovement + speed, reach);
      if (attackCenter) return { target, strides: 1, attackCenter };
      if (distance <= intrinsicMovement + speed + reach && canMoveIntoReach(context, target, intrinsicMovement + speed, reach)) return { target, strides: 1 };
    }
    if (maxStrides >= 2 && distance <= intrinsicMovement + speed * 2 + reach + slack) {
      const attackCenter = bestReachableAttackCenter(context, target, intrinsicMovement + speed * 2, reach);
      if (attackCenter) return { target, strides: 2, attackCenter };
      if (distance <= intrinsicMovement + speed * 2 + reach && canMoveIntoReach(context, target, intrinsicMovement + speed * 2, reach)) return { target, strides: 2 };
    }
  }
  return null;
}

// A stationary activity that makes one melee Strike (Spellstrike), as its own profile says. A Step or
// Stride may bring it into the reach of the magus's own melee weapon.
function stationaryMeleeStrikeActivity(action) {
  const activity = action?.activityProfile ?? {};
  const includes = Array.isArray(activity.includes) ? activity.includes : [];
  if (activity.includesStrike !== true || activity.requiresBackingStrike || activity.inOwnSpace === true) return false;
  if (Number(activity.strideCount) > 0 || includes.includes("stride") || includes.includes("step")) return false;
  if (includes.filter((part) => part === "strike").length !== 1) return false;
  if (["reaction", "free"].includes(String(action?.actionType ?? "")) || action?.trigger) return false;
  if (Number(action?.range?.max) > 10 || Number(action?.targetingProfile?.maxRange) > 10) return false;
  // Spellstrike says so in its profile; its rules text: "Make a melee Strike" (AoN Actions ID 4260).
  return activity.spellstrike === true;
}

// The farthest a ready melee weapon reaches (a halberd 10 ft), else the actor's own reach.
function readyMeleeReach(readyStrikes, profile) {
  const reaches = (readyStrikes ?? [])
    .filter((strike) => strike?.available !== false && !isRangedStrike(strike))
    .map(strikeMeleeReach);
  return reaches.length ? Math.max(...reaches) : meleeReach(profile);
}

export function readStrideMultiattackActivities(context, generatedActivities, readyStrikes = []) {
  const profile = contextProfile(context);
  const standFirst = canStandBeforeMovement(profile);
  const canStep = !standFirst && !movementBlockingCondition(profile, { slug: "step" });
  if (!standFirst && movementBlockingCondition(profile, { slug: "stride" }) && !canStep) return [];

  const approachActivities = generatedActivities.filter((action) => {
    const includes = action.activityProfile?.includes ?? [];
    const stationaryMultiattack = includes.length > 0 && includes.every((part) => part === "strike");
    const intrinsicMoveAndStrike = action.activityProfile?.includesStrike === true
      && Number(action.activityProfile?.strideCount) > 0;
    // A ranged multiattack (Hunted Shot) never wants to walk into melee reach first.
    const rangedOnly = String(action.activityProfile?.backingStrikeFilter ?? "").startsWith("ranged");
    // Counted-Strike NPC activities (Chilling Combo "makes two fist Strikes", Draconic Frenzy) name no
    // backing Strike but walk in just the same.
    const countedStrikes = Number(action.activityProfile?.countedStrikes) >= 2 && action.activityProfile?.includesStrike === true;
    return action.available !== false
      && !rangedOnly
      && (((action.activityProfile?.requiresBackingStrike || countedStrikes) && (stationaryMultiattack || intrinsicMoveAndStrike))
        || stationaryMeleeStrikeActivity(action));
  });
  if (!approachActivities.length) return [];

  const actorReach = meleeReach(profile);
  const weaponReach = readyMeleeReach(readyStrikes, profile);
  return approachActivities.flatMap((action) => {
    // Flurry of Blows strikes with the fist it is backed by: a Black Belt's 10-ft profile reach comes
    // from its bo staff, and walking to 10 ft left the fists out of reach (the Flurry scored as nothing).
    const backing = action.activityProfile?.backingStrike
      ?? (action.activityProfile?.backingStrikeFilter === "unarmed"
        ? (readyStrikes ?? []).find((strike) => (strike?.traits ?? []).includes("unarmed") && !isRangedStrike(strike))
        : null);
    // Draconic Frenzy's two Claws need the Claw's 5 ft even when the Jaws reach 10.
    const reach = stationaryMeleeStrikeActivity(action) ? weaponReach
      : backing && !isRangedStrike(backing) ? strikeMeleeReach(backing)
        : countedStrikeReach(action, readyStrikes) ?? actorReach;
    const abilityCost = Number(action.actionCost);
    const standCost = standFirst ? 1 : 0;
    const maxPrecedingStrides = Math.max(0, 3 - abilityCost - standCost);
    if (!Number.isFinite(abilityCost) || maxPrecedingStrides < 1) return [];
    const intrinsicStrides = Math.max(0, Number(action.activityProfile?.strideCount) || 0);
    const plan = strideMultiattackPlan(
      context,
      profile,
      reach,
      maxPrecedingStrides,
      canStep,
      intrinsicStrides,
    );
    if (!plan) return [];
    const { target, strides, movement = "stride", attackCenter } = plan;
    const actionCost = strides + abilityCost + standCost;
    if (actionCost > 3) return [];

    const movePrefix = `${standFirst ? t("Action.StandArrow", "Stand -> ") : ""}${movement === "step" ? t("Action.StepArrow", "Step -> ") : t("Action.StrideArrow", "Stride -> ").repeat(strides)}`;
    return [{
      ...action,
      id: `${standFirst ? "stand-" : ""}${movement}-${action.id ?? action.slug}`,
      name: `${movePrefix}${action.name}`,
      slug: `${standFirst ? "stand-" : ""}${movement}-${action.slug}`,
      actionCost,
      source: "system-inferred",
      preferredTarget: target,
      role: "mobility-attack",
      activityProfile: {
        ...action.activityProfile,
        includes: [...(standFirst ? ["stand"] : []), ...Array(strides).fill(movement), ...action.activityProfile.includes],
        strideCount: intrinsicStrides + strides,
        ...(movement === "step" ? { fixedDistance: 5, safeMovement: true } : {}),
        strikeReach: reach,
        attackCenter,
        removesCondition: standFirst ? "prone" : null,
        precedingMoveAtomCount: strides + (standFirst ? 1 : 0),
        abilityActionCost: abilityCost,
        // The move ends in reach of its target: the Strike that follows is the stationary activity itself.
        ...(stationaryMeleeStrikeActivity(action) ? { movesIntoStrikeReach: true } : {}),
      },
      targetingProfile: {
        ...action.targetingProfile,
        enemy: true,
        reachAfterMove: true,
        preferredTargetId: target.id ?? null,
        preferredTargetName: target.name ?? null,
      },
      setupFor: [],
      reasons: [standFirst
        ? t("Reason.StandStrideMultiattack", "Stand, Stride into reach, and use {action} on {target}.", { action: action.name, target: target.name })
        : strides > 1
          ? t("Reason.StrideTwiceMultiattack", "Stride twice into reach and use {action} on {target}.", { action: action.name, target: target.name })
          : t("Reason.StrideMultiattack", "Stride into reach and use {action} on {target}.", { action: action.name, target: target.name })],
    }];
  });
}
