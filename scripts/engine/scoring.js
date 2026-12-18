import { canFreeHandForItem, needsGripRelease, releaseDropsWeapon } from "../rules/grip-release.js";
import { isDnd5e } from "../system.js";
import { scoreDnd5eAction } from "../systems/dnd5e/actions.js";
import { classTacticAdjustment } from "../rules/class-tactics.js";
import { canUseIntelCategory } from "../rules/intel-ledger.js";
import { npcTacticAdjustment } from "../rules/npc-tactics.js";
import { resolveTacticPersonality, tacticPersonalityAdjustment } from "../rules/tactic-personality.js";
import { resourceHorizonAdjustment } from "../rules/resource-horizon.js";
import { backingStrikeFilterByPreset, backingStrikeForAction, backingStrikesForAction, bestReadyStrikeFromOptions, mixedPairStrikesForAction } from "./backing-strike.js";
import { commanderTacticAdjustment } from "./scoring/commander.js";
import {
  actionTraitSlugs,
  canUseTargetDefenses,
  canUseTargetSave,
  isAreaAction,
  isAttackLikeAction,
  isMeleeStrikeFallback,
  isRangedStrike,
  isSpellAction,
  hpPercent,
  damageAverage,
  maxRange,
} from "./scoring/facts.js";
import {
  actionSkillDcSlug,
  ownSkillReliabilityScore,
  skillAutoFillRequirement,
  skillCheckScore,
} from "./scoring/skills.js";
import { spellTacticalAdjustment } from "./scoring/spells.js";
import { nativeRollContextPreflight } from "./scoring/roll-preflight.js";
import { nativeOutcomeRanking } from "./scoring/probability.js";
import { blockedCandidateResult, consumableNeedsHand, healingIsIdle, healingNotUrgent } from "./scoring/gates.js";
import {
  bestTargetForAction,
  targetChoiceGap,
  distinctTargetsFor,
  focusFireBonus,
  targetRankingReasons,
} from "./scoring/targets.js";
import {
  baseScore,
  defaultReason,
  includesStand,
  scoreRoleTactics,
  suggestedTargetFor,
} from "./scoring/tactics.js";
import { sanitizeScoredRecommendation } from "./recommendation-safety.js";
import { chainHopFeet, chainedFoes } from "./scoring/role-tactics.js";
import { canAttackTarget, contextEnemies, detectionState, targetReference } from "./target-pool.js";
import { inActionReach } from "./scoring/tactic-helpers.js";
import { actionCanReach } from "../readers/action/reach.js";
import { countedStrikeReach } from "../readers/positional/tactic-helpers.js";
import { t } from "../i18n.js";
import { GENERIC_ACTIONS } from "../catalog/generic-actions.js";
import { deterministicPreferenceAdjustment } from "../state/preference-profile.js";
import { SETTINGS, settingOrDefault } from "../settings.js";
import { HARD_BLOCK_SCORE, MAP_PENALTY_BY_ATTACK_INDEX, mapScoreCost } from "./scoring/weights.js";
import { W } from "./planner/weights.js";

// PF2e core rule: affecting a hidden creature (any attack roll or save-requiring effect) needs a
// DC 11 flat check first, independent of the attack roll or save itself. A flat check against DC
// 11 succeeds on a roll of 11 or higher — exactly half of a d20's outcomes.
const HIDDEN_TARGET_FLAT_CHECK_DISCOUNT = 0.5;
const PLAYER_INTEL_CATEGORIES = ["traits", "saves", "perception", "weaknesses", "resistances", "immunities"];

// Electric Arc and others aimed at "1 or 2 creatures": the nearest other enemies in range take
// the remaining targets, so Run hits as many as the spell allows.
function extraTargetsFor(context, action, suggestedTarget) {
  // Chain Lightning: the foes the chain is scored for hopping to, in hop order, are its targets too.
  const hop = suggestedTarget?.type === "enemy" ? chainHopFeet(action) : null;
  if (hop) {
    const first = contextEnemies(context).find((enemy) => String(enemy?.id ?? "") === String(suggestedTarget.id ?? ""));
    return first ? chainedFoes(context, first, hop).map((enemy) => targetReference(enemy, "enemy")) : [];
  }
  const maxTargets = Number(action?.targetingProfile?.maxTargets);
  if (!(maxTargets > 1) || suggestedTarget?.type !== "enemy") return [];
  const profile = context?.profile ?? context?.actor?.profile ?? {};
  const primary = String(suggestedTarget.id ?? "");
  return contextEnemies(context)
    .filter((enemy) => String(enemy?.id ?? "") !== primary && canAttackTarget(enemy) && inActionReach(profile, action, enemy))
    .toSorted((left, right) => (Number(left?.distance) || Infinity) - (Number(right?.distance) || Infinity))
    .slice(0, maxTargets - 1)
    .map((enemy) => targetReference(enemy, "enemy"));
}

function formulaAverage(formula) {
  let total = 0;
  for (const [, count, faces] of String(formula ?? "").matchAll(/(\d+)d(\d+)/g)) total += Number(count) * ((Number(faces) + 1) / 2);
  return total;
}

function spellRangeFeet(range, profile) {
  const text = String(range?.value ?? range ?? "").trim().toLowerCase();
  if (!text) return Infinity;
  if (text === "touch") return Number(profile?.reach) || 5;
  const feet = Number(text.match(/(\d+)\s*(?:feet|ft)/)?.[1]);
  return Number.isFinite(feet) ? feet : Infinity;
}

// Ignition and others offer variants at the same cost (a ranged attack, or a touch one with
// bigger dice). Cast the one that reaches the planned target and hits hardest, and say which.
function spellVariantFor(context, action, target) {
  const item = action?.item;
  if (item?.type !== "spell" || !target) return null;
  const actionCost = Number(action?.actionCost);
  const overlays = Array.from(item.overlays?.entries?.() ?? Object.entries(item.system?.overlays ?? {}))
    .filter(([, overlay]) => overlay?.overlayType === "override")
    .filter(([, overlay]) => {
      const time = parseInt(String(overlay?.system?.time?.value ?? ""), 10);
      return !Number.isFinite(time) || time === actionCost;
    });
  // Only variants doing what this action does: Heal's "vs. Living" heals and "vs. Undead" harms,
  // so they are two actions, not a range choice.
  const includes = action?.activityProfile?.includes ?? [];
  const wantsHealing = action?.role === "healing" || includes.includes("healing");
  const baseKinds = Object.values(item.system?.damage ?? {}).flatMap((damage) => damage?.kinds ?? []);
  const sameKind = overlays.filter(([, overlay]) => {
    const kinds = Object.values(overlay?.system?.damage ?? {}).flatMap((damage) => damage?.kinds ?? []);
    const effective = kinds.length ? kinds : baseKinds;
    return !effective.length || effective.includes(wantsHealing ? "healing" : "damage");
  });
  if (sameKind.length < 2) return null;
  overlays.splice(0, overlays.length, ...sameKind);
  const profile = context?.profile ?? context?.actor?.profile ?? {};
  const distance = Number(target.distance);
  const baseDamage = Object.values(item.system?.damage ?? {}).map((damage) => damage?.formula).join(" ");
  const options = overlays.map(([id, overlay]) => ({
    id,
    name: overlay?.name ?? null,
    sort: Number(overlay?.sort) || 0,
    reaches: !Number.isFinite(distance) || spellRangeFeet(overlay?.system?.range ?? item.system?.range, profile) >= distance,
    damage: formulaAverage(Object.values(overlay?.system?.damage ?? {}).map((damage) => damage?.formula).join(" ") || baseDamage),
  })).filter((option) => option.reaches);
  const best = options.toSorted((left, right) => right.damage - left.damage || left.sort - right.sort)[0];
  return best ? { id: best.id, name: best.name } : null;
}

function npcStrikeAttackBonus(action) {
  if (action?.source !== "strike" || action?.item?.type !== "melee") return null;
  return npcStrikeItemBonus(action);
}

function npcStrikeItemBonus(action) {
  if (action?.item?.type !== "melee") return null;
  const rawBonus = action.item.system?.bonus?.value;
  if (rawBonus === null || rawBonus === undefined || rawBonus === "") return null;
  const bonus = Number(rawBonus);
  return Number.isFinite(bonus) ? bonus : null;
}

// The Raise a Shield a Shielding Taunt includes, priced when no sibling list came with the scoring
// (an approach candidate re-scored after a Stride).
const PLAIN_RAISE_A_SHIELD = Object.freeze({ id: "raise-a-shield", slug: "raise-a-shield", name: "Raise a Shield", role: "defense", actionCost: 1,
  available: true, source: "system-inferred", inferred: true, targetingProfile: { self: true }, activityProfile: { includes: ["defense"] } });
// Sniper's Aim's second action buys +2 to hit and ignores concealment: about a quarter more shot.
const AIMED_SHOT_FACTOR = 1.25;

// Step/Stride atoms a reader-built approach composite (Stride -> Strike, Step -> Flurry) spends
// before its attack. Retreat/kite composites move for safety, not to reach, so they don't count.
const APPROACH_COMPOSITE = /^(?:stand-)?(?:step|stride)-(?!away-|strike-stride-)/;
function moveAtomCount(action) {
  if (action?.role !== "mobility-attack" || !action?.targetingProfile?.preferredTargetId) return 0;
  if (!APPROACH_COMPOSITE.test(String(action.slug ?? ""))) return 0;
  const includes = action.activityProfile?.includes ?? [];
  const preceding = Number(action.activityProfile?.precedingMoveAtomCount);
  const leading = Number.isFinite(preceding) ? includes.slice(0, preceding) : includes.slice(0, includes.findIndex((part) => !["stand", "step", "stride"].includes(part)));
  return leading.filter((part) => part === "step" || part === "stride").length;
}

// The composite's Strike plus one Strike per action left this turn, at average damage, drop the
// target's known remaining HP.
function droppableThisTurn(action, target) {
  const left = Number(target?.hpValue);
  const damage = Number(action?.damageProfile?.average ?? action?.averageDamage);
  if (!Number.isFinite(left) || left <= 0 || !(damage > 0)) return false;
  const hits = 1 + Math.max(0, 3 - (Number(action.actionCost) || 3));
  return damage * hits >= left;
}

// A ready Strike of the composite's kind (melee or ranged) already reaches some attackable foe.
function sameKindStrikeReachesFoe(context, action, siblings, moves = 0) {
  const profile = context?.profile ?? context?.actor?.profile ?? {};
  const ranged = isRangedStrike(action);
  // A ranged Strike makes walking in idle too when firing it instead (the shot now, plus one per action
  // the move spends, at about half for the MAP) matches the composite's one melee Strike: a Kineticist's
  // Elemental Blast against its fist, a hunter's longbow against two Strides and a greataxe swing.
  const damage = Number(action?.averageDamage ?? action?.damageProfile?.average) || 0;
  // A bomb (Frost Vial) is drawn anew for each throw: it is one shot, not one per action.
  const consumable = (sibling) => sibling?.item?.type === "consumable"
    || (Array.isArray(sibling?.traits) && sibling.traits.some((trait) => ["bomb", "consumable"].includes(String(trait?.value ?? trait).toLowerCase())));
  const shots = (sibling) => (consumable(sibling) ? 1 : 1 + 0.5 * Math.max(0, Number(moves) || 0));
  const strikes = (siblings ?? []).filter((sibling) => sibling?.source === "strike" && sibling.available !== false
    && (isRangedStrike(sibling) === ranged || (!ranged && (Number(sibling.averageDamage ?? sibling.damageProfile?.average) || 0) * shots(sibling) >= damage && damage > 0)));
  if (!strikes.length) return false;
  return contextEnemies(context).some((enemy) => canAttackTarget(enemy)
    && strikes.some((strike) => actionCanReach(strike, enemy) || (!ranged && inActionReach(profile, strike, enemy))));
}
// The ranged half of Triggerbrand Salvo / Stab and Blast only fires if the melee Strike hits, but it
// gets +2: about three chances in four.
const SECOND_STRIKE_IF_HIT_FACTOR = 0.75;

// A multi-Strike action (Hunted Shot, Flurry of Blows) is worth its first Strike plus each extra
// Strike it packs into the same action, scored as the backing weapon against the same target and
// discounted for the MAP that extra Strike takes.
function extraStrikeValue(context, action, backingStrike, target, siblingSpells) {
  if (!action.activityProfile?.multiStrike || !backingStrike || !target) return 0;
  const strikes = Number(action.activityProfile.countedStrikes)
    || (action.activityProfile.includes ?? []).filter((atom) => atom === "strike").length;
  if (strikes < 2) return 0;
  // After a move (Stride -> Flurry of Blows) the backing Strike is made from the attack square: score it at
  // that reach, not from where the actor stands now (out of reach, "No valid enemy target").
  const reach = Number(action.activityProfile?.strikeReach) || 5;
  const struck = action.targetingProfile?.reachAfterMove && Number(target.distance) > reach
    ? { ...target, distance: reach }
    : target;
  const attackCenter = action.activityProfile?.attackCenter;
  const strikeContext = struck === target ? context : {
    ...context,
    ...(context?.token && Number.isFinite(Number(attackCenter?.x)) && Number.isFinite(Number(attackCenter?.y))
      ? { token: { ...context.token, center: { x: Number(attackCenter.x), y: Number(attackCenter.y) } } }
      : {}),
    battlefield: { ...(context?.battlefield ?? {}), enemies: contextEnemies(context).map((enemy) => (enemy?.id === target.id ? struck : enemy)) },
  };
  const strikeScore = Number(scoreCandidate(strikeContext, { ...backingStrike, preferredTarget: struck }, siblingSpells, []).score);
  if (!Number.isFinite(strikeScore) || strikeScore <= 0) return 0;
  const agile = actionTraitSlugs(backingStrike).includes("agile");
  // Flurry of Blows carries its first Strike's damage itself; a Frenzy-style ability ("two claw Strikes
  // and one wing Strike") has none of its own, so its first Strike is valued from the backing Strike too.
  const ownDamage = Number(action?.averageDamage ?? action?.damageProfile?.average) || 0;
  const firstFromBacking = Number(action.activityProfile.countedStrikes) >= 2
    && action.activityProfile.requiresBackingStrike !== true && ownDamage <= 0;
  let value = 0;
  for (let index = firstFromBacking ? 0 : 1; index < strikes; index += 1) {
    const tier = action.activityProfile.mapAppliesPerStrike === true ? MAP_PENALTY_BY_ATTACK_INDEX[Math.min(index, 2)] : null;
    const penalty = tier ? (agile ? tier.agile : tier.standard) : 0;
    value += Math.max(0, strikeScore - mapScoreCost({ score: strikeScore }, penalty));
  }
  return value;
}

// Many items only state it in prose: "<strong>Frequency</strong> once per day".
function frequencyFromText(html) {
  const match = String(html ?? "").replace(/<[^>]+>/g, " ").match(/\bfrequency\s+once per (day|hour|10 minutes|week)/i);
  return match ? match[1].toLowerCase() : "";
}

function systemValueOf(value) {
  return value && typeof value === "object" && "value" in value ? value.value : value;
}

// A slotted spell or a 2-action attack spent on a creature a cheap hit would finish. The GM sees the
// real remaining HP; a player only sees that it is nearly down (under 15%).
function overkillPenalty(context, action, target) {
  const slotted = String(action?.source ?? "").startsWith("spell") && Number(action?.castRank ?? action?.rank) > 0
    && !actionTraitSlugs(action).includes("cantrip") && !actionTraitSlugs(action).includes("focus");
  // A Stride -> Strike spends its move to get there, not on the attack: only the attack's own
  // actions count toward "costly".
  const costly = slotted || Number(action?.actionCost) - moveAtomCount(action) >= 2;
  if (!costly) return 0;
  const percent = hpPercent(target);
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  const max = Number(target?.actor?.document?.system?.attributes?.hp?.max ?? target?.actor?.system?.attributes?.hp?.max);
  const average = Number(damageAverage(action)) || 0;
  if (Number.isFinite(max) && max > 0 && average > 0) {
    const remaining = percent * max;
    if (average < remaining * 2.5) return 0;
    return Math.min(W.overkillMaxPenalty, Math.round((average - remaining) * W.overkillPerExcessHp) + (slotted ? W.overkillSlottedExtra : 0));
  }
  return percent < 0.15 ? (slotted ? 25 : 12) : 0;
}

// The best spell a Spellstrike could channel: 1 or 2 actions, an attack roll or a save, and damage.
// An area spell counts too: through Spellstrike it affects only the Strike's target, so it is priced
// as that one target's damage (AoN magus class page).
function spellstrikeChannelledSpell(action, siblingSpells) {
  const isSpellstrike = action?.activityProfile?.spellstrike === true || /(?:^|-)spellstrike$/.test(String(action?.slug ?? "").toLowerCase());
  if (!isSpellstrike || !Array.isArray(siblingSpells)) return null;
  return siblingSpells
    .filter((spell) => Number(spell?.actionCost) >= 1 && Number(spell?.actionCost) <= 2
      && ["damage", "save-damage"].includes(spell?.role) && spell?.available !== false)
    .map((spell) => ({ name: spell.name, average: Number(spell.damageProfile?.average ?? spell.averageDamage) || 0 }))
    .toSorted((left, right) => right.average - left.average)[0] ?? null;
}

// Quick Draw (and kin) draws the weapon as part of the Strike: it lands with the best stowed
// weapon, not the fist.
function drawnBackingStrike(action, allSiblingActions) {
  const drawsFirst = /(?:^|-)quick-draw$/.test(String(action?.slug ?? "").toLowerCase())
    || (action?.activityProfile?.includes ?? []).includes("draw");
  if (!drawsFirst || !Array.isArray(allSiblingActions)) return null;
  return allSiblingActions.filter((sibling) => sibling?.requiresDrawnWeaponId && !(Number(sibling?.range?.increment) > 0))
    .toSorted((left, right) => (Number(right.averageDamage) || 0) - (Number(left.averageDamage) || 0))[0] ?? null;
}

function mixedPairWeaponProfile(gun) {
  const reload = Number(gun?.reload);
  return {
    // A reload-0 weapon never runs dry.
    firesHeldGun: !(Number.isFinite(reload) && reload <= 0),
    pairedReload: Number.isFinite(reload) && reload > 0 ? reload : 0,
    weaponId: gun?.item?.id ?? gun?.item?._id,
    weaponName: gun?.item?.name ?? gun?.name,
    reloadItem: gun?.item ?? null,
  };
}

export function scoreCandidate(context, action, siblingSpells = [], allSiblingActions = []) {
  if (isDnd5e()) return scoreDnd5eAction(context, action);
  // A stowed weapon's follow-up Strike isn't an attack in hand: it never stands in for one here.
  const siblingActions = Array.isArray(allSiblingActions) ? allSiblingActions.filter((sibling) => !sibling?.requiresDrawnWeaponId) : allSiblingActions;
  const profile = context?.profile ?? context?.actor?.profile ?? {};
  const role = action.curated?.role ?? action.role;
  const preference = deterministicPreferenceAdjustment(context, action);
  const skillRequirement = skillAutoFillRequirement(profile, action);
  if (skillRequirement) {
    return {
      ...action,
      score: HARD_BLOCK_SCORE,
      suggestedTarget: null,
      reason: skillRequirement.reason,
      reasons: [skillRequirement.reason],
      preference,
    };
  }

  // A melee+ranged pair needs a ready melee Strike and a ready firearm Strike (the same weapon's two
  // usages for a combination-weapon action). Judged where the actor's Strikes are known; a re-score
  // on a projected board carries none, and keeps the pairing the first scoring recorded.
  const mixedPair = action.activityProfile?.mixedStrikePair === true && Array.isArray(siblingActions) && siblingActions.length
    ? mixedPairStrikesForAction(action, siblingActions) : null;
  if (action.activityProfile?.mixedStrikePair === true && Array.isArray(siblingActions) && siblingActions.length && !mixedPair) {
    const reason = action.activityProfile.pairsSameWeapon === true
      ? t("ScoreReason.MixedPairNeedsCombination", "{name} needs one weapon with both a melee and a ranged firearm Strike.", { name: action.name })
      : t("ScoreReason.MixedPairNeedsFirearm", "{name} needs a melee Strike and a firearm.", { name: action.name });
    return { ...action, score: HARD_BLOCK_SCORE, suggestedTarget: null, reason, reasons: [reason], preference };
  }

  const target = bestTargetForAction(context, action, role);
  const distinctTargets = action.activityProfile?.requiresDistinctTargets
    ? distinctTargetsFor(context, action, role)
    : null;
  const backingStrike = (action.activityProfile?.requiresDistinctTargets || action.activityProfile?.requiresBackingStrike)
    ? action.activityProfile?.backingStrike ?? drawnBackingStrike(action, allSiblingActions) ?? backingStrikeForAction(action, siblingActions)
    // Frenzy-style counted Strikes: value them like the creature's best melee Strike. Re-scored after a
    // move there are no siblings: reuse the Strike chosen when it was first scored.
    : action.activityProfile?.countedStrikes >= 2
      ? bestReadyStrikeFromOptions(siblingActions, (strike) => strike?.item?.system?.range == null && !(Number(strike?.range?.increment) > 0))
        ?? action.activityProfile?.backingStrike ?? null
      : null;
  const backingStrikes = action.activityProfile?.requiresDualBackingStrike
    ? action.activityProfile?.backingStrikes ?? backingStrikesForAction(action, siblingActions)
    : null;
  // A Grab that follows a Strike listing it grabs automatically (no check, no MAP); only a grab that
  // really is an Athletics check is backed by Grapple.
  const backingManeuver = action.activityProfile?.npcFamily === "grab-rider" && action.activityProfile?.noAttackRoll !== true
    ? GENERIC_ACTIONS.find((generic) => generic.slug === "grapple") ?? null
    : null;
  const suggestedTarget = suggestedTargetFor(context, action, role, target);
  const extraTargets = extraTargetsFor(context, action, suggestedTarget);
  const spellVariant = spellVariantFor(context, action, target);
  const bestTargetReasons = targetRankingReasons(context, action, role, target);
  const skillDcSlug = actionSkillDcSlug(action);
  const skillCheck = canUseTargetSave(context, target, skillDcSlug) ? skillCheckScore(profile, target, action) : null;
  const ownSkillReliability = ownSkillReliabilityScore(profile, action, context);
  const spellAdjustment = spellTacticalAdjustment(action, role, context, siblingSpells, target);
  const resourceAdjustment = resourceHorizonAdjustment(context, action);
  // Planner re-scoring compares a candidate against itself on a projected board; native odds can't
  // see projected conditions, so both sides of that comparison use the heuristic hit chance.
  const preflightAllowed = context?.skipNativePreflight !== true && (context?.isGM === true
    || (typeof context?.isGM !== "boolean" && globalThis.game?.user?.isGM === true)
    || settingOrDefault(SETTINGS.nativeRollContextPreflight, false));
  const rawNativePreflight = preflightAllowed
    ? nativeRollContextPreflight(context, action, { target })
    : { available: false, status: "disabled", scoreApplied: false };
  const nativeOutcome = nativeOutcomeRanking(action, rawNativePreflight);
  const nativePreflight = nativeOutcome.preflight;

  const blocked = blockedCandidateResult(context, action, {
    role,
    target,
    profile,
    siblingSpells,
    backingStrikes,
    siblingActions,
  });
  if (blocked) return { ...blocked, preference };

  let {
    score,
    reasons,
    areaHitCount,
    areaPlacementCenter,
    areaPlacementAimPoint,
    areaPlacementOptions,
    minionPlan,
    conditionalBonuses,
    outOfReach,
  } = scoreRoleTactics(context, action, {
    role,
    profile,
    target,
    criticalChance: rawNativePreflight?.odds?.criticalSuccess,
    backingStrike,
    extraStrikeValue: extraStrikeValue(context, action, backingStrike, target, siblingSpells),
    countedReach: countedStrikeReach(action, siblingActions),
  });

  const targetDistance = Number(target?.distance);
  const rangedStrikeLike = ((action.source === "strike" && isRangedStrike(action))
    || (action.activityProfile?.multiStrike === true && String(action.activityProfile?.backingStrikeFilter ?? "").startsWith("ranged")))
    && action.activityProfile?.retreatBeforeStrike !== true;
  if (rangedStrikeLike && target
    && Number.isFinite(targetDistance) && targetDistance <= 5
    && siblingActions.some((sibling) => sibling !== action && sibling.source === "strike"
      && sibling.available !== false && !isRangedStrike(sibling)
      && targetDistance <= maxRange(sibling))) {
    score -= 14;
    reasons.push(t("ScoreReason.RangedStrikeAdjacentMeleeReady", "A ready melee Strike can reach this adjacent target."));
  }

  const choiceGap = Math.round(targetChoiceGap(context, action, role, suggestedTarget ?? target));
  if (choiceGap < 0) {
    score += choiceGap;
    reasons.push(t("ScoreReason.BetterTargetAvailable", "Another enemy is a better target ({gap}).", { gap: choiceGap }));
  }

  // A Strike that also reloads (Reloading Strike) is worth its melee Strike, plus the Interact it
  // saves while a gun sits empty -- not a vague "can damage" activity.
  const meleeStrikeTarget = target;
  if (action.activityProfile?.pricedAsMeleeStrike === true && meleeStrikeTarget && score > HARD_BLOCK_SCORE) {
    const meleeStrike = bestReadyStrikeFromOptions(siblingActions, backingStrikeFilterByPreset("melee"));
    const strikeScore = meleeStrike
      ? Number(scoreCandidate(context, { ...meleeStrike, preferredTarget: meleeStrikeTarget }, siblingSpells, siblingActions).score)
      : NaN;
    const emptyGun = siblingActions.some((sibling) => sibling?.source === "strike" && sibling?.startsUnloaded === true);
    const priced = strikeScore + (emptyGun ? W.reloadSavedValue : 0);
    if (Number.isFinite(strikeScore) && strikeScore > 0 && priced > score) {
      score = priced;
      reasons.push(t("ScoreReason.StrikeAndReload", "Strikes with {weapon} and reloads in one action.", { weapon: meleeStrike.name }));
    }
  }

  // An aimed shot (Sniper's Aim) is worth its ranged Strike plus the aim -- not a melee multi-Strike.
  if (action.activityProfile?.pricedAsRangedStrike === true && target && score > HARD_BLOCK_SCORE) {
    const shot = bestReadyStrikeFromOptions(siblingActions, backingStrikeFilterByPreset("ranged"));
    const shotScore = shot
      ? Number(scoreCandidate(context, { ...shot, preferredTarget: target }, siblingSpells, siblingActions).score)
      : NaN;
    if (Number.isFinite(shotScore) && shotScore > 0) {
      score = Math.round(shotScore * AIMED_SHOT_FACTOR);
      reasons = reasons.filter((reason) => !/reach/i.test(String(reason)));
      reasons.push(t("ScoreReason.AimedShot", "An aimed shot with {weapon}: +2 to hit, ignoring concealment.", { weapon: shot.name }));
    }
  }

  // Shielding Taunt ("Raise a Shield, and then Taunt"): worth the Raise a Shield it includes, plus the Taunt.
  // A re-score on a projected board carries no siblings: it keeps the Raise a Shield value the first
  // scoring recorded (includedRaiseScore), as an approach candidate is first scored out of reach.
  let includedRaiseScore = null;
  if (action.activityProfile?.raisesShield === true && action.slug !== "raise-a-shield") {
    const raise = (siblingActions ?? []).find((sibling) => sibling?.slug === "raise-a-shield" && sibling.available !== false)
      ?? (!Number.isFinite(Number(action.includedRaiseScore)) && profile?.hasShield === true ? PLAIN_RAISE_A_SHIELD : null);
    const raiseScore = raise ? Number(scoreCandidate(context, raise, siblingSpells, siblingActions).score) : Number(action.includedRaiseScore);
    if (Number.isFinite(raiseScore) && raiseScore > 0) includedRaiseScore = raiseScore;
  }
  // One action that does both: its own value (the Taunt) plus the Raise a Shield it includes.
  if (includedRaiseScore !== null && score > HARD_BLOCK_SCORE) {
    score = Math.max(score, 0) + includedRaiseScore;
    reasons.push(t("ScoreReason.RaisesShieldToo", "Raises your shield in the same action."));
  }

  // A melee+ranged pair (Break Them Down, Triggerbrand Salvo) is worth its best melee Strike plus its
  // best ranged Strike. Shared-MAP pairs take the same penalty on both (counted once for the step);
  // a per-Strike pair (Drifter's Juke) takes the second Strike a MAP tier down. A ranged half that
  // only happens if the melee Strike hits is worth that chance of it.
  if (mixedPair && target && score > HARD_BLOCK_SCORE) {
    const { melee, ranged } = mixedPair;
    const half = (strike) => (strike
      ? Number(scoreCandidate(context, { ...strike, preferredTarget: target }, siblingSpells, siblingActions).score)
      : NaN);
    const meleeScore = half(melee);
    const rangedScore = half(ranged);
    if (Number.isFinite(meleeScore) && meleeScore > 0 && Number.isFinite(rangedScore) && rangedScore > 0) {
      const agile = actionTraitSlugs(ranged).includes("agile");
      const tier = action.activityProfile.mapAppliesPerStrike === true ? MAP_PENALTY_BY_ATTACK_INDEX[1] : null;
      const second = Math.max(0, rangedScore - mapScoreCost({ score: rangedScore }, tier ? (agile ? tier.agile : tier.standard) : 0));
      const priced = Math.round(meleeScore + second * (action.activityProfile.secondStrikeNeedsHit === true ? SECOND_STRIKE_IF_HIT_FACTOR : 1));
      if (priced > score) {
        score = priced;
        reasons.push(t("ScoreReason.MixedStrikePair", "A melee Strike with {melee} and a ranged Strike with {ranged} in one action.", { melee: melee.name, ranged: ranged.name }));
      }
    }
  }

  // Nothing can attack from here (every Strike needs a move first): closing the distance is the
  // turn's real work, not filler -- worth more than Recall Knowledge or an idle Raise a Shield.
  const plainStride = action.source === "generic" && /(?:^|-)stride$/.test(String(action.slug ?? action.id ?? ""));
  if (plainStride && target && Number.isFinite(targetDistance) && targetDistance > 5) {
    const attackNow = siblingActions.some((sibling) => sibling !== action && sibling?.available !== false && !sibling?.needsApproach
      && (sibling.source === "strike" || sibling.attackTrait === true)
      && Number(sibling?.activityProfile?.strideCount ?? 0) === 0
      && targetDistance <= maxRange(sibling));
    if (!attackNow) {
      score += 30;
      reasons.push(t("ScoreReason.CloseTheDistance", "No attack reaches from here; close the distance."));
    }
  }

  // Once a day (or an hour, or 10 minutes): worth saving for when it matters, especially when it
  // isn't damage or healing (a +10 ft Speed bracelet is not this turn's best use of an action).
  const frequencyPer = String(systemValueOf(action?.item?.system?.frequency?.per ?? action?.frequency?.per) ?? "").toLowerCase()
    || frequencyFromText((action?.effectiveItem ?? action?.item)?.system?.description?.value ?? action?.description);
  if (/^(?:day|week|month|pt1h|pt10m|pt24h|hour|10 minutes)$/.test(frequencyPer)) {
    const impactful = ["damage", "save-damage", "area-damage", "multiattack", "healing"].includes(role);
    score -= impactful ? 10 : 30;
    reasons.push(t("ScoreReason.LimitedUse", "Limited use ({per}); worth saving.", { per: frequencyPer }));
  }

  const strikeBonus = npcStrikeAttackBonus(action);
  if (strikeBonus !== null && target) {
    const bestReadyBonus = Math.max(strikeBonus, ...siblingActions
      .filter((sibling) => sibling.available !== false && Number(target.distance) <= maxRange(sibling))
      .map(npcStrikeAttackBonus)
      .filter((bonus) => bonus !== null));
    const difference = Math.min(10, bestReadyBonus - strikeBonus);
    if (difference > 0) {
      score -= difference * 3;
      reasons.push(t("ScoreReason.NpcStrikeAttackBonusGap", "Strike attack bonus trails another ready Strike by {difference}.", { difference }));
    }
  }

  const retreatBonus = action.activityProfile?.retreatBeforeStrike === true
    ? npcStrikeItemBonus(action)
    : null;
  if (retreatBonus !== null && target && hpPercent(profile) >= 0.5) {
    const readyMeleeBonuses = siblingActions
      .filter((sibling) => sibling.available !== false && sibling.source === "strike"
        && !isRangedStrike(sibling) && Number(target.distance) <= maxRange(sibling))
      .map(npcStrikeAttackBonus)
      .filter((bonus) => bonus !== null);
    if (readyMeleeBonuses.length && Math.max(...readyMeleeBonuses) >= retreatBonus + 2) {
      score -= 18;
      reasons.push(t("ScoreReason.RetreatSacrificesStrongerMelee", "Retreating for a ranged Strike gives up a stronger ready melee Strike."));
    }
  }

  // A melee brute stepping back to throw javelins at the creature it just left spends an action to
  // swap a hit for a weaker one (and usually provokes). Archers, artillery, skirmishers and cautious or cowardly
  // creatures are meant to back off; everyone else keeps hitting.
  if (action.activityProfile?.retreatBeforeStrike === true && target) {
    const tactic = resolveTacticPersonality(context);
    const role = tactic?.effectiveRole ?? tactic?.role;
    const temperament = tactic?.effectiveTemperament ?? tactic?.temperament;
    const backsOff = ["ranged-striker", "artillery", "skirmisher"].includes(role) || ["cautious", "coward"].includes(temperament);
    const rangedAverage = Number(action.averageDamage ?? action.strike?.averageDamage ?? action.activityProfile?.averageDamage) || 0;
    const bestMelee = Math.max(0, ...siblingActions
      .filter((sibling) => sibling.available !== false && sibling.source === "strike" && !isRangedStrike(sibling)
        && Number(target.distance) <= maxRange(sibling))
      .map((sibling) => Number(sibling.averageDamage) || 0));
    if (!backsOff && bestMelee > 0 && bestMelee >= rangedAverage) {
      score -= 60;
      reasons.push(t("ScoreReason.KeepsMeleePressure", "Its melee attack hits at least as hard; backing off to throw spends an action for nothing."));
    }
  }

  // Class, personality, spell and resource terms value the action for this actor, not the hit;
  // the hidden-target flat check must not discount them.
  let actorAdjustment = 0;
  const classAdjustment = classTacticAdjustment(profile, action, {
    context,
    target,
    role,
    traits: actionTraitSlugs(action),
    isSpell: isSpellAction(action),
    isMeleeStrike: isMeleeStrikeFallback(action),
    isRangedStrike: isRangedStrike(action),
    includesStrike: action.activityProfile?.includesStrike === true,
    reloadBeforeStrike: action.activityProfile?.reloadBeforeStrike === true || Number(action.reloadCost) > 0,
    consumable: action.item?.type === "consumable" || action.type === "consumable",
    isImpulse: actionTraitSlugs(action).includes("impulse")
      || action.activityProfile?.impulse === true
      || action.activityProfile?.overflow === true,
  });
  if (classAdjustment.scoreDelta) {
    score += classAdjustment.scoreDelta;
    actorAdjustment += classAdjustment.scoreDelta;
    reasons.push(...classAdjustment.reasons);
  }

  // A commander tactic is worth what its squad can do with it (PF2e Commanderer's state).
  const commanderAdjustment = commanderTacticAdjustment(context, action);
  if (commanderAdjustment) {
    score += commanderAdjustment.scoreDelta;
    actorAdjustment += commanderAdjustment.scoreDelta;
    reasons.push(...commanderAdjustment.reasons);
  }

  // Spellstrike delivers a spell along with the Strike: it is worth the spell it would channel too.
  const channelled = spellstrikeChannelledSpell(action, siblingSpells);
  if (channelled) {
    const bonus = Math.min(110, 40 + Math.round(4 * channelled.average));
    score += bonus;
    actorAdjustment += bonus;
    reasons.push(t("ScoreReason.SpellstrikeChannels", "Spellstrike channels {spell} with the Strike.", { spell: channelled.name }));
  }

  const npcAdjustment = npcTacticAdjustment(context, action, { target, role, areaHitCount });
  if (npcAdjustment.scoreDelta) {
    score += npcAdjustment.scoreDelta;
    actorAdjustment += npcAdjustment.scoreDelta;
    reasons.push(...npcAdjustment.reasons);
  }

  const tacticAdjustment = tacticPersonalityAdjustment(context, action, { target, role, areaHitCount, siblings: siblingActions });
  if (tacticAdjustment.scoreDelta) {
    score += tacticAdjustment.scoreDelta;
    actorAdjustment += tacticAdjustment.scoreDelta;
    reasons.push(...tacticAdjustment.reasons);
  }

  if (spellAdjustment.scoreDelta) {
    score += spellAdjustment.scoreDelta;
    actorAdjustment += spellAdjustment.scoreDelta;
    reasons.push(...spellAdjustment.reasons);
  }

  if (resourceAdjustment.scoreDelta) {
    score += resourceAdjustment.scoreDelta;
    actorAdjustment += resourceAdjustment.scoreDelta;
    reasons.push(...resourceAdjustment.reasons);
  }

  // A multi-action offensive action commits several actions to one effect (a
  // 2-action nuke, or a Stride -> Stride -> Strike that closes a gap and attacks).
  // The planner sums per-step scores, so without this it is out-summed by the cheap
  // 1-action fillers it displaces and never surfaces. Credit each extra action it
  // costs at a representative realized action value (~55) so it competes as the
  // whole-turn investment it is.
  const multiActionOffensive = String(action.source).startsWith("spell")
    ? ["damage", "area-damage", "save-damage", "control", "debuff"].includes(role)
    : (["mobility-attack", "multiattack"].includes(role)
      || (role === "damage" && action.activityProfile?.includesStrike === true)
      // An NPC's 2-action breath or cone commits its actions just as an area spell does.
      || (role === "area-damage" && Number(areaHitCount) >= 2)) && !includesStand(action);
  if (multiActionOffensive && Number(action.actionCost) >= 2 && score > baseScore(action)) {
    // A Step/Stride in front of the Strike earns the credit only when it is what makes an attack
    // possible. With a foe already in reach of a ready Strike of the same kind, the move just
    // switches targets, and target value (wounded, kill shot, focus fire) prices that on its own.
    // A move onto a foe this turn's Strikes can drop still buys something: that foe loses its turn.
    const idleMoves = moveAtomCount(action)
      && sameKindStrikeReachesFoe(context, action, siblingActions, moveAtomCount(action))
      && !droppableThisTurn(action, action.preferredTarget)
      ? moveAtomCount(action)
      : 0;
    // The walk-in itself buys nothing then either: take back the "moves into reach" credit.
    if (idleMoves && action.activityProfile?.strideCount > 0 && !action.activityProfile?.retreatBeforeStrike
      && Number(target?.distance) > (Number(action.activityProfile?.strikeReach) || Number(profile?.reach) || 5)) {
      score -= W.walkInAttackBonus;
      reasons.push(t("ScoreReason.FoeAlreadyInReach", "A foe is already in reach: the move only switches targets."));
    }
    const extraActions = Math.min(2, Number(action.actionCost) - 1 - idleMoves);
    const extraActionValue = role === "area-damage" && areaHitCount === 1 ? W.singleHitAreaCommitValue : W.commitActionValue;
    if (extraActions > 0) {
      score += extraActions * extraActionValue;
      reasons.push(t("ScoreReason.CommitsActions", "Commits {count} actions to one effect.", { count: action.actionCost }));
    }
  }

  // The native preflight and skillCheckScore both price the same degree-of-success odds against the
  // same DC; count them once (the native one is more exact), so a GM-run plan and a player-run plan
  // for the same PC weigh skill actions alike.
  if (skillCheck && !nativeOutcome.scoreDelta) {
    score += skillCheck.scoreDelta;
    reasons.push(...skillCheck.reasons);
  }

  if (ownSkillReliability) {
    score += ownSkillReliability.scoreDelta;
    reasons.push(...ownSkillReliability.reasons);
  }

  if (target && isAttackLikeAction(action, role) && !isAreaAction(action, role)) score += focusFireBonus(context, target);

  const overkill = target && !isAreaAction(action, role) ? overkillPenalty(context, action, target) : 0;
  if (overkill > 0) {
    score -= overkill;
    reasons.push(t("ScoreReason.Overkill", "{target} is nearly down: a cheaper attack finishes them.", { target: target.name }));
  }

  if (target && isAttackLikeAction(action, role) && detectionState(target) === "hidden") {
    const targetDependentGain = Math.max(0, score - actorAdjustment - baseScore(action));
    score -= targetDependentGain * HIDDEN_TARGET_FLAT_CHECK_DISCOUNT;
    reasons.push(t("ScoreReason.HiddenTargetFlatCheck", "{target} is hidden; a flat check is needed before this can affect them.", { target: target.name }));
  }

  if (role === "healing" && healingIsIdle(context, profile, action)) {
    score = Math.min(score, -5);
    reasons.unshift(t("ScoreReason.NobodyNeedsHealing", "Nobody needs healing yet."));
  } else if (role === "healing" && healingNotUrgent(context, profile, action)) {
    score = Math.min(score, -5);
    reasons.unshift(t("ScoreReason.NobodyBadlyHurt", "Nobody is badly hurt yet."));
  }

  if (nativeOutcome.scoreDelta) {
    score += nativeOutcome.scoreDelta;
    reasons.push(nativePreflight.rankingReason);
  }

  if (preference.scoreDelta) {
    score += preference.scoreDelta;
    reasons.push(preference.reason);
  }

  if (nativePreflight.available && nativePreflight.reason) reasons.push(nativePreflight.reason);

  // A move-and-Strike or multi-Strike that reaches nobody can't be used from here: no "commits
  // actions" credit, no role bonus can lift it back into a plan.
  // An area attack whose best placement catches no (non-immune) enemy does nothing from here; the
  // planner may still Stride first and re-aim it (see buildCandidates' approach pool).
  // (Only on a real board: without token positions a placement can't be measured.)
  if (areaHitCount === 0 && role === "area-damage" && context?.token?.center) score = HARD_BLOCK_SCORE;
  // Letting go of a two-handed weapon to use a free hand: regripping it costs an Interact later.
  // A stowed wand or scroll with both hands full is drawn after the same free Release.
  const releasesGrip = needsGripRelease(profile, action)
    || (consumableNeedsHand(context, action, profile) && canFreeHandForItem(profile));
  if (releasesGrip && releaseDropsWeapon(profile)) {
    score -= W.dropWeaponPenalty;
    reasons.push(t("ScoreReason.DropsWeapon", "Drops a one-handed weapon to free a hand (free); picking it up costs an Interact."));
  } else if (releasesGrip) {
    score -= W.gripReleasePenalty;
    reasons.push(t("ScoreReason.ReleasesGrip", "Lets go of the two-handed weapon with one hand (free); regripping it costs an Interact."));
  }
  // Quick Bomber draws its bomb and Strikes with it for one action: worth exactly that bomb's Strike on this
  // target (its damage, range-increment penalty, class and field bonuses for bombs), not flat bonuses on top.
  const quickBomb = action.activityProfile?.bomb === true && action.activityProfile?.includesStrike === true
    ? action.activityProfile?.backingStrike : null;
  if (quickBomb && target && score > HARD_BLOCK_SCORE) {
    const bombScore = Number(scoreCandidate(context, { ...quickBomb, available: true, preferredTarget: target }, siblingSpells, siblingActions).score);
    if (Number.isFinite(bombScore)) {
      score = bombScore;
      reasons.push(t("ScoreReason.QuickBomberThrows", "Draws and throws {bomb}.", { bomb: quickBomb.name }));
    }
  }

  if (outOfReach) {
    score = HARD_BLOCK_SCORE;
    reasons.unshift(t("ScoreReason.OutOfReachThisTurn", "{name} can't reach an enemy from here.", { name: action.name }));
  }

  return sanitizeScoredRecommendation({
    ...action,
    ...(backingManeuver ? { executable: backingManeuver.executable, slug: backingManeuver.slug, skill: backingManeuver.skill } : {}),
    score,
    ...(includedRaiseScore !== null ? { includedRaiseScore } : {}),
    ...(releasesGrip ? { releasesGrip: true } : {}),
    skillCheck,
    preference,
    nativePreflight,
    suggestedTarget,
    ...(extraTargets.length ? { extraTargets } : {}),
    // The step names its variant: "Ignition (Melee)".
    ...(spellVariant ? { spellVariant, ...(spellVariant.name ? { name: spellVariant.name } : {}) } : {}),
    bestTargetReasons,
    reason: reasons[0] ?? defaultReason(action),
    reasons,
    activityProfile: {
      ...action.activityProfile,
      areaPlacementCenter,
      areaPlacementAimPoint,
      areaPlacementOptions,
      // How many enemies the best placement catches (null when not an area action).
      areaHitCount: Number.isFinite(areaHitCount) ? areaHitCount : null,
      ...(distinctTargets ? { distinctTargets } : {}),
      ...(backingStrike ? { backingStrike } : {}),
      ...(backingStrikes ? { backingStrikes } : {}),
      ...(backingManeuver ? { backingManeuver } : {}),
      ...(minionPlan ? { minionPlan } : {}),
      // The gun a melee+ranged pair shoots: its Reload loads this weapon, for its own reload value
      // (none for a reload-0 weapon), and later shots from it find it empty.
      ...(mixedPair ? mixedPairWeaponProfile(mixedPair.ranged) : {}),
      conditionalBonuses,
    },
  }, {
    isGM: canUseTargetDefenses(context),
    fallbackReason: defaultReason(action),
    playerIntelCategories: PLAYER_INTEL_CATEGORIES.filter((category) => canUseIntelCategory(context, target, category)),
  });
}
