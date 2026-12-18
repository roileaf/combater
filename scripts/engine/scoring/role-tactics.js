import { scoredAreaPlacement } from "./area.js";
import { canvasGridDistance, canvasGridSize } from "../../rules/canvas-geometry.js";
import { aggroProfile } from "../../rules/aggro.js";
import {
  actionGrantsQuickened,
  bestBuffRecipient,
  isPrimarySpellcaster,
  isStrikeOrStrideQuickening as hasteOnlyStrikesOrStrides,
  targetAlreadyHasBuff,
} from "./buffs.js";
import { attackableEnemies } from "./targets.js";
import { contextAllies, contextEnemies } from "../target-pool.js";
import { seriousFight } from "./spells.js";
import { healingRecipientAllowed } from "./gates.js";
import {
  canUseTargetDefenses,
  damageAdjustment,
  damageAverage,
  hasAnyCondition,
  hasCondition,
  hasRequiredCondition,
  hpPercent,
  inRange,
  isAreaAction,
  maxRange,
  saveScoreDelta,
  targetFullyImmuneToDamage,
} from "./facts.js";
import {
  activityMoveReach,
  enemyInMelee,
  inActionReach,
  inProfileReach,
  isCurated,
  nearbyCorpse,
  plural,
  profileReach,
  selfReference,
  strikeDamageScore,
} from "./tactic-helpers.js";
import { pf2eSave, t } from "../../i18n.js";
import { W } from "../planner/weights.js";

function saveIntelCategory(action) {
  return action?.saveProfile?.stat === "perception" ? "perception" : "saves";
}

// Only something that gives back Hit Points brings a dying ally back up; Clear Mind or Cleanse
// Affliction remove conditions and leave them at 0 HP.
// Past each damage cap, a bigger spell still scores more, at half rate: a rank-5 Cone of Cold
// (about 42 damage) has to beat a cantrip that already reaches the cap at 9th level.
function damageTail(average, cap) {
  return Math.round(Math.min(60, Math.max(0, Number(average) - cap)) * 0.5);
}

export function restoresHitPoints(action) {
  const slug = String(action?.slug ?? "").toLowerCase();
  if (/^(heal|harm|soothe|vital-beacon|life-boost|breath-of-life|heal-companion|battle-medicine|treat-wounds)$/.test(slug)) return true;
  const item = action?.effectiveItem ?? action?.item;
  const text = String(item?.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
  return /\b(?:regains?|restores?|heals?)\b[^.]{0,80}\bhit points\b|\bhit points\b[^.]{0,40}\b(?:regain|restored)\b|@damage\[[^\]]*healing/.test(text);
}

// Battle Medicine / Treat Wounds heal by the DC the healer can reliably hit: trained DC 15 2d8,
// expert DC 20 +10, master DC 30 +30, legendary DC 40 +50; about 85% of attempts succeed.
const MEDICINE_HEAL_BY_RANK = [0, 9, 19, 39, 59];
const MEDICINE_SUCCESS = 0.85;

// The HP a heal restores on average, or null when it can't be read.
export function healAmount(action, profile) {
  const slug = String(action?.slug ?? "").toLowerCase();
  if (/(?:^|-)(?:battle-medicine|treat-wounds)$/.test(slug)) {
    const rank = Math.max(0, Math.min(4, Number(profile?.skills?.medicine?.rank) || 0));
    return rank ? MEDICINE_HEAL_BY_RANK[rank] * MEDICINE_SUCCESS : null;
  }
  const average = Number(damageAverage(action));
  return Number.isFinite(average) && average > 0 ? average : null;
}

// Points per HP restored, by the patient's HP share: nothing when barely scratched, 1 when lightly
// hurt, 2 at half, rising to 7 as they near a hit from dropping (a fifth of their HP).
export function healUrgencyPerHp(share) {
  const value = Number(share);
  if (!Number.isFinite(value) || value >= 0.75) return 0;
  if (value > 0.5) return 1;
  return 2 + 5 * Math.min(1, (0.5 - value) / 0.3);
}

function hpOf(entity) {
  const value = Number(entity?.hp?.value ?? entity?.hpValue);
  const max = Number(entity?.hp?.max ?? entity?.maxHp ?? entity?.hpMax);
  return Number.isFinite(value) && Number.isFinite(max) && max > 0 ? { value, max } : null;
}

// A heal that restores under a quarter of the patient's HP barely changes whether they drop: a
// Moderate Elixir of Life (~25 HP) on a level-17 ally with 229 HP is a tenth. Scales the heal's
// value down in proportion; 1 when the amount or the patient's HP can't be read.
const MEANINGFUL_HEAL_SHARE = 0.25;
export function healShareFactor(action, profile, patient) {
  const amount = healAmount(action, profile);
  const hp = hpOf(patient);
  if (!amount || !hp) return 1;
  return Math.min(1, amount / hp.max / MEANINGFUL_HEAL_SHARE);
}

// What restoring the patient's HP is worth: the amount (capped by what's missing) times urgency.
function healValue(action, profile, patient) {
  const amount = healAmount(action, profile);
  if (!amount) return 0;
  const hp = hpOf(patient);
  const restored = hp ? Math.min(amount, Math.max(0, hp.max - hp.value)) : amount;
  return Math.min(W.healValueCap, Math.round(restored * healUrgencyPerHp(hpPercent(patient)) * healShareFactor(action, profile, patient)));
}

// Who this heal goes to (the step's own target): a dying ally in reach, Stabilize's dying ally
// anywhere, a bleeding ally, then the most hurt of an injured ally in reach and yourself.
export function healingPatient(context, action) {
  const profile = context?.profile ?? context?.actor?.profile ?? {};
  const rangeKnown = action?.targetingProfile?.reach === true || Number(action?.targetingProfile?.maxRange) > 0
    || String(action?.skill ?? action?.statistic ?? "").toLowerCase() === "medicine";
  const ally = (entity) => ({ type: "ally", entity });
  // In range, and not already healed earlier in this plan: spread heals across the party.
  const healingAllies = contextAllies(context)
    .filter((entry) => !rangeKnown || !Number.isFinite(Number(entry?.distance)) || inActionReach(profile, action, entry))
    .filter((entry) => !hasCondition(entry, "healed"))
    .filter((entry) => healingRecipientAllowed(action, entry));
  const dying = healingAllies.find((entry) => hasCondition(entry, "dying"));
  if (dying) return ally(dying);
  // Stabilize has no one else to go to: name the dying ally even out of reach (a Stride comes first).
  if (/(?:^|-)stabilize$/.test(String(action?.slug ?? action?.id ?? "").toLowerCase())) {
    const farDying = contextAllies(context).filter((entry) => hasCondition(entry, "dying") && healingRecipientAllowed(action, entry))
      .toSorted((left, right) => (Number(left?.distance) || Infinity) - (Number(right?.distance) || Infinity))[0];
    if (farDying) return ally(farDying);
  }
  const bleeding = healingAllies.find((entry) => hasCondition(entry, "persistent-bleed"));
  if (bleeding) return ally(bleeding);
  const injuredAlly = healingAllies
    .filter((entry) => hpPercent(entry) < 0.75)
    .toSorted((left, right) => hpPercent(left) - hpPercent(right))[0];
  const selfHurt = hpPercent(profile) < 0.75 && !hasCondition(profile, "healed");
  if (injuredAlly && (!selfHurt || hpPercent(injuredAlly) < hpPercent(profile))) return ally(injuredAlly);
  return { type: "self", entity: profile };
}

function healingTactic(acc, { context, action, profile }) {
  if (!isCurated(action)) return;
  // Valued for the creature the heal actually goes to, not the neediest one anywhere on the board.
  const patient = healingPatient(context, action);
  const toSelf = patient.type === "self";
  // Restoring HP to a dying ally beats Stabilize (+40), which leaves them unconscious at 0 HP.
  const slug = String(action?.slug ?? "").toLowerCase();
  const dying = !toSelf && hasCondition(patient.entity, "dying") ? patient.entity : null;
  if (dying && !/stabilize/.test(slug) && restoresHitPoints(action)) {
    // More HP back is a bigger buffer before the next hit drops them again; the heal value below
    // is capped, and on a creature at 0 HP every heal reaches the cap. Measured against their max HP,
    // or the healer's own when an ally's isn't shown (party members are the same level).
    const amount = healAmount(action, profile);
    const hp = hpOf(dying) ?? hpOf(profile);
    acc.score += 50 + (amount && hp ? Math.min(40, Math.round((amount / hp.max) * 100)) : 0);
    acc.reasons.push(t("ScoreReason.HealsDyingAlly", "Brings {name} back up.", { name: dying.name }));
  }
  const injuredAlly = !toSelf && !hasCondition(patient.entity, "dead") && hpPercent(patient.entity) < 0.5 ? patient.entity : null;
  if (toSelf && hpPercent(profile) < 0.5) {
    const share = healShareFactor(action, profile, profile);
    acc.score += Math.round(34 * share) + healValue(action, profile, profile);
    acc.reasons.push(t("ScoreReason.BadlyInjured", "{name} is badly injured.", { name: selfReference(context).name }));
    // Near death, healing yourself beats one more attack: the next hit ends your turns entirely.
    if (hpPercent(profile) < 0.25 && restoresHitPoints(action)) {
      acc.score += Math.round(40 * share);
      acc.reasons.push(t("ScoreReason.HealSelfCritical", "{name} could drop on the next hit.", { name: selfReference(context).name }));
    }
  } else if (injuredAlly) {
    const share = healShareFactor(action, profile, injuredAlly);
    acc.score += Math.round(34 * share) + healValue(action, profile, injuredAlly);
    acc.reasons.push(t("ScoreReason.BadlyInjured", "{name} is badly injured.", { name: injuredAlly.name }));
    // An ally one hit from going down: as urgent as healing yourself at that point.
    if (hpPercent(injuredAlly) < 0.25 && restoresHitPoints(action)) {
      acc.score += Math.round(60 * share);
      acc.reasons.push(t("ScoreReason.HealAllyCritical", "{name} could drop on the next hit.", { name: injuredAlly.name }));
    }
  } else {
    acc.score -= 10;
    acc.reasons.push(t("ScoreReason.NoAllyIsBadly", "No ally is badly injured."));
  }
  // The 2-action Heal adds 8 HP per rank on top of the dice, from 30 ft: worth more than the touch
  // version when someone needs it.
  if (/^(heal|harm)$/.test(slug) && Number(action?.actionCost) === 2 && (dying || injuredAlly || (toSelf && hpPercent(profile) < 0.5))) {
    const bonus = 8 * (Number(action?.castRank ?? action?.rank) || 1);
    acc.score += Math.min(40, 10 + bonus);
    acc.reasons.push(t("ScoreReason.HealBonus", "Adds {bonus} HP over the touch version.", { bonus }));
  }
  // An area heal (3-action Heal) is worth it when it reaches several hurt allies at once.
  if (action?.targetingProfile?.area === true) {
    const radius = Number(action.targetingProfile.maxRange) || 30;
    const hurt = contextAllies(context).filter((ally) => hpPercent(ally) < 0.75
      && (!Number.isFinite(Number(ally?.distance)) || Number(ally.distance) <= radius)).length
      + (hpPercent(profile) < 0.75 ? 1 : 0);
    if (hurt >= 2) {
      acc.score += (hurt - 1) * 22;
      acc.reasons.push(t("ScoreReason.HealsSeveral", "Heals {count} hurt creatures at once.", { count: hurt }));
    } else {
      acc.score -= 20;
    }
  }
}

function damageTactic(acc, { action, target, targetDamageAdjustment }) {
  if (!isCurated(action) || !(target && inRange(action, target) && !action.activityProfile?.drawsWeapon)) return;
  const average = damageAverage(action);
  acc.score += Number.isFinite(average) ? 18 + Math.min(28, Math.round(average * 1.2)) + damageTail(average, 28 / 1.2) : 18;
  acc.reasons.push(t("ScoreReason.CanDamage", "{action} can damage {target}.", { action: action.name, target: target.name }));
  if (targetDamageAdjustment) {
    acc.score += targetDamageAdjustment.scoreDelta;
    acc.reasons.push(...targetDamageAdjustment.reasons);
  }
  // Damage with no attack roll and no save (Force Barrage) can't miss: when it covers the HP the
  // party has seen the foe has left, it ends that foe.
  const seenHp = seenHitPoints(target);
  if (cannotMiss(action) && Number.isFinite(average) && seenHp !== null && seenHp > 0 && cheapestSureFinish(action, average, seenHp)
    && !(Number(targetDamageAdjustment?.scoreDelta) < 0)) {
    acc.score += W.sureFinishBonus;
    acc.reasons.push(t("ScoreReason.SureFinish", "Can't miss and covers the {hp} HP {target} has left.", { hp: Math.round(seenHp), target: target.name }));
  }
}

// Its average covers the HP left, and (for a spell that grows with actions, Force Barrage) one action
// fewer would not: the cheapest cast that ends the foe, so the rest of the turn goes to another foe.
function cheapestSureFinish(action, average, seenHp) {
  if (!(average >= seenHp)) return false;
  const cost = Number(action?.actionCost);
  if (action?.activityProfile?.damageScalesWithActions !== true || !(cost > 1)) return true;
  return !(average * (cost - 1) / cost >= seenHp);
}

// The foe's remaining HP as the party has seen it (its health band), or null.
function seenHitPoints(target) {
  const seen = Number(target?.hpValue);
  return Number.isFinite(seen) ? seen : null;
}

// No attack roll and no saving throw: the damage simply happens.
function cannotMiss(action) {
  const traits = [...(action?.traits ?? []), ...(action?.activityProfile?.traits ?? [])].map((trait) => String(trait).toLowerCase());
  if (traits.includes("attack") || action?.activityProfile?.spellAttack === true || action?.attack === true) return false;
  if (action?.saveProfile || action?.source === "strike" || action?.activityProfile?.includesStrike === true) return false;
  return action?.activityProfile?.spell === true;
}

function setupTactic(acc, { action, target }) {
  if (!isCurated(action) || !target) return;
  acc.score += action.activityProfile?.precisionDamageSetup ? 28 : 20;
  if (action.activityProfile?.createsConsumable === true) {
    acc.reasons.unshift(t("ScoreReason.QuickAlchemyCreatesAlchemicalTool", "{p0} creates a short-lived alchemical tool for this turn.", { p0: action.name }));
  } else {
    acc.reasons.unshift(t("ScoreReason.SetsUpStrongerFollowUp", "{p0} sets up stronger follow-up attacks.", { p0: action.name }));
  }
}

function mobilityTactic(acc, { context, action, profile, target }) {
  if (!isCurated(action)) return;
  const strideCount = Number(action.activityProfile?.strideCount ?? 1);
  const distance = Number(target?.distance ?? Infinity);
  const moveReach = activityMoveReach(profile, action, strideCount);
  if (action.activityProfile?.retreat && enemyInMelee(context)) {
    acc.score += 24;
    acc.reasons.unshift(t("ScoreReason.CanDisengageFromMelee", "{p0} can disengage from melee.", { p0: action.name }));
  } else if (target && distance > profileReach(profile) && distance <= moveReach) {
    acc.score += 18;
    acc.reasons.unshift(t("ScoreReason.CanImprovePositionToward", "{p0} can improve position toward {p1}.", { p0: action.name, p1: target.name }));
  } else {
    acc.score += 8;
    acc.reasons.unshift(t("ScoreReason.ImprovesPosition", "{p0} improves position.", { p0: action.name }));
  }
  if (action.activityProfile?.safeMovement) {
    acc.score += 6;
    acc.reasons.push(t("ScoreReason.MovementReducesReactionRisk", "Movement reduces reaction risk."));
  }
}

function drainTactic(acc, { action, profile, target }) {
  if (!isCurated(action) || !target) return;
  const required = action.activityProfile?.requiresAnyTargetCondition ?? [];
  if (required.length && !hasAnyCondition(target, required)) {
    acc.score -= 28;
    acc.reasons.unshift(t("ScoreReason.NeedsAGrabbedRestrainedParalyzed", "{p0} needs a grabbed, restrained, paralyzed, or unconscious target.", { p0: action.name }));
  } else {
    acc.score += hpPercent(profile) < 0.5 ? 58 : 42;
    acc.reasons.unshift(t("ScoreReason.CanDrainAndRecoverHit", "{p0} can drain {p1} and recover Hit Points.", { p0: action.name, p1: target.name }));
  }
}

function selfHealingTactic(acc, { context, action, profile }) {
  if (!isCurated(action)) return;
  const corpse = nearbyCorpse(context, profile);
  if (action.activityProfile?.requiresCorpse && !corpse) {
    acc.score -= 24;
    acc.reasons.unshift(t("ScoreReason.NeedsAnAdjacentCorpse", "{p0} needs an adjacent corpse.", { p0: action.name }));
  } else {
    acc.score += hpPercent(profile) < 0.5 ? 46 : 20;
    acc.reasons.unshift(corpse ? t("ScoreReason.CanUse", "{p0} can use {p1}.", { p0: action.name, p1: corpse.name }) : t("ScoreReason.CanRecoverHitPoints", "{p0} can recover Hit Points.", { p0: action.name }));
  }
}

function resourceRecoveryTactic(acc, { action }) {
  if (!isCurated(action)) return;
  acc.score += 8;
  acc.reasons.unshift(t("ScoreReason.CanRecoverAnExpendedCombat", "{p0} can recover an expended combat resource.", { p0: action.name }));
}

function transformationTactic(acc, { action }) {
  if (!isCurated(action)) return;
  acc.score += 6;
  acc.reasons.unshift(t("ScoreReason.MayAlterMovementOrAttack", "{p0} may alter movement or attack options.", { p0: action.name }));
}

// Points per point of average damage, for each enemy the area catches. An NPC's breath weapon is its
// big turn: at the spell rate a breath over four PCs (about 65 expected damage) scored below Draconic
// Frenzy's three Strikes on one (about 45). Raising it for spells too threw area spells over better turns.
const AREA_DAMAGE_PER_ENEMY = 0.6;
const BREATH_DAMAGE_PER_ENEMY = 1.6;
// A dragon's breath (Destiny Breath, Fire Breath) over several PCs out-damages its Draconic Frenzy on one
// (about 49 vs 36 expected), yet at 1.6 it lost to Stride -> Frenzy. Over two PCs the two are about even and
// pilot GMs Frenzied, so the higher rate starts at three. Other creature areas (Ice Dart, Sandstorm Wrath)
// keep 1.6: raising them pulled Snow Oni and Mummy off their melee.
const TRUE_BREATH_DAMAGE_PER_ENEMY = 3;
const TRUE_BREATH_MIN_CAUGHT = 3;

// A creature's own area ability (a breath weapon, a Snow Oni's Falling Frozen Lightning), not a spell.
function npcAreaAbility(action, profile) {
  if (action?.activityProfile?.npcFamily === "breath-weapon") return true;
  // A kineticist's impulses aren't spells either: only a creature's own abilities.
  return profile?.actorType === "npc" && action?.source === "system-inferred" && action?.activityProfile?.spell !== true && !String(action?.source ?? "").startsWith("spell");
}

function areaDamageTactic(acc, { context, action, profile }) {
  if (!isCurated(action)) return;
  const placement = scoredAreaPlacement(action, context, {
    enemyValues: attackableEnemies(context),
    allyValues: contextAllies(context),
    maxCastRange: maxRange(action),
  });
  // A creature immune to all of the damage isn't a hit worth counting.
  const enemiesInArea = placement.enemies.filter((enemy) => !targetFullyImmuneToDamage(context, action, enemy));
  const alliesInArea = placement.allies;
  acc.areaHitCount = enemiesInArea.length;
  acc.areaPlacementCenter = placement.areaPlacementCenter;
  acc.areaPlacementAimPoint = placement.areaPlacementAimPoint;
  acc.areaPlacementOptions = placement.areaPlacementOptions;
  if (enemiesInArea.length > 0) {
    acc.score += enemiesInArea.length === 1
      ? 14
      : 34 + enemiesInArea.length * 18;
    // Every creature caught takes the damage: worth it per enemy (a basic save averages a bit over
    // half), so a 9d6 breath over three PCs outweighs two single Strikes.
    const average = damageAverage(action);
    const perEnemy = !npcAreaAbility(action, profile) ? AREA_DAMAGE_PER_ENEMY
      : /\bbreath\b/i.test(String(action?.name ?? "")) && enemiesInArea.length >= TRUE_BREATH_MIN_CAUGHT ? TRUE_BREATH_DAMAGE_PER_ENEMY
        : BREATH_DAMAGE_PER_ENEMY;
    if (Number.isFinite(average) && average > 0) acc.score += Math.round((Math.min(30, average) * perEnemy + damageTail(average, 30) * perEnemy) * enemiesInArea.length);
    const centerName = placement.centerTarget?.name ? ` near ${placement.centerTarget.name}` : "";
    acc.reasons.unshift(t("ScoreReason.CanHit", "{p0} can hit {p1} {p2}{p3}.", { p0: action.name, p1: enemiesInArea.length, p2: plural(enemiesInArea.length, "enemy", "enemies"), p3: centerName }));
  } else {
    acc.score -= 28;
    acc.reasons.unshift(t("ScoreReason.NoEnemyIsInArea", "No enemy is in {p0} area.", { p0: action.name }));
  }
  if (alliesInArea.length > 0) {
    acc.score -= alliesInArea.length * 18;
    acc.reasons.push(t(alliesInArea.length === 1 ? "ScoreReason.AlliesInAreaOne" : "ScoreReason.AlliesInAreaMany", alliesInArea.length === 1 ? "{count} ally may be in the area." : "{count} allies may be in the area.", { count: alliesInArea.length }));
  } else if (enemiesInArea.length > 1 && placement.areaPlacementCenter) {
    acc.score += 8;
    acc.reasons.push(t("ScoreReason.BestAreaPlacementAvoids", "Best area placement avoids allies."));
  }
  const saveDeltas = enemiesInArea
    .filter((enemy) => canUseTargetDefenses(context, enemy, saveIntelCategory(action)))
    .map((enemy) => saveScoreDelta(context, action, enemy, profile))
    .filter(Boolean);
  const damageDeltas = enemiesInArea
    .map((enemy) => damageAdjustment(context, action, enemy))
    .filter(Boolean);
  const tacticalDelta = Math.round(
    saveDeltas.reduce((total, entry) => total + entry.scoreDelta, 0) * 0.5
    + damageDeltas.reduce((total, entry) => total + entry.scoreDelta, 0) * 0.5,
  );
  acc.score += tacticalDelta;
  const bestSave = saveDeltas.toSorted((left, right) => right.scoreDelta - left.scoreDelta)[0];
  if (bestSave) acc.reasons.push(t("ScoreReason.AreaTargetsSave", "Area targets {save} saves ({label})", { save: pf2eSave(action.saveProfile?.stat), label: bestSave.label }));
  for (const entry of damageDeltas.slice(0, 2)) acc.reasons.push(...entry.reasons);
  soldierAreaTactics(acc, action, enemiesInArea);
}

// SF2e soldier: Suppressing Fire leaves enemies who fail the save Suppressed (-1 to attack, -10 ft
// Speed) until the soldier's next turn; Primary Target adds a free Strike with the same weapon on one
// creature in the area first (its success on the save becomes a failure on a hit).
function soldierAreaTactics(acc, action, enemiesInArea) {
  const profile = action?.activityProfile ?? {};
  if (!enemiesInArea.length) return;
  if (profile.suppressingFire === true) {
    acc.score += 6 * enemiesInArea.length;
    acc.reasons.push(t("ScoreReason.SuppressingFire", "Suppressing Fire: enemies who fail are Suppressed (-1 attack, -10 ft Speed)."));
  }
  if (profile.primaryTarget === true) {
    const average = damageAverage(action);
    acc.score += 10 + (Number.isFinite(average) && average > 0 ? Math.round(Math.min(30, average) * 0.8) : 6);
    acc.reasons.push(t("ScoreReason.PrimaryTarget", "Primary Target: a free Strike on one creature in the area first."));
  }
}

function saveDamageTactic(acc, { context, action, target, targetSaveScore, targetDamageAdjustment }) {
  if (!isCurated(action) || !target) return;
  const requiredCondition = action.activityProfile?.requiresTargetCondition;
  const needsSetup = requiredCondition && !hasRequiredCondition(target, requiredCondition);
  const average = damageAverage(action);
  acc.score += requiredCondition ? 52 : 34;
  if (Number.isFinite(average)) acc.score += Math.min(30, Math.round(average)) + damageTail(average, 30);
  acc.reasons.unshift(needsSetup
    ? t("ScoreReason.WantsATarget", "{p0} wants a {p1} target.", { p0: action.name, p1: requiredCondition })
    : t("ScoreReason.CanForceASave", "{p0} can force a {p1} save.", { p0: action.name, p1: action.saveProfile?.stat ?? "save" }));
  if (targetSaveScore) {
    acc.score += targetSaveScore.scoreDelta;
    acc.reasons.push(targetSaveScore.label);
  }
  if (targetDamageAdjustment) {
    acc.score += targetDamageAdjustment.scoreDelta;
    acc.reasons.push(...targetDamageAdjustment.reasons);
  }
  // Chain Lightning: "arcs to another creature within 30 feet of the first target, jumps to another
  // creature within 30 feet of that target, and so on." Each further foe the chain reaches takes it too.
  const perFoe = Number.isFinite(average) && average > 0 ? Math.round(Math.min(30, average) * 0.6 + damageTail(average, 30) * 0.6) : 0;
  const hop = chainHopFeet(action);
  if (hop) {
    const links = chainedFoes(context, target, hop);
    if (links.length) {
      acc.score += links.length * (18 + perFoe);
      acc.reasons.push(t("ScoreReason.ChainReaches", "The chain also reaches {count} more {noun}.", { count: links.length, noun: plural(links.length, "enemy", "enemies") }));
    }
    return;
  }
  // Weird ("any number of creatures"), or "up to 5 creatures": each other foe in range it can also
  // target takes its own save, the same as a chain link.
  const maxTargets = Number(action.targetingProfile?.maxTargets);
  if (action.targetingProfile?.targetCountFromText === true && maxTargets > 1) {
    const others = attackableEnemies(context)
      .filter((enemy) => enemy?.id !== target?.id && Number(enemy?.hpPercent ?? 1) > 0 && inRange(action, enemy))
      .slice(0, maxTargets - 1);
    if (others.length) {
      acc.score += others.length * (18 + perFoe);
      acc.reasons.push(t("ScoreReason.AlsoTargets", "Also targets {count} more {noun} in range.", { count: others.length, noun: plural(others.length, "enemy", "enemies") }));
    }
  }
}

const CHAIN_HOP_TEXT = /\b(?:arcs|jumps|leaps|chains|bounces) to another creature within (\d+) feet\b/;
// Read once per item: the description never changes during a turn, and this runs on every score.
const chainHopCache = new WeakMap();
export function chainHopFeet(action) {
  const item = action?.effectiveItem ?? action?.item;
  if (item && typeof item === "object") {
    if (!chainHopCache.has(item)) chainHopCache.set(item, readChainHopFeet(item));
    return chainHopCache.get(item);
  }
  return readChainHopFeet(item);
}

function readChainHopFeet(item) {
  const text = String(item?.system?.description?.value ?? item?.description ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
  const feet = Number(text.match(CHAIN_HOP_TEXT)?.[1]);
  return Number.isFinite(feet) && feet > 0 ? feet : null;
}

// Standing foes the chain can hop to from the first target, each within the hop of the last.
export function chainedFoes(context, first, hop) {
  const centerOf = (entity) => {
    const center = entity?.center ?? entity?.token?.center;
    return Number.isFinite(Number(center?.x)) && Number.isFinite(Number(center?.y)) ? { x: Number(center.x), y: Number(center.y) } : null;
  };
  const gridSize = canvasGridSize();
  const gridFeet = canvasGridDistance() || 5;
  const feetBetween = (left, right) => Math.hypot(left.x - right.x, left.y - right.y) / gridSize * gridFeet;
  let current = centerOf(first);
  if (!current || !(gridSize > 0)) return [];
  const pool = attackableEnemies(context)
    .filter((enemy) => enemy?.id !== first?.id && Number(enemy?.hpPercent ?? 1) > 0 && centerOf(enemy));
  const links = [];
  for (;;) {
    const next = pool
      .filter((enemy) => !links.includes(enemy) && feetBetween(current, centerOf(enemy)) <= hop)
      .toSorted((left, right) => feetBetween(current, centerOf(left)) - feetBetween(current, centerOf(right)))[0];
    if (!next) return links;
    links.push(next);
    current = centerOf(next);
  }
}

function grabTactic(acc, { action, profile, target }) {
  if (!isCurated(action) || !target) return;
  if (hasCondition(target, "grabbed") || hasCondition(target, "restrained")) {
    acc.score -= 14;
    acc.reasons.unshift(t("ScoreReason.IsAlreadyGrabbed", "{p0} is already grabbed.", { p0: target.name }));
  } else if (inProfileReach(profile, target)) {
    acc.score += 42;
    acc.reasons.unshift(t("ScoreReason.CanGrab", "{p0} can grab {p1}.", { p0: action.name, p1: target.name }));
  } else {
    acc.score -= 24;
    acc.reasons.unshift(t("ScoreReason.TargetIsOutOfReach", "{p0} target is out of reach.", { p0: action.name }));
  }
}

// Fascinated ends as soon as anyone acts hostile toward the creature or its allies (PF2e
// Fascinated condition): mid-fight, a spell whose only effect is fascination (Enthrall) is gone
// with the next attack. A Despot horde cast Enthrall over Chilling Darkness.
const LASTING_CONDITION_WORDS = /\b(?:frightened|stunned|slowed|paralyzed|immobilized|restrained|grabbed|blinded|confused|controlled|clumsy|enfeebled|stupefied|drained|sickened|dazzled|deafened|off-guard|prone|fleeing|doomed|unconscious|petrified)\b/i;
function fascinationOnly(action) {
  const text = String(action?.item?.system?.description?.value ?? action?.description ?? "").replace(/<[^>]+>/g, " ");
  return /\bfascinated\b/i.test(text) && !LASTING_CONDITION_WORDS.test(text);
}

function controlOrDebuffTactic(acc, { context, action, profile, target, targetSaveScore, role }) {
  if (!isCurated(action)) return;
  if (fascinationOnly(action)) {
    acc.score -= 70;
    acc.reasons.push(t("ScoreReason.FascinationEndsOnHostility", "{action} only fascinates; any hostile act ends it.", { action: action.name }));
  }
  if (isAreaAction(action, role)) {
    const placement = scoredAreaPlacement(action, context, {
      enemyValues: attackableEnemies(context),
      allyValues: contextAllies(context),
      maxCastRange: maxRange(action),
    });
    const enemiesInArea = placement.enemies;
    const appliedConditions = [
      action.activityProfile?.appliesCondition,
      ...(Array.isArray(action.activityProfile?.appliesConditions) ? action.activityProfile.appliesConditions : []),
    ].filter(Boolean);
    acc.areaHitCount = enemiesInArea.length;
    acc.areaPlacementCenter = placement.areaPlacementCenter;
    acc.areaPlacementAimPoint = placement.areaPlacementAimPoint;
    acc.areaPlacementOptions = placement.areaPlacementOptions;

    if (!enemiesInArea.length) {
      acc.score -= 24;
      acc.reasons.unshift(t("ScoreReason.NoEnemyIsInArea", "No enemy is in {p0} area.", { p0: action.name }));
    } else if (
      appliedConditions.length
      && enemiesInArea.every((enemy) => appliedConditions.some((condition) => hasCondition(enemy, condition)))
    ) {
      // Every creature it would catch already has the condition: recasting it does nothing new.
      acc.score -= 40;
      acc.reasons.unshift(t("ScoreReason.AreaTargetsAlreadyHave", "{p0} area targets already have {p1}.", { p0: action.name, p1: appliedConditions[0] }));
    } else {
      const centerName = placement.centerTarget?.name ? ` near ${placement.centerTarget.name}` : "";
      acc.score += (appliedConditions.length ? 30 : 22) + enemiesInArea.length * 12;
      acc.reasons.unshift(t("ScoreReason.CanAffect", "{p0} can affect {p1} {p2}{p3}.", { p0: action.name, p1: enemiesInArea.length, p2: plural(enemiesInArea.length, "enemy", "enemies"), p3: centerName }));
      const saveDeltas = enemiesInArea
        .filter((enemy) => canUseTargetDefenses(context, enemy, saveIntelCategory(action)))
        .map((enemy) => saveScoreDelta(context, action, enemy, profile))
        .filter(Boolean);
      const tacticalDelta = Math.round(
        saveDeltas.reduce((total, entry) => total + entry.scoreDelta, 0) * 0.4,
      );
      acc.score += tacticalDelta;
      const bestSave = saveDeltas.toSorted((left, right) => right.scoreDelta - left.scoreDelta)[0];
      if (bestSave) acc.reasons.push(t("ScoreReason.AreaTargetsSave", "Area targets {save} saves ({label})", { save: pf2eSave(action.saveProfile?.stat), label: bestSave.label }));
    }
  } else if (target) {
    const requiredCondition = action.activityProfile?.requiresTargetCondition;
    const appliedConditions = [
      action.activityProfile?.appliesCondition,
      ...(Array.isArray(action.activityProfile?.appliesConditions) ? action.activityProfile.appliesConditions : []),
    ].filter(Boolean);
    const appliedCondition = appliedConditions[0];
    if (requiredCondition && !hasRequiredCondition(target, requiredCondition)) {
      acc.score -= 24;
      acc.reasons.unshift(t("ScoreReason.WantsATarget", "{p0} wants a {p1} target.", { p0: action.name, p1: requiredCondition }));
    } else if (appliedConditions.some((condition) => hasCondition(target, condition))) {
      acc.score -= 10;
      acc.reasons.unshift(t("ScoreReason.AlreadyHas", "{p0} already has {p1}.", { p0: target.name, p1: appliedCondition }));
    } else {
      acc.score += appliedCondition ? 42 : 32;
      acc.reasons.unshift(t("ScoreReason.CanControl", "{p0} can control {p1}.", { p0: action.name, p1: target.name }));
      if (targetSaveScore) {
        acc.score += targetSaveScore.scoreDelta;
        acc.reasons.push(targetSaveScore.label);
      }
    }
  }
}

function reactionAttackTactic(acc, { action }) {
  if (!isCurated(action)) return;
  acc.score += 26;
  acc.reasons.unshift(t("ScoreReason.ReactionCanPunishTheCurrent", "Reaction can punish the current trigger."));
}

function defenseTactic(acc, { action, profile, pressure }) {
  if (!isCurated(action)) return;
  if (action.slug === "drop-prone") {
    // Prone only grants Off-Guard (a flat -2 circumstance penalty to the prone creature's own AC
    // against every attacker alike) -- the remaster removed the old rule where ranged attacks
    // against a prone target took a penalty and melee attacks gained a bonus. So dropping prone with
    // any live threat nearby (melee or ranged) is a pure downside on its own: worse AC, worse own
    // attacks, nothing offsetting it. The only real defensive payoff is a follow-up Take Cover
    // (+4 circumstance AC vs ranged specifically), which is scored separately when actually taken.
    // The actor's own ranged attacks are worse while prone regardless of why it dropped prone,
    // so this penalty applies uniformly across every branch below.
    const rangedAttackPenalty = profile.equippedRangedWeapon ? -10 : 0;
    if (pressure.inMeleeThreat || pressure.hasOpenEnemyLine) {
      acc.score += rangedAttackPenalty - 30;
      acc.reasons.unshift(t("ScoreReason.ProneNoDefenseBenefit", "Off-Guard applies to every attacker alike, so dropping prone gives no defensive benefit against melee or ranged on its own."));
    } else {
      acc.score += rangedAttackPenalty - 10;
      acc.reasons.unshift(t("ScoreReason.NoThreatForProne", "No current threat makes dropping prone worthwhile."));
    }
  } else if (action.activityProfile?.stance === true && action.source === "system-inferred") {
    // A protective stance read from its text (Air Shroud, Thermal Nimbus) is worth what it does
    // against this board: a ranged-attack penalty against foes with an open line, aura damage
    // against foes inside the aura. Resistances need the foes' damage types, which aren't known.
    const text = String(action?.effectiveItem?.system?.description?.value ?? action?.item?.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
    const rangedPenalty = /\branged\b[^.]{0,60}\bpenalty\b|\bpenalty\b[^.]{0,60}\branged\b/.test(text);
    const auraDamage = /\b(?:starts|ends) its turn in your\b[^.]{0,60}\baura\b[^.]*\btakes?\b[^.]{0,80}\bdamage\b/.test(text);
    const threats = (rangedPenalty ? (pressure.lineThreats?.length ?? 0) : 0)
      + (auraDamage ? (pressure.meleeThreats?.length ?? 0) : 0);
    acc.score += threats > 0 ? Math.round((6 + Math.min(3, threats) * 6) * (hpPercent(profile) < 0.5 ? 1.5 : 1)) : -44;
    acc.reasons.unshift(threats > 0
      ? t("ScoreReason.StanceMeetsThreats", "{p0} works against {n} foe(s) here.", { p0: action.name, n: threats })
      : t("ScoreReason.StanceMeetsNoThreat", "{p0} protects against nothing on this board.", { p0: action.name }));
  } else {
    acc.score += hpPercent(profile) < 0.5 ? 34 : 18;
    // Only a reaction waits for a trigger; Stride Away and Raise a Shield are plain actions.
    if (action.activityProfile?.retreat === true) return;
    acc.reasons.unshift(action.actionType === "reaction" || action.actionCost === "reaction"
      ? t("ScoreReason.DefensiveReactionIsAvailableFor", "Defensive reaction is available for the trigger.")
      : t("ScoreReason.DefensiveActionProtects", "{p0} shores up its defenses.", { p0: action.name }));
  }
}

function multiAllyBuffRecipients(context, action) {
  const item = action?.effectiveItem ?? action?.item;
  const text = String(item?.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
  const match = text.match(/\beach ([a-z]+ )?all(?:y|ies)\b|\ball ([a-z]+ )?allies\b/);
  if (!match) return 0;
  const qualifier = (match[1] ?? match[2] ?? "").trim();
  const range = Number(action?.targetingProfile?.maxRange ?? action?.range?.max) || 30;
  return contextAllies(context).filter((ally) => hpPercent(ally) > 0
    && (!Number.isFinite(Number(ally?.distance)) || Number(ally.distance) <= range)
    && (!qualifier || ["who", "that", "within", "in"].includes(qualifier)
      || String(ally?.name ?? "").toLowerCase().includes(qualifier)
      || (Array.isArray(ally?.traits) && ally.traits.map((trait) => String(trait).toLowerCase()).includes(qualifier)))).length;
}

// A buff lasting a minute or more (Heroism, Bless, Haste) keeps paying every round of the fight,
// where a damage spell pays once. Worth most early in a fight that matters (a boss, a horde);
// nothing once the foes are nearly down.
export function lastingBuffValue(context, action, recipient) {
  const item = action?.effectiveItem ?? action?.item;
  const duration = String(item?.system?.duration?.value ?? "").toLowerCase();
  const sustained = item?.system?.duration?.sustained === true;
  if (!/minute|hour|day|until|unlimited/.test(duration) && !sustained) return 0;
  // Guidance: "until the start of your next turn" is one round, not the fight.
  if (/until the (start|end) of (your|its|the target's|their) next turn/.test(duration) && !sustained) return 0;
  // Sure Strike: "until the end of your turn" is this turn only.
  if (/until the end of (your|its|the|their) turn/.test(duration) && !sustained) return 0;
  if (recipient?.entity && targetAlreadyHasBuff(recipient.entity, action)) return 0;
  const enemies = contextEnemies(context).filter((enemy) => Number(enemy?.hpPercent ?? 1) > 0);
  if (!enemies.length || enemies.every((enemy) => Number(enemy?.hpPercent ?? 1) < 0.35)) return 0;
  const round = Number(context?.combat?.round ?? globalThis.game?.combat?.round) || 1;
  const early = round <= 2 ? 1 : round === 3 ? 0.6 : 0.3;
  // Heroism on the cloistered cleric herself: its +1 to hit barely matters to a save-spell caster.
  const profile = action?.activityProfile ?? {};
  const wasted = recipient?.type === "self" && (profile.attackBuff || profile.damageBuff) && !profile.acBuff
    && recipient.entity && isPrimarySpellcaster(recipient.entity) ? 0.3 : 1;
  // Haste on a martial ally: an extra Strike or Stride every round, not a static bonus.
  const recurring = actionGrantsQuickened(action) && recipient?.type === "ally" && recipient.entity
    && !isPrimarySpellcaster(recipient.entity) ? 2 : 1;
  return Math.round((seriousFight(context, enemies) ? 70 : 25) * early * wasted * recurring);
}

function oneRoundBuff(action) {
  const item = action?.effectiveItem ?? action?.item;
  if (item?.system?.duration?.sustained === true) return false;
  const duration = String(item?.system?.duration?.value ?? "").toLowerCase();
  return /until the (start|end) of (your|its|the target's|their) next turn/.test(duration);
}

function buffTactic(acc, { context, action }) {
  if (!isCurated(action)) return;
  // recipient.value (buffs.js) already scores attackBuff/damageBuff, extraAction, defensive
  // buffs, removesCondition, and an "already has this" penalty for the chosen recipient -- it is
  // the complete signal, not a starting point to layer more of the same weights on top of.
  const recipient = bestBuffRecipient(context, action);
  const allyTarget = recipient?.type === "ally";
  const grantsQuickened = actionGrantsQuickened(action);
  const buffValue = Number(recipient?.value) || 0;
  acc.score += buffValue;
  // An aura buff (Bless) another party member already has up: a second one doesn't stack.
  const item = action?.effectiveItem ?? action?.item;
  const aura = Boolean(item?.system?.area) || action?.targetingProfile?.area === true;
  if (aura && contextAllies(context).some((ally) => hpPercent(ally) > 0 && targetAlreadyHasBuff(ally, action))) {
    acc.score -= 60;
    acc.reasons.push(t("ScoreReason.AuraBuffAlreadyUp", "An ally already has {name} up; it doesn't stack.", { name: action.name }));
    return;
  }
  // Guidance-style: one roll, gone by your next turn. Worth less than Raise a Shield or Shield.
  if (oneRoundBuff(action)) {
    acc.score -= 50;
    acc.reasons.push(t("ScoreReason.BuffLastsOneRound", "{name} lasts one round.", { name: action.name }));
  }
  const lasting = buffValue > 0 ? lastingBuffValue(context, action, recipient) : 0;
  if (lasting > 0) {
    acc.score += lasting;
    acc.reasons.push(t("ScoreReason.BuffLastsTheFight", "{name} lasts the whole fight.", { name: action.name }));
  }
  // "Each ogre ally who hears this command becomes quickened": every qualifying ally in range gains
  // it, so the value scales with them, not just the single best recipient.
  const reached = multiAllyBuffRecipients(context, action);
  if (reached > 1 && buffValue > 0) {
    // A quickened ally gets a whole extra Strike or Stride: worth about a Strike each.
    acc.score += grantsQuickened ? (reached - 1) * 80 : Math.round(buffValue * 0.6 * (reached - 1));
    acc.reasons.push(t("ScoreReason.BuffsSeveralAllies", "Reaches {count} allies at once.", { count: reached }));
  }
  // Hasting a pure caster buys an extra Stride at best: not a spell slot's worth.
  if (grantsQuickened && hasteOnlyStrikesOrStrides(action) && recipient?.entity && isPrimarySpellcaster(recipient.entity)) {
    acc.score -= 60;
    acc.reasons.push(t("ScoreReason.HasteNoStrikes", "{name} has no Strikes to use the extra action on.", { name: recipient.entity.name ?? t("ScoreReason.TargetWord", "Target") }));
  }
  if (recipient?.entity && targetAlreadyHasBuff(recipient.entity, action)) {
    acc.reasons.push(t("ScoreReason.RecipientAlreadyHas", "{recipient} already has {action}.", { recipient: recipient.entity.name ?? t("ScoreReason.TargetWord", "Target"), action: action.name }));
  }
  acc.reasons.unshift(grantsQuickened ? t("ScoreReason.GrantsQuickened", "{p0} grants quickened.", { p0: action.name }) : allyTarget ? t("ScoreReason.CanBoost", "{p0} can boost {p1}.", { p0: action.name, p1: recipient.entity?.name ?? "an ally" }) : t("ScoreReason.GrantsTheActorABeneficial", "{p0} grants the actor a beneficial effect.", { p0: action.name }));
}

function stealthDefenseTactic(acc, { context, action }) {
  if (!isCurated(action)) return;
  // Same principle as the buff block above: recipient.value already reflects an "already has
  // this" penalty, so it is not re-applied a second time here on top of the stealth-specific base.
  const recipient = bestBuffRecipient(context, action);
  const recipientName = recipient?.type === "ally" ? recipient.entity?.name ?? "an ally" : "the actor";
  acc.score += 22 + (Number(recipient?.value) || 0);
  if (targetAlreadyHasBuff(recipient?.entity, action)) {
    acc.reasons.push(t("ScoreReason.RecipientAlreadyHas", "{recipient} already has {action}.", { recipient: recipientName, action: action.name }));
  }
  acc.reasons.unshift(t("ScoreReason.CanMakeHarderToTarget", "{p0} can make {p1} harder to target.", { p0: action.name, p1: recipientName }));
}

// Manifest Eidolon (3 actions): the eidolon appears adjacent and takes a single action, then fights
// beside the summoner every later round. Priced from its own Strikes over the fight left (the foes'
// mean HP share), plus that free action: a Strike when a foe is in its reach, else a Stride.
function manifestEidolonValue(context, eidolon) {
  const average = Math.max(0, ...(eidolon?.strikes ?? []).map((strike) => Number(strike?.damageAverage) || 0));
  const enemies = attackableEnemies(context).filter((enemy) => Number(hpPercent(enemy) ?? 1) > 0);
  if (!average || !enemies.length) return 0;
  const strikeValue = 46 + strikeDamageScore(average);
  const fightLeft = enemies.reduce((sum, enemy) => sum + Math.min(1, Number(hpPercent(enemy) ?? 1)), 0) / enemies.length;
  const reach = Math.max(5, ...(eidolon.strikes ?? []).map((strike) => Number(strike?.range) || 5));
  const freeStrike = enemies.some((enemy) => Number(enemy?.distance) <= 5 + reach);
  return Math.round(strikeValue * W.manifestEidolonFutureStrikes * fightLeft + (freeStrike ? strikeValue : 10));
}

function summonTactic(acc, { context, action }) {
  if (!isCurated(action)) return;
  acc.score += 14;
  // The summoner's own eidolon, read off its actor: what it will do is the price, not a flat first-summon bonus.
  if (action?.activityProfile?.manifestsCompanion && context?.unmanifestedEidolon && !(context?.eidolons ?? []).length) {
    acc.score += manifestEidolonValue(context, context.unmanifestedEidolon);
    acc.reasons.push(t("ScoreReason.EidolonFightsFromHere", "{name} fights beside you from this turn on.", { name: context.unmanifestedEidolon.name ?? "Eidolon" }));
  } else if (!(context?.summons ?? []).length) {
    // Nothing summoned yet: the first summon sets up every later turn (Undead, Arise! before Attack!).
    acc.score += 40;
    acc.reasons.push(t("ScoreReason.FirstSummon", "Nothing summoned yet; these fight from next turn on."));
  }
  // "Summons two Medium undead entities": more bodies on the field are worth more.
  const item = action?.effectiveItem ?? action?.item;
  const text = String(item?.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
  const count = { two: 2, three: 3, four: 4 }[text.match(/\bsummons? (two|three|four)\b/)?.[1]] ?? 1;
  if (count > 1) acc.score += (count - 1) * 18;
  acc.reasons.unshift(t("ScoreReason.BringsAnAllyOrConstruct", "{p0} brings an ally or construct onto the battlefield.", { p0: action.name }));
}

// Last-resort options: recognized but no tactical pattern. Push well below the
// basics so they only surface when nothing stronger fills the turn. Unlike every tactic above,
// this one (and the three below it) apply regardless of curation status.
function utilityTactic(acc, { action }) {
  acc.score -= 30;
  acc.reasons.unshift(t("ScoreReason.IsAvailableNoStrongerPattern", "{p0} is available; no stronger pattern recognized.", { p0: action.name }));
}

function explorationUtilityTactic(acc, { context, action }) {
  acc.score -= contextEnemies(context).length ? 46 : 18;
  acc.reasons.unshift(t("ScoreReason.IsMostlyExplorationUtility", "{p0} is mostly exploration utility.", { p0: action.name }));
}

function combatUtilityTactic(acc, { context, action }) {
  acc.score += contextEnemies(context).length ? 4 : -8;
  acc.reasons.unshift(t("ScoreReason.HasSituationalCombatUtility", "{p0} has situational combat utility.", { p0: action.name }));
}

function sustainControlTactic(acc, { context, action }) {
  acc.score += contextEnemies(context).length ? 18 : 4;
  acc.reasons.unshift(t("ScoreReason.CanMaintainOngoingControl", "{p0} can maintain ongoing control.", { p0: action.name }));
}

// Three separate maps, not one -- the draws-weapon/aggro checks and the drops-weapon check are
// unconditional (they run for every role) and sit between the role tactics below at fixed points,
// so preserving the exact reason-ordering the UI has always shown means dispatching in three slots
// rather than one flat lookup.
const EARLY_ROLE_TACTICS = {
  healing: healingTactic,
  damage: damageTactic,
  "weapon-strike": damageTactic,
};

const ROLE_TACTICS = {
  setup: setupTactic,
  mobility: mobilityTactic,
  drain: drainTactic,
  "self-healing": selfHealingTactic,
  "resource-recovery": resourceRecoveryTactic,
  transformation: transformationTactic,
  "area-damage": areaDamageTactic,
  "save-damage": saveDamageTactic,
  grab: grabTactic,
  control: controlOrDebuffTactic,
  debuff: controlOrDebuffTactic,
  "reaction-attack": reactionAttackTactic,
  defense: defenseTactic,
  buff: buffTactic,
  "stealth-defense": stealthDefenseTactic,
  summon: summonTactic,
  utility: utilityTactic,
};

const LATE_ROLE_TACTICS = {
  "exploration-utility": explorationUtilityTactic,
  "combat-utility": combatUtilityTactic,
  "sustain-control": sustainControlTactic,
};

export function scoreCuratedRoleTactics(context, action, {
  role,
  profile,
  target,
  score,
  reasons,
  targetDamageAdjustment,
  targetSaveScore,
  pressure,
} = {}) {
  const acc = {
    action,
    score: Number.isFinite(Number(score)) ? Number(score) : 0,
    reasons: Array.isArray(reasons) ? reasons : [],
    areaHitCount: null,
    areaPlacementCenter: null,
    areaPlacementAimPoint: null,
    areaPlacementOptions: [],
  };
  const deps = { context, action, profile, target, targetDamageAdjustment, targetSaveScore, pressure, role };

  EARLY_ROLE_TACTICS[role]?.(acc, deps);

  // Only "Draw X -> Strike" earns the strike value; a plain Draw is just an Interact.
  if (action.activityProfile?.drawsWeapon && action.activityProfile?.includesStrike === true && target) {
    const weaponName = action.activityProfile.weaponName ?? action.item?.name ?? action.name;
    // An approach candidate is scored as it will be after the Stride the planner puts first.
    if (inActionReach(profile, action, target) || action.needsApproach === true) {
      // Drawing a weapon costs an action. It is the strong play only when no
      // enemy is already in melee reach; otherwise an in-hand Strike on the
      // adjacent enemy is the better use of the turn.
      acc.score += enemyInMelee(context) ? 18 : 82;
      acc.reasons.unshift(t("ScoreReason.DrawAndStrike", "Draw {p0} and Strike {p1}.", { p0: weaponName, p1: target.name }));
    } else {
      acc.score -= 40;
      acc.reasons.unshift(t("ScoreReason.IsStillOutOfRange", "{p0} is still out of range after drawing.", { p0: weaponName }));
    }
  }

  const aggro = target ? aggroProfile(context, target) : null;
  if (aggro?.gmOnly && aggro.roles.length && aggro.score > 0) {
    acc.reasons.push(t("ScoreReason.AggroPriority", "Aggro priority: {roles}.", { roles: aggro.roles.join(" -> ") }));
  }

  ROLE_TACTICS[role]?.(acc, deps);

  // Releasing a held weapon is a free action, so it never competes for the turn's action budget
  // -- without a further penalty it would win as costless filler over doing nothing at all. Nothing
  // in this engine's planning currently benefits from a freed hand (no somatic-spell or two-handed
  // draw logic consumes it), so there is never a real reason for Auto-fill to pick this on its own;
  // it stays available to browse and add manually for the rare case a player actually wants it.
  if (action.activityProfile?.dropsWeapon) {
    acc.score -= 60;
    acc.reasons.unshift(t("ScoreReason.DropsAWeaponForNo", "{p0} drops a weapon for no tactical benefit.", { p0: action.name }));
  }

  LATE_ROLE_TACTICS[role]?.(acc, deps);

  return {
    score: acc.score,
    reasons: acc.reasons,
    areaHitCount: acc.areaHitCount,
    areaPlacementCenter: acc.areaPlacementCenter,
    areaPlacementAimPoint: acc.areaPlacementAimPoint,
    areaPlacementOptions: acc.areaPlacementOptions,
  };
}
