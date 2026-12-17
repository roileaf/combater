import { outOfRangeBuffRecipient } from "./scoring/buffs.js";
import { outOfReachHealingPatient } from "./scoring/gates.js";
import { readActionSources } from "../readers/action/reader.js";
import { readConsumableSpellActions, readSpellActions } from "../readers/spell-reader.js";
import { npcTacticRejection } from "../rules/npc-tactics.js";
import { eidolonStrikeCandidates } from "../rules/minion-planner.js";
import { SETTINGS, settingOrDefault } from "../settings.js";
import { scoreCandidate } from "./scoring.js";
import { contextAllies, contextEnemies } from "./target-pool.js";
import { t } from "../i18n.js";
import { actionExclusionKey, readActionExclusions } from "../state/action-exclusions.js";
import { isDnd5e } from "../system.js";
import { buildDnd5eCandidates } from "../systems/dnd5e/actions.js";

export const REJECTED_SCORE = -900;

function sourcePriority(action, includeUnknown) {
  if (action.source === "spell-curated") return 50;
  if (action.source === "custom-curated") return 40;
  if (action.source === "system-inferred") return 35;
  if (action.source === "spell-inferred") return 34;
  if (action.source === "spell-unknown") return includeUnknown ? 30 : 5;
  if (action.source === "custom-unknown") return includeUnknown ? 20 : 5;
  if (action.source === "generic") return 10;
  return 0;
}

function itemKey(item) {
  return item?.uuid ?? item?.id ?? item?._id ?? null;
}

function dedupeKey(action) {
  if (action.source === "strike") {
    // A Strike folded into another action (SF2e Lead by Example) is its own option, not a duplicate.
    const folded = action.tacticSlug && action.tacticSlug !== "strike" ? `:${action.tacticSlug}` : "";
    return `strike:${itemKey(action.item) ?? action.id ?? action.name}:${action.altUsage ?? ""}${folded}`;
  }
  // Keyed by the physical wand/scroll, not slug+cost -- otherwise a carried scroll of a spell the
  // actor also knows would collide with (and lose to) the known-spell candidate, hiding the backup
  // option for when the known spell's own slots/focus points run out.
  if (action.consumableItem) {
    return `consumable-spell:${itemKey(action.consumableItem) ?? action.id ?? action.name}:${action.actionCost}`;
  }
  // The same spell can be prepared/known at several ranks or in separate entries.
  // Each choice has its own slot resource and must remain independently addable.
  if (String(action.source ?? "").startsWith("spell")) {
    return `spell:${action.spellcastingEntryUuid ?? action.spellcastingEntryId ?? ""}:${itemKey(action.item) ?? action.variantGroup ?? action.id ?? action.slug}:${action.castRank ?? action.rank ?? ""}:${action.slug}:${action.actionCost}`;
  }
  // Move-and-Strike composites come one per target: each target's is its own action.
  const preferredTarget = action.targetingProfile?.preferredTargetId ?? "";
  return `${action.slug ?? action.name}:${action.actionCost}${preferredTarget ? `:${preferredTarget}` : ""}`;
}

// Rejected only because nothing is in range/reach right now: the planner may still use it after a
// move in the same turn (Stride -> Demoralize, Stride -> Strike). Matched against the readers' own
// localized reasons so it works in every language.
function rejectedOnlyForRange(action) {
  const reason = action?.unavailableReason;
  if (!reason) return false;
  const range = Number(action.maxRange ?? action.targetingProfile?.maxRange ?? action.range?.max);
  const reasons = new Set([
    t("Avail.NoTargetInRange", "No target in range."),
    t("Avail.NoEnemyInReach", "No enemy in reach."),
    ...(Number.isFinite(range) ? [t("Avail.NoTargetWithin", "No target within {range} feet.", { range })] : []),
  ]);
  return reasons.has(reason);
}

// The neediest ally a heal can't reach from here: dying first, then the lowest HP.
function outOfReachPatient(context) {
  const hp = (ally) => Number(ally?.hpPercent ?? 1);
  const dying = (ally) => (ally?.conditions?.slugs ?? []).includes("dying");
  return contextAllies(context)
    .filter((ally) => Number.isFinite(Number(ally?.distance)) && (dying(ally) || hp(ally) < 0.5))
    .toSorted((left, right) => Number(dying(right)) - Number(dying(left)) || hp(left) - hp(right))[0] ?? null;
}

// A heal offered as Stride-then-heal for a dying ally, scored as it lands: with the patient next to
// you. Scored from here it is "no one in reach" (-999), so an unhurt potion carrier never priced the
// potion that brings the dying ally back up. Null when it is blocked even there.
// A Medicine check (Battle Medicine, Treat Wounds) or a 0-HP Stabilize can fail or leave them dying:
// not priced as a sure rescue, it keeps the price it has from here.
export function scoredNextToDyingPatient(context, action, patient, spells = [], detected = []) {
  if (!(patient?.conditions?.slugs ?? []).includes("dying")) return null;
  if (CHECK_OR_ZERO_HP_HEAL.test(String(action?.slug ?? action?.id ?? "").toLowerCase())) return null;
  const near = (list) => (Array.isArray(list) ? list.map((ally) => (ally === patient || (patient.id != null && ally?.id === patient.id) ? { ...ally, distance: 5 } : ally)) : list);
  const projected = {
    ...context,
    ...(Array.isArray(context?.allies) ? { allies: near(context.allies) } : {}),
    ...(context?.battlefield ? { battlefield: { ...context.battlefield, allies: near(context.battlefield.allies) } } : {}),
  };
  const scored = scoreCandidate(projected, action, spells, detected);
  return scored.score > REJECTED_SCORE ? { ...scored, pricedAtPatient: true, patientPrice: scored.score } : null;
}

// A dying ally your own heal (a Heal spell, Lay on Hands) can reach after a Stride: that goes first,
// and a potion or elixir for the same patient is priced just below it, kept for when nothing else
// can. A Medicine check can fail, so it doesn't push the potion back.
const CHECK_OR_ZERO_HP_HEAL = /(?:^|-)(?:battle-medicine|treat-wounds|stabilize|administer-first-aid)$/;
export function ownHealBeforeConsumable(approachable) {
  const patientOf = (candidate) => String(candidate?.suggestedTarget?.id ?? "");
  const best = new Map();
  for (const candidate of approachable) {
    if (candidate?.pricedAtPatient !== true || candidate?.activityProfile?.consumable === true) continue;
    if (CHECK_OR_ZERO_HP_HEAL.test(String(candidate?.slug ?? candidate?.id ?? "").toLowerCase())) continue;
    const id = patientOf(candidate);
    if (id && Number(candidate.score) > Number(best.get(id) ?? -Infinity)) best.set(id, Number(candidate.score));
  }
  if (!best.size) return approachable;
  return approachable.map((candidate) => {
    const own = best.get(patientOf(candidate));
    return candidate?.pricedAtPatient === true && candidate?.activityProfile?.consumable === true && own !== undefined && Number(candidate.score) >= own
      ? { ...candidate, score: own - 1 }
      : candidate;
  });
}

// An enemy-targeted action with a set range (Taunt, 30 ft) that has no foe in range yet: the planner may
// Stride first. The nearest foe beyond that range, or null.
export function rangedTargetApproachTarget(context, scored) {
  if (scored?.reason !== t("ScoreReason.NoAttackableEnemyTarget", "No attackable enemy target.")) return null;
  const targeting = scored?.targetingProfile ?? {};
  const range = Number(targeting.maxRange);
  if (targeting.enemy !== true || targeting.area === true || !(range > 0) || scored?.activityProfile?.includesStrike === true) return null;
  const nearest = contextEnemies(context).filter((entry) => Number.isFinite(Number(entry?.distance)))
    .toSorted((left, right) => Number(left.distance) - Number(right.distance))[0];
  return nearest && Number(nearest.distance) > range ? nearest : null;
}

function preferAction(left, right, includeUnknown) {
  const priorityDelta = sourcePriority(right, includeUnknown) - sourcePriority(left, includeUnknown);
  if (priorityDelta !== 0) return priorityDelta > 0 ? right : left;
  if (right.available && !left.available) return right;
  if (left.available && !right.available) return left;
  return left;
}

function dedupeDetected(detected, includeUnknown) {
  const byKey = new Map();
  const duplicates = [];

  for (const action of detected) {
    const key = dedupeKey(action);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, action);
      continue;
    }

    const preferred = preferAction(existing, action, includeUnknown);
    const rejected = preferred === existing ? action : existing;
    byKey.set(key, preferred);
    duplicates.push({ action: rejected, reason: t("Reject.Duplicate", "Duplicate detected action replaced by preferred source.") });
  }

  return { detected: [...byKey.values()], duplicates };
}

// An area attack that catches no enemy from here: worth offering as Stride-then-re-aim. Enemy-
// flagged areas, and damaging areas with no target flags at all (NPC breath weapons, cones).
export function areaApproachEligible(action) {
  const targeting = action?.targetingProfile ?? {};
  if (targeting.area !== true || action?.activityProfile?.areaHitCount !== 0) return false;
  if (targeting.enemy === true) return true;
  if (targeting.ally === true || targeting.self === true) return false;
  const includes = action?.activityProfile?.includes ?? [];
  return action?.role === "area-damage" || (Array.isArray(includes) && includes.includes("damage"));
}

export function buildCandidates(context) {
  if (isDnd5e()) return buildDnd5eCandidates(context);
  const spells = settingOrDefault(SETTINGS.enableSpellRecommendations, true)
    ? [...readSpellActions(context), ...readConsumableSpellActions(context)]
    : [];
  const actions = [...readActionSources(context, spells), ...eidolonStrikeCandidates(context)];
  const includeUnknown = settingOrDefault(SETTINGS.includeUnknownCustomActions, false);

  const { detected, duplicates } = dedupeDetected([...actions, ...spells], includeUnknown);
  const candidates = [];
  const rejected = [...duplicates];
  const approachable = [];
  const exclusions = readActionExclusions(context);

  for (const detectedAction of detected) {
    const hidden = exclusions.has(actionExclusionKey(detectedAction));
    const action = hidden ? { ...detectedAction, userExcluded: true } : detectedAction;
    if (hidden && globalThis.game?.user?.isGM !== true) {
      rejected.push({ action, exclusionRejected: true, reason: t("Reject.UserExcluded", "Hidden from Browse and Auto-fill for this actor.") });
      continue;
    }
    if (!action.available) {
      rejected.push({ action, reason: action.unavailableReason || t("Reject.NotAvailable", "Action is not available in current context.") });
      if (rejectedOnlyForRange(action) && !String(action.source ?? "").endsWith("-unknown") && !action.requiresDrawnWeaponId) {
        const scored = scoreCandidate(context, { ...action, available: true, needsApproach: true }, spells, detected);
        if (!npcTacticRejection(context, scored, detected)) approachable.push({ ...scored, available: true, needsApproach: true });
      }
      continue;
    }
    if (action.source === "spell-unknown") {
      rejected.push({ action, reason: t("Reject.SpellNotCurated", "Spell is not in curated catalog.") });
      continue;
    }
    if (action.source === "custom-unknown" && !includeUnknown) {
      rejected.push({ action, reason: t("Reject.UnknownHidden", "Unknown custom action hidden by setting.") });
      continue;
    }
    const scored = scoreCandidate(context, action, spells, detected);
    const npcRejection = npcTacticRejection(context, scored, detected);
    if (npcRejection) {
      rejected.push({ action: scored, reason: npcRejection });
      continue;
    }
    if (scored.score <= REJECTED_SCORE) {
      rejected.push({ action: scored, reason: scored.reason || "Action is not useful in current context." });
      // A heal whose patient is just out of reach: the planner may Stride to them first.
      const patient = scored.reason === t("ScoreReason.NoBadlyInjuredHealingTargetInReach", "No badly injured healing target is in reach.")
        ? outOfReachPatient(context) : null;
      if (patient) {
        const reference = { id: patient.id, name: patient.name, type: "ally" };
        const priced = scoredNextToDyingPatient(context, action, patient, spells, detected) ?? scored;
        approachable.push({ ...priced, available: true, needsApproach: true, suggestedTarget: reference, preferredTarget: reference });
      }
      // An area attack that catches nobody from here (a 15-foot cone with everyone 25 feet away):
      // the planner may Stride into position and re-aim it.
      if (areaApproachEligible(scored)) {
        const enemy = contextEnemies(context).filter((entry) => Number.isFinite(Number(entry?.distance)))
          .toSorted((left, right) => Number(left.distance) - Number(right.distance))[0];
        if (enemy) {
          const reference = { id: enemy.id, name: enemy.name, type: "enemy" };
          approachable.push({ ...scored, available: true, needsApproach: true, suggestedTarget: reference, preferredTarget: reference });
        }
      }
      const rangedApproach = !String(action.source ?? "").endsWith("-unknown") ? rangedTargetApproachTarget(context, scored) : null;
      if (rangedApproach) {
        const reference = { id: rangedApproach.id, name: rangedApproach.name, type: "enemy" };
        approachable.push({ ...scored, available: true, needsApproach: true, suggestedTarget: reference, preferredTarget: reference });
      }
      // A move-and-Strike or multi-Strike that can't reach yet: a Stride first may bring it in. So may a
      // melee Strike activity (Reloading Strike) with nobody in reach.
      const meleeActivityOutOfReach = scored.reason === t("ScoreReason.NoAttackableEnemyTarget", "No attackable enemy target.")
        && action.source !== "strike" && action.activityProfile?.includesStrike === true && !(Number(action.range?.max) > 10);
      if (meleeActivityOutOfReach || scored.reasons?.[0] === t("ScoreReason.OutOfReachThisTurn", "{name} can't reach an enemy from here.", { name: action.name })) {
        const enemy = contextEnemies(context).filter((entry) => Number.isFinite(Number(entry?.distance)))
          .toSorted((left, right) => Number(left.distance) - Number(right.distance))[0];
        if (enemy) {
          const reference = { id: enemy.id, name: enemy.name, type: "enemy" };
          approachable.push({ ...scored, available: true, needsApproach: true, suggestedTarget: reference, preferredTarget: reference });
        }
      }
      continue;
    }
    candidates.push(scored);
    // A heal kept for a lightly hurt creature in reach can still go to a dying ally out of reach.
    const farPatient = scored.role === "healing" && !scored.needsApproach
      ? outOfReachHealingPatient(context, context?.profile ?? context?.actor?.profile ?? {}, scored) : null;
    if (farPatient) {
      const reference = { id: farPatient.id, name: farPatient.name, type: "ally" };
      const priced = scoredNextToDyingPatient(context, action, farPatient, spells, detected) ?? scored;
      approachable.push({ ...priced, available: true, needsApproach: true, suggestedTarget: reference, preferredTarget: reference });
    }
    // A buff whose best recipient is out of range (Haste on the fighter 40 ft away): also offer it
    // as an approach, so the planner can Stride toward them or add Reach Spell first.
    const farAlly = scored.role === "buff" ? outOfRangeBuffRecipient(context, scored) : null;
    if (farAlly) {
      const reference = { id: farAlly.id, name: farAlly.name, type: "ally" };
      approachable.push({ ...scored, available: true, needsApproach: true, suggestedTarget: reference, preferredTarget: reference });
    }
  }

  // Dying (unconscious): the recovery check at the start of the turn is the whole turn.
  const conditionSlugs = context?.profile?.conditions?.slugs ?? context?.actor?.profile?.conditions?.slugs ?? [];
  if (Array.isArray(conditionSlugs) && conditionSlugs.includes("dying")) {
    const recovery = [...candidates, ...detected].find((action) => action?.slug === "recovery-check" && action.available !== false);
    if (recovery) {
      return {
        candidates: [{ ...recovery, score: Math.max(100, Number(recovery.score) || 0), reason: t("Reason.RecoveryCheck", "Dying: roll the recovery check (DC 10 + dying)."), reasons: [t("Reason.RecoveryCheck", "Dying: roll the recovery check (DC 10 + dying).")] }],
        rejected: [...rejected, ...candidates.filter((action) => action !== recovery).map((action) => ({ action, reason: t("Reject.Dying", "Unconscious and dying: only the recovery check.") }))],
        detected,
        approachable: [],
      };
    }
  }
  // Unconscious but not dying (stable at 0 HP, or asleep): no actions at all.
  if (Array.isArray(conditionSlugs) && conditionSlugs.includes("unconscious")) {
    const reason = t("Reject.Unconscious", "Unconscious: can't act.");
    return { candidates: [], rejected: [...rejected, ...candidates.map((action) => ({ action, reason }))], detected, approachable: [] };
  }
  return { candidates, rejected, detected, approachable: ownHealBeforeConsumable(approachable) };
}
