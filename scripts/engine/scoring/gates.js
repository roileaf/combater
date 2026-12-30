import { canFreeHandForItem, canReleaseGrip } from "../../rules/grip-release.js";
import { hasBattleMedicineImmunity, hasDemoralizeImmunity } from "../../rules/demoralize-immunity.js";
import { buffAlreadyCoversEveryone, selfSpellEffectActive } from "./buffs.js";
import { livingMarkedTarget, readCombatState, targetHasMarkState } from "../../rules/combat-state.js";
import { hasExploitVulnerabilityMark, isExploitVulnerabilityAction } from "../../rules/exploit-vulnerability.js";
import { resolveTacticPersonality } from "../../rules/tactic-personality.js";
import { t } from "../../i18n.js";
import { requiresWieldedShield } from "../action/raises-shield.js";
import { contextEnemies, detectionState } from "../target-pool.js";
import { slugify as slugText } from "../action/text.js";
import {
  contextActorDocument,
  hasCondition,
  hasEffectSlug,
  hpPercent,
  inRange,
  isAreaAction,
  isAttackLikeAction,
  isRangedStrike,
  requiresTargetableEnemy,
} from "./facts.js";
import { allyThreatensTarget, movementGridMetrics } from "../../readers/action/reach.js";
import { isRangeBuffSetup, rangeBuffIsNeeded } from "./spells.js";
import { attackableEnemies, isExtractElementAction } from "./targets.js";
import { inActionReach } from "./tactic-helpers.js";
import { contextAllies } from "../target-pool.js";
import { HARD_BLOCK_SCORE } from "./weights.js";
import { missingStanceRequirement } from "./stance-requirements.js";
import { isSummonBuff, summonedRecipients } from "../../rules/summoned-creatures.js";

// A squadmate in the banner's 30-ft aura that ends a 5-ft Step next to an opponent (gap 10 ft or less).
function squadmateCanStepToFoe(context) {
  const metrics = movementGridMetrics();
  const enemies = contextEnemies(context);
  return contextAllies(context)
    .filter((ally) => Number(ally?.distance ?? Infinity) <= 30)
    .some((ally) => enemies.some((enemy) => allyThreatensTarget({ ...ally, reach: 10 }, enemy, metrics)));
}

function blockedAction(action, reason, patch = {}) {
  return {
    ...action,
    score: HARD_BLOCK_SCORE,
    suggestedTarget: null,
    reason,
    reasons: [reason],
    ...patch,
  };
}

function targetMarkLabel(mark) {
  return slugText(mark)
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function isChannelElementsAction(action) {
  return [
    action?.slug,
    action?.tacticSlug,
    action?.name,
  ].map(slugText).includes("channel-elements");
}

function isHuntPreyAction(action) {
  return [action?.slug, action?.tacticSlug, action?.name].map(slugText).includes("hunt-prey");
}

function isStanceAction(action) {
  const slug = String(action?.slug ?? action?.tacticSlug ?? "").toLowerCase();
  const name = String(action?.name ?? "").toLowerCase();
  const traits = Array.isArray(action?.traits) ? action.traits.map((trait) => String(trait).toLowerCase()) : [];
  return action?.activityProfile?.stance === true
    || traits.includes("stance")
    || slug.endsWith("-stance")
    || name.includes(" stance");
}

function activeStanceCount(context, profile) {
  const profileStances = profile?.combatState?.activeStances;
  if (Array.isArray(profileStances) && profileStances.length) return profileStances.length;

  const actorState = readCombatState(contextActorDocument(context));
  if (Array.isArray(actorState?.activeStances) && actorState.activeStances.length) return actorState.activeStances.length;

  return hasCondition(profile, "stance") || hasEffectSlug(profile, "stance") ? 1 : 0;
}

function kineticAuraActive(context, profile) {
  const states = [
    profile?.combatState,
    context?.combatState,
    context?.actor?.profile?.combatState,
  ];
  if (states.some((state) => state?.kineticistAuraActive === true || state?.channelElementsActive === true)) {
    return true;
  }

  const actorState = readCombatState(contextActorDocument(context));
  if (actorState.kineticistAuraActive === true || actorState.channelElementsActive === true) return true;

  return hasCondition(profile, "kinetic-aura")
    || hasCondition(profile, "channel-elements")
    || hasEffectSlug(profile, "kinetic-aura")
    || hasEffectSlug(profile, "channel-elements");
}

// A Healer heals sooner (below 75%) than everyone else (below 50%), but never a healthy party.
// Someone already healed earlier in this plan doesn't count again.
function entityNeedsHealing(entity, threshold = 0.5) {
  if (hasCondition(entity, "healed")) return false;
  return hpPercent(entity) < threshold
    || hasCondition(entity, "dying")
    || hasCondition(entity, "persistent-bleed");
}

// Medicine heals (Battle Medicine, Administer First Aid, Treat Wounds) need the patient adjacent.
export function healingRangeKnown(action) {
  return action?.targetingProfile?.reach === true || Number(action?.targetingProfile?.maxRange) > 0
    || String(action?.skill ?? action?.statistic ?? "").toLowerCase() === "medicine";
}

// Heal Animal only works on animals.
// At 0 HP only a creature on the dying track (a PC, or anything currently dying) is still alive;
// an NPC at 0 is dead, and healing can't bring it back.
function deadRecipient(entity) {
  if (!entity || Number(entity?.hpPercent) > 0 || !Number.isFinite(Number(entity?.hpPercent))) return false;
  if (hasCondition(entity, "dying")) return false;
  const type = String(entity?.actor?.type ?? entity?.actorType ?? entity?.type ?? "").toLowerCase();
  return type === "npc" || hasCondition(entity, "dead") || entity?.defeated === true;
}

// Airborne now (elevation above the ground), or a fly Speed the viewer can see on the actor.
function canFly(entity) {
  const elevation = Number(entity?.elevation ?? entity?.token?.elevation ?? entity?.token?.document?.elevation);
  if (Number.isFinite(elevation) && elevation > 0) return true;
  const actor = entity?.actor?.document ?? entity?.actor;
  const speeds = actor?.system?.attributes?.speed?.otherSpeeds;
  return Array.isArray(speeds) && speeds.some((speed) => String(speed?.type ?? "").toLowerCase() === "fly");
}

// Boost Eidolon, Lifelink Surge, Evolution Surge...: only the summoner's eidolon can take them.
const EIDOLON_ONLY_SPELLS = new Set(["boost-eidolon", "lifelink-surge", "evolution-surge", "reinforce-eidolon", "eidolons-wrath"]);
export function isEidolonOnlySpell(action) {
  return EIDOLON_ONLY_SPELLS.has(String(action?.slug ?? "").toLowerCase());
}

export function healingRecipientAllowed(action, entity) {
  if (deadRecipient(entity)) return false;
  if (/(?:^|-)battle-medicine$/.test(String(action?.slug ?? "").toLowerCase()) && hasBattleMedicineImmunity(entity)) return false;
  // Stabilize only does anything for a dying creature.
  if (/(?:^|-)stabilize$/.test(String(action?.slug ?? action?.id ?? "").toLowerCase())) return hasCondition(entity, "dying");
  if (!/heal-animal/.test(String(action?.slug ?? action?.id ?? "").toLowerCase())) return true;
  const traits = (Array.isArray(entity?.traits) ? entity.traits : []).map((trait) => String(trait?.slug ?? trait).toLowerCase());
  return traits.includes("animal");
}

function hasNeededHealingRecipient(context, profile, action, { ignoreRange = false, threshold = 0.5 } = {}) {
  if (hpPercent(profile) < threshold && !hasCondition(profile, "healed") && healingRecipientAllowed(action, profile)) return true;
  return contextAllies(context).some((ally) =>
    healingRecipientAllowed(action, ally)
    && entityNeedsHealing(ally, threshold)
    && (ignoreRange || !healingRangeKnown(action) || !Number.isFinite(Number(ally?.distance)) || inActionReach(profile, action, ally)),
  );
}

// A dying ally this heal can't reach from here, when nobody in reach needs it as much: a lightly
// hurt creature next to you must not hide a dying ally across the room. The planner may Stride to
// them, then heal. (A conscious ally below half HP keeps the normal heal gate: the experts split on
// walking off for one.)
export function outOfReachHealingPatient(context, profile, action) {
  if (!healingRangeKnown(action)) return null;
  const dying = (entity) => hasCondition(entity, "dying");
  const hp = (entity) => hpPercent(entity);
  const patient = contextAllies(context)
    .filter((ally) => Number.isFinite(Number(ally?.distance)) && healingRecipientAllowed(action, ally)
      && !hasCondition(ally, "healed") && dying(ally) && !inActionReach(profile, action, ally))
    .toSorted((left, right) => Number(dying(right)) - Number(dying(left)) || hp(left) - hp(right))[0] ?? null;
  if (!patient) return null;
  const inReach = [
    ...(healingRecipientAllowed(action, profile) && !hasCondition(profile, "healed") ? [profile] : []),
    ...contextAllies(context).filter((ally) => healingRecipientAllowed(action, ally) && !hasCondition(ally, "healed")
      && Number.isFinite(Number(ally?.distance)) && inActionReach(profile, action, ally)),
  ];
  const asNeedy = inReach.some((entity) => (dying(entity) || hp(entity) < 0.5)
    && (dying(entity) || !dying(patient)) && (dying(entity) !== dying(patient) || hp(entity) <= hp(patient)));
  return asNeedy ? null : patient;
}

// Someone in reach is hurt, just not badly (above half HP). Not worth a turn on its own, but the
// player may still want it: keep the heal listed, scored below zero (see scoring.js).
export function healingNotUrgent(context, profile, action) {
  return !hasExplicitPlayerHealerPreference(context)
    && !hasNeededHealingRecipient(context, profile, action, { threshold: 0.5 })
    && hasNeededHealingRecipient(context, profile, action, { threshold: 1 });
}

// For an explicit Healer: nobody below 75% (or dying/bleeding) in range, so this heal would be wasted.
export function healingIsIdle(context, profile, action) {
  return hasExplicitPlayerHealerPreference(context)
    && !hasNeededHealingRecipient(context, profile, action, { ignoreRange: true, threshold: 0.75 });
}

function actorType(context) {
  return String(
    context?.profile?.actorType
      ?? context?.actor?.profile?.actorType
      ?? context?.actor?.document?.type
      ?? context?.actor?.type
      ?? "",
  ).toLowerCase();
}

function hasExplicitPlayerHealerPreference(context) {
  const type = actorType(context);
  if (!type || type === "npc") return false;
  return resolveTacticPersonality(context)?.role === "healer";
}

// "or you are wielding a weapon with the grapple trait": a held weapon with that trait stands in for
// the free hand.
function heldWeaponHasTrait(context, trait) {
  if (!trait) return false;
  const actor = contextActorDocument(context);
  return Array.from(actor?.itemTypes?.weapon ?? []).some((weapon) =>
    weapon?.system?.equipped?.carryType === "held"
      && (weapon?.system?.traits?.value ?? []).map((value) => String(value).toLowerCase()).includes(trait));
}

// A held weapon matching a parsed "you're wielding ..." requirement. Without an actor document (unit
// contexts) the requirement can't be checked and is assumed met.
// PF2e ammunition tracking: a reload weapon with nothing loaded. Untracked weapons count as loaded.
function weaponLoaded(actor, weapon) {
  const strike = Array.from(actor?.system?.actions ?? []).find((entry) => entry?.item?.id === weapon?.id);
  const ammunition = strike?.ammunition;
  if (ammunition?.requiresReload !== true || !Array.isArray(ammunition?.loaded)) return true;
  return ammunition.loaded.some((round) => Number(round?.quantity ?? 1) > 0);
}

export function heldWeaponMeets(context, requirement) {
  const actor = contextActorDocument(context);
  const items = actor?.items?.contents ?? Array.from(actor?.items ?? []);
  if (!actor || !items.length) return true;
  const held = items.filter((item) => item?.system?.equipped?.carryType === "held");
  const weapons = held.filter((item) => item?.type === "weapon");
  const match = weapons.find((weapon) => {
    const traits = (weapon?.system?.traits?.value ?? []).map((value) => String(value).toLowerCase());
    const hands = Number(weapon?.system?.equipped?.handsHeld ?? weapon?.handsHeld ?? 1);
    const ranged = Number(weapon?.system?.range) > 0 || weapon?.isRanged === true;
    if (requirement.trait && !traits.includes(requirement.trait)) return false;
    if (requirement.hands === 1 && hands > 1) return false;
    if (requirement.kind === "ranged" && !ranged) return false;
    if (requirement.kind === "melee" && ranged) return false;
    if (requirement.groups && !requirement.groups.includes(String(weapon?.system?.group ?? "").toLowerCase())) return false;
    if (requirement.loaded && !weaponLoaded(actor, weapon)) return false;
    return true;
  });
  if (!match) return false;
  return !requirement.nothingElse || held.length === 1;
}

// A stowed wand or scroll, both hands full: drawing it needs a hand let go of first.
export function consumableNeedsHand(context, action, profile) {
  const consumable = action?.consumableItem;
  if (!consumable) return false;
  // PF2e's handsFree leaves a held shield out; its "really" count is what a wand needs.
  const reallyFree = Number(contextActorDocument(context)?.system?.hands?.free?.really);
  const handsForItem = Number.isFinite(reallyFree) ? reallyFree : Number(profile?.handsFree);
  return Number.isFinite(handsForItem) && handsForItem < 1
    && consumable?.system?.equipped?.carryType !== "held"
    && /held/.test(String(consumable?.system?.usage?.value ?? "held-in-one-hand"));
}

export function blockedCandidateResult(context, action, {
  role,
  target,
  profile,
  siblingSpells,
  backingStrikes,
  siblingActions,
} = {}) {
  // "Make a melee Strike" (Combat Assessment) with only a bow in hand: no such Strike to make.
  if (action?.activityProfile?.meleeStrikeOnly === true && Array.isArray(siblingActions)
    && !siblingActions.some((sibling) => sibling?.source === "strike" && sibling.available !== false && !isRangedStrike(sibling))) {
    return blockedAction(action, t("ScoreReason.NeedsMeleeStrike", "{name} needs a melee Strike.", { name: action.name }));
  }
  // Coordinating Maneuvers: the squadmate Steps and can Reposition only "if they end this movement next to an
  // opponent". No squadmate within a Step of a foe (and in the banner's 30-ft aura): it does nothing.
  if (/(?:^|-)coordinating-maneuvers$/.test(slugText(action?.slug ?? action?.name)) && !squadmateCanStepToFoe(context)) {
    return blockedAction(action, t("ScoreReason.NoSquadmateNearFoe", "No squadmate can Step next to an opponent."));
  }
  // "Requirements You are wielding a shield" (Shields of the Spirit) with no shield equipped.
  const hasShield = profile?.hasShield ?? context?.profile?.hasShield ?? context?.actor?.profile?.hasShield;
  if (hasShield === false && requiresWieldedShield(action)) {
    return blockedAction(action, t("ScoreReason.NeedsShield", "{name} needs a shield in hand.", { name: action.name }));
  }
  // Rage: "Requirements You aren't fatigued or raging."
  if (slugText(action?.slug ?? "") === "rage") {
    const state = profile?.combatState ?? readCombatState(contextActorDocument(context));
    if (state?.rageActive === true) return blockedAction(action, t("ClassTactic.RageIsAlreadyActive", "Rage is already active."));
  }
  // Both hands full (a crossbow, or rapier and dagger): a fist means letting go, and re-gripping a
  // two-handed weapon costs an action. Use the weapons in hand instead.
  const item = action?.item;
  if ((item?.slug === "basic-unarmed" || item?.id === "xxPF2ExUNARMEDxx") && Number(profile?.handsFree) === 0
    && String(profile?.actorType ?? "").toLowerCase() !== "npc") {
    return blockedAction(action, t("ScoreReason.HandsFull", "Both hands are full."));
  }
  // Take Cover is always in Browse, but Auto-fill only plans it behind cover it can see.
  if (action?.slug === "take-cover" && action.activityProfile?.requiresProneCover !== true
    && action.activityProfile?.towerShieldCover !== true) {
    return blockedAction(action, t("ScoreReason.NoVisibleCover", "No cover Auto-fill can see (prone or a tower shield)."));
  }
  // Covered Reload Takes Cover or Hides first, which needs the same cover (prone, a tower shield).
  if (action?.slug === "covered-reload" && !hasCondition(profile, "prone") && profile?.hasTowerShield !== true) {
    return blockedAction(action, t("ScoreReason.NoVisibleCover", "No cover Auto-fill can see (prone or a tower shield)."));
  }
  // A lasting self-only spell (Untamed Shift, 1 minute) whose own effect is still on the caster: casting it again
  // only spends the slot or Focus Point.
  if (role !== "buff" && selfSpellEffectActive(context, action, profile)) {
    return blockedAction(action, t("ScoreReason.BuffAlreadyActive", "Everyone in reach already has {name}.", { name: action.name }));
  }
  if ((role === "buff" || action?.activityProfile?.spellBuff === true) && !isSummonBuff(action)
    && action?.activityProfile?.spellshape !== true && buffAlreadyCoversEveryone(context, action)) {
    return blockedAction(action, t("ScoreReason.BuffAlreadyActive", "Everyone in reach already has {name}.", { name: action.name }));
  }
  if (isSummonBuff(action) && !summonedRecipients(context, action).length) {
    return blockedAction(action, t("ScoreReason.NoSummonedRecipient", "No living creature you summoned is in range."));
  }
  if (
    action.activityProfile?.requiresDualBackingStrike === true
    && (!Array.isArray(backingStrikes) || backingStrikes.length < 2)
  ) {
    return blockedAction(action, t("ScoreReason.RequiresTwoHeldMeleeWeapons", "Requires two held melee weapons."));
  }

  const handsFree = Number(profile?.handsFree);
  if (action.activityProfile?.requiresFreeHand === true && Number.isFinite(handsFree) && handsFree < 1
    && !heldWeaponHasTrait(context, action.activityProfile?.freeHandOrWeaponTrait) && !canReleaseGrip(profile, action)) {
    return blockedAction(action, t("Avail.NoFreeHand", "No free hand available."));
  }
  // A wand or scroll is activated from the hand: with both hands full (weapon and shield) and the
  // item stowed, it can't be cast this turn -- unless a free Release (a two-handed grip, or a
  // one-handed weapon dropped) frees the hand for it.
  if (consumableNeedsHand(context, action, profile) && !canFreeHandForItem(profile)) {
    return blockedAction(action, t("Avail.NoFreeHand", "No free hand available."));
  }
  // Unleash Psyche: "you Cast a Spell on your previous turn, and you aren't Stupefied" -- never in
  // round 1, never while it's already unleashed or the stupefied backlash lasts.
  if (/(?:^|-)unleash-psyche$/.test(slugText(action.slug ?? action.name))) {
    const state = profile?.combatState ?? readCombatState(contextActorDocument(context));
    const round = Number(context?.combat?.round ?? globalThis.game?.combat?.round);
    if (state?.unleashPsycheActive === true || hasCondition(profile, "stupefied") || (Number.isFinite(round) && round <= 1)) {
      return blockedAction(action, t("ScoreReason.PsycheNotReady", "Unleash Psyche needs a spell cast last turn and no stupefied backlash."));
    }
  }
  // "Requirements You are grabbed or restrained" (Break Free): only while you are.
  const selfConditions = action.activityProfile?.requiresSelfConditionAny;
  if (Array.isArray(selfConditions) && selfConditions.length && !selfConditions.some((condition) => hasCondition(profile, condition))) {
    return blockedAction(action, t("ScoreReason.RequiresSelfCondition", "Only while you are {conditions}.", { conditions: selfConditions.join(" or ") }));
  }

  // "Requirements You're wielding a combination weapon / a firearm in one hand ...": the weapon in hand decides.
  const heldRequirement = action.activityProfile?.requiresHeldWeapon;
  if (heldRequirement && !heldWeaponMeets(context, heldRequirement)) {
    return blockedAction(action, t("ScoreReason.RequiresHeldWeapon", "{name} needs a different weapon in hand.", { name: action.name }));
  }

  if (action.slug === "demoralize" && !target && attackableEnemies(context).some(hasDemoralizeImmunity)) {
    return blockedAction(action, t("ScoreReason.TargetIsTemporarilyImmune", "Target is temporarily immune to Demoralize."));
  }

  // See the Unseen, See Invisibility, Truesight: only worth casting when an enemy is actually hidden
  // from you (invisible, hidden or undetected).
  if (/(?:^|-)(?:see-the-unseen|see-invisibility|truesight|true-seeing)$/.test(slugText(action.slug ?? action.name))
    && !contextEnemies(context).some((enemy) => ["hidden", "undetected", "unnoticed"].includes(detectionState(enemy)) || hasCondition(enemy, "invisible"))) {
    return blockedAction(action, t("ScoreReason.NothingHiddenToReveal", "No enemy is hidden or invisible."));
  }

  // "Has at least one undead entity" (Undead, Attack!): only while the actor actually has one --
  // an effect or item by that name, or an ally token named for it.
  const owned = action?.gatingProfile?.requiresOwned;
  if (owned) {
    const stem = slugText(owned).replace(/(?:ies|y|s)$/, "");
    const actor = contextActorDocument(context);
    const names = [
      ...Array.from(actor?.items ?? []).map((item) => item?.name),
      ...contextAllies(context).map((ally) => ally?.name),
    ].map((name) => slugText(name ?? ""));
    if (stem && !names.some((name) => name.includes(stem))) {
      return blockedAction(action, t("ScoreReason.RequiresOwned", "Needs {thing} first.", { thing: owned }));
    }
  }

  // Dispel Magic needs a spell effect to unravel: an enemy's buff (Spell Effect: Haste...).
  // Its target is that enemy: never the caster or an ally.
  const dispellable = (enemy) => (Array.isArray(enemy?.effects) ? enemy.effects : [])
    .some((effect) => /spell[- ]effect/i.test(`${effect?.name ?? ""} ${effect?.slug ?? ""}`));
  if (/(?:^|-)dispel-magic$/.test(slugText(action.slug ?? action.name))
    && !(target ? contextEnemies(context).some((enemy) => enemy?.id === target?.id && dispellable(enemy)) : contextEnemies(context).some(dispellable))) {
    return blockedAction(action, t("ScoreReason.NothingToDispel", "No enemy has a spell effect to dispel."));
  }

  // Earthbind pulls a flier down: pointless against creatures that can't fly.
  if (/(?:^|-)earthbind$/.test(slugText(action.slug ?? action.name)) && !contextEnemies(context).some(canFly)) {
    return blockedAction(action, t("ScoreReason.NoFlyingEnemy", "No enemy is flying."));
  }

  if (isExtractElementAction(action) && !target) {
    return blockedAction(action, t("ScoreReason.NoValidElementalTarget", "No valid elemental target."));
  }

  if (isExploitVulnerabilityAction(action) && !target && attackableEnemies(context).some(hasExploitVulnerabilityMark)) {
    return blockedAction(action, t("ScoreReason.TargetIsAlreadyExploited", "Target is already exploited."));
  }

  if (isHuntPreyAction(action)) {
    const state = profile?.combatState ?? readCombatState(contextActorDocument(context));
    const markedUuids = Array.isArray(state?.huntedPreyTokenUuids) ? state.huntedPreyTokenUuids : [];
    const livingPrey = livingMarkedTarget(context, markedUuids, "hunted-prey");
    if (!target && (livingPrey || (state?.huntedPreyActive === true && markedUuids.length === 0))) {
      return blockedAction(action, t(
        "ScoreReason.CurrentHuntedPreyOnlyTarget",
        "Current hunted prey is already designated; no other valid prey target.",
      ));
    }
  }

  const targetMark = action.activityProfile?.targetMark;
  if (targetMark && !target && attackableEnemies(context).some((enemy) => targetHasMarkState(enemy, targetMark))) {
    const label = targetMarkLabel(targetMark);
    return blockedAction(action, t("ScoreReason.TargetAlreadyHas", "Target already has {label}.", { label }));
  }

  if (isChannelElementsAction(action) && kineticAuraActive(context, profile)) {
    return blockedAction(action, t("ScoreReason.KineticAuraAlreadyActive", "Kinetic aura already active; Channel Elements is redundant."));
  }

  if (isRangeBuffSetup(action) && !rangeBuffIsNeeded(context, siblingSpells)) {
    return blockedAction(action, t("ScoreReason.NoSpellNeedsExtraRange", "No castable spell currently lacks a target in range."));
  }

  if (isStanceAction(action) && activeStanceCount(context, profile) > 0) {
    return blockedAction(action, t("ScoreReason.StanceAlreadyActive", "A stance is already active."));
  }
  if (isStanceAction(action)) {
    const missing = missingStanceRequirement(action, contextActorDocument(context));
    if (missing) return blockedAction(action, missing);
  }

  // A heal nobody here can receive at all (Heal Animal with no animal in the party).
  if (role === "healing" && !healingRecipientAllowed(action, profile)
    && !contextAllies(context).some((ally) => healingRecipientAllowed(action, ally))) {
    return blockedAction(action, t("ScoreReason.NoValidHealingRecipient", "No creature here can receive {name}.", { name: action.name }));
  }
  const explicitHealer = hasExplicitPlayerHealerPreference(context);
  const healingThreshold = explicitHealer ? 0.75 : 0.5;
  // An explicit Healer keeps its heals listed when nobody needs one (scored below zero by
  // healingIsIdle); a patient out of reach still blocks it, for everyone.
  const outOfReachOnly = !hasNeededHealingRecipient(context, profile, action, { threshold: healingThreshold })
    && hasNeededHealingRecipient(context, profile, action, { ignoreRange: true, threshold: healingThreshold });
  // Only a heal with nobody hurt in reach at all is unusable; a lightly hurt patient keeps it listed.
  const someoneHurtInReach = hasNeededHealingRecipient(context, profile, action, { threshold: 1 });
  if (role === "healing" && (outOfReachOnly || !explicitHealer) && !someoneHurtInReach
    && !hasNeededHealingRecipient(context, profile, action, { threshold: healingThreshold })) {
    const hasOutOfReachRecipient = healingRangeKnown(action)
      && hasNeededHealingRecipient(context, profile, action, { ignoreRange: true, threshold: healingThreshold });
    return blockedAction(action, hasOutOfReachRecipient
      ? t("ScoreReason.NoBadlyInjuredHealingTargetInReach", "No badly injured healing target is in reach.")
      : t("ScoreReason.NoAllyIsBadly", "No ally is badly injured."));
  }

  if (isEidolonOnlySpell(action) && !context?.eidolons?.length) {
    return blockedAction(action, t("ScoreReason.NoEidolonOnBoard", "No eidolon on the board to take {spell}.", { spell: action.name }));
  }
  // The reader found no eidolon actor for this summoner (null, not just unread): manifesting brings nothing.
  if (action.activityProfile?.manifestsCompanion && context?.unmanifestedEidolon === null && !context?.eidolons?.length) {
    return blockedAction(action, t("ScoreReason.NoEidolonActorLinked", "No eidolon actor linked to this summoner."));
  }
  // Tandem actions (Act Together, Tandem Strike, Tandem Movement) are you and your eidolon acting as one.
  if (action.activityProfile?.tandem && !context?.eidolons?.length && profile?.combatState?.eidolonManifested !== true) {
    return blockedAction(action, t("ScoreReason.TandemNeedsEidolon", "{name} needs a manifested eidolon.", { name: action.name }));
  }

  if (action.source === "strike" && !target) {
    return blockedAction(action, t("ScoreReason.NoValidEnemyTarget", "No valid enemy target."));
  }

  if (isAttackLikeAction(action, role) && !isAreaAction(action, role) && !target) {
    return blockedAction(action, t("ScoreReason.NoAttackableEnemyTarget", "No attackable enemy target."));
  }

  if (requiresTargetableEnemy(action, role) && !target) {
    return blockedAction(action, t("ScoreReason.NoTargetableEnemyTarget", "No targetable enemy target."));
  }

  if (role === "area-damage" && !attackableEnemies(context).length) {
    return blockedAction(
      action,
      t("ScoreReason.NoAttackableEnemyTarget", "No attackable enemy target."),
      { activityProfile: { ...action.activityProfile, areaPlacementCenter: null, areaPlacementAimPoint: null } },
    );
  }

  if (action.source === "strike" && target && !inRange(action, target)) {
    return blockedAction(action, t("ScoreReason.TargetIsOutOf", "Target is out of range."));
  }

  return null;
}
