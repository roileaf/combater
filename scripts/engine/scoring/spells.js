import { t } from "../../i18n.js";
import { damageAverage, isSpellAction, maxRange, minimumDamage } from "./facts.js";
import { attackableEnemies } from "./targets.js";
import { contextAllies, contextEnemies } from "../target-pool.js";
import { canUseIntelCategory } from "../../rules/intel-ledger.js";
import { contextActorDocument } from "../actor-context.js";

// A foe's level, when this viewer may know it: a GM always; a player once the party has identified
// the creature (Intel identity).
function knownEnemyLevel(context, enemy) {
  const level = Number(enemy?.actor?.level ?? enemy?.actor?.document?.level ?? enemy?.level);
  if (!Number.isFinite(level)) return null;
  const gm = typeof context?.isGM === "boolean" ? context.isGM : globalThis.game?.user?.isGM === true;
  return gm || canUseIntelCategory(context, enemy, "identity") ? level : null;
}

function weakOppositionPenalty(context, enemies, castRank) {
  const actorLevel = Number(contextActorDocument(context)?.level ?? context?.profile?.level ?? context?.actor?.profile?.level);
  if (!Number.isFinite(actorLevel) || !Number.isFinite(castRank) || !enemies.length) return 0;
  const levels = enemies.map((enemy) => knownEnemyLevel(context, enemy));
  if (levels.some((level) => level === null)) return 0;
  const gap = actorLevel - Math.max(...levels);
  if (gap < 2) return 0;
  const topRank = Math.max(1, Math.ceil(actorLevel / 2));
  const rankWeight = castRank >= topRank ? 1 : castRank >= topRank - 1 ? 0.6 : 0.3;
  return Math.round(Math.min(45, 12 * (gap - 1)) * rankWeight);
}

// A fight worth the slots: a known foe at or above the caster's level (a boss), or three or more
// foes still mostly healthy (a horde). Unknown levels count as worth it only for the horde test.
export function seriousFight(context, enemies) {
  const standing = enemies.filter((enemy) => Number(enemy?.hpPercent ?? 1) > 0);
  const healthy = standing.filter((enemy) => Number(enemy?.hpPercent ?? 1) > 0.5);
  // Three foes still standing is a real fight, wounded or not: the slots are for ending it.
  if (standing.length >= 3) return true;
  // One foe standing against the whole party: a solo boss, whatever its level shows -- and a wounded
  // boss is the moment to spend the big slot and end it.
  if (standing.length === 1 && contextAllies(context).length >= 2 && Number(standing[0]?.hpPercent ?? 1) > 0.15) return true;
  const actorLevel = Number(contextActorDocument(context)?.level ?? context?.profile?.level ?? context?.actor?.profile?.level);
  if (!Number.isFinite(actorLevel)) return false;
  return healthy.some((enemy) => {
    const level = knownEnemyLevel(context, enemy);
    return level !== null && level >= actorLevel;
  });
}

const SLOT_WORTHY_ROLES = new Set(["damage", "save-damage", "area-damage", "control", "sustain-control", "debuff", "buff", "combat-buff"]);

// Damage with no attack roll and no save whose least roll covers the HP the party has seen the target
// has left (one Force Barrage shard on a 1-HP foe): that cast ends the foe, whatever the dice.
function sureKill(action, target) {
  const seenHp = Number(target?.hpValue);
  if (!Number.isFinite(seenHp) || seenHp <= 0) return false;
  const profile = action?.activityProfile ?? {};
  const traits = [...(action?.traits ?? []), ...(profile.traits ?? [])].map((trait) => String(trait).toLowerCase());
  if (traits.includes("attack") || profile.spellAttack === true || action?.saveProfile || profile.spell !== true) return false;
  return Number(minimumDamage(action)) >= seenHp;
}

// No attack roll and no save: the damage always lands.
function cannotMiss(action) {
  const profile = action?.activityProfile ?? {};
  const traits = [...(action?.traits ?? []), ...(profile.traits ?? [])].map((trait) => String(trait).toLowerCase());
  return !traits.includes("attack") && profile.spellAttack !== true && !action?.saveProfile && !action?.targetSave && !action?.targetDefense;
}

// An area, or more than one target.
function reachesSeveral(action) {
  const item = action?.effectiveItem ?? action?.item;
  const targets = item?.system?.target?.value ?? item?.system?.target;
  // Chain Lightning: "1 creature, plus any number of additional creatures".
  return action?.targetingProfile?.area === true || Number(action?.activityProfile?.areaHitCount) > 1
    || Number(action?.targetingProfile?.maxTargets ?? action?.targetingProfile?.targets) > 1
    || /\badditional\b/i.test(typeof targets === "string" ? targets : "");
}

export function spellTacticalAdjustment(action, role, context, siblingSpells = [], target = null) {
  if (!isSpellAction(action)) return { scoreDelta: 0, reasons: [] };

  const profile = action?.activityProfile ?? {};
  const reasons = [];
  let scoreDelta = 0;
  const serious = seriousFight(context, attackableEnemies(context));
  const endsTarget = sureKill(action, target);

  if (action.isCantrip || profile.cantrip) {
    // In a boss or horde fight, saving slots is no longer a reason to pick a cantrip.
    if (!serious) {
      scoreDelta += ["damage", "save-damage", "control"].includes(role) ? 10 : 4;
      reasons.push(t("ScoreReason.CantripConservesSpellSlots", "Cantrip conserves spell slots."));
    }
  } else if (action.isFocusSpell || profile.focus) {
    scoreDelta += 10;
    reasons.push(t("ScoreReason.FocusSpellIsRecoverable", "Focus spell is recoverable after combat."));
  } else if (Number(action.rank ?? profile.rank) > 0) {
    const lowImpact = ["utility", "exploration-utility", "combat-utility"].includes(role)
      || (role === "area-damage" && (context?.battlefield?.enemies?.length ?? 0) <= 1);
    // A scroll or wand casts from the item, not a slot: reading the scroll (or using the wand's daily
    // charge) keeps the slot for later, so it costs less than the same spell from a slot.
    const fromItem = Boolean(action.consumableItem) || action.spellResource?.type === "item";
    const category = String(action.consumableItem?.system?.category ?? action.item?.system?.category ?? "").toLowerCase();
    if (fromItem) {
      scoreDelta += category === "wand" ? 2 : lowImpact ? -8 : 0;
      reasons.push(category === "wand"
        ? t("ScoreReason.WandSavesSlot", "Wand's daily charge saves a spell slot.")
        : t("ScoreReason.ConsumableSavesSlot", "Casts from a consumable, saving a spell slot."));
    } else if (serious && !lowImpact && SLOT_WORTHY_ROLES.has(role)) {
      // A boss or a horde is what the slots are for, the top ranks most of all.
      const actorLevel = Number(contextActorDocument(context)?.level ?? context?.profile?.level ?? context?.actor?.profile?.level) || 1;
      const topRank = Math.max(1, Math.ceil(actorLevel / 2));
      const castRank = Number(action.castRank ?? action.rank ?? profile.rank) || 1;
      if (castRank >= topRank - 2) {
        scoreDelta += castRank >= topRank - 1 ? 12 : 4;
        reasons.push(t("ScoreReason.SeriousFightSpendsSlot", "A boss or a horde: worth a spell slot."));
      } else {
        // A slot far below the top ranks buys cantrip-sized effects even in a big fight: it still costs.
        scoreDelta -= 5;
        reasons.push(t("ScoreReason.UsesARankedSpell", "Uses a ranked spell slot."));
      }
    } else {
      scoreDelta -= lowImpact ? 14 : 5;
      reasons.push(t("ScoreReason.UsesARankedSpell", "Uses a ranked spell slot."));
    }
    // A slot spent on damage a cantrip on offer matches (a 1-action rank-1 Harm next to Void Warp)
    // buys nothing the cantrip doesn't: keep the slot.
    // (A sustained spell -- Spiritual Armament -- deals its damage again every round: not comparable.)
    const sustainedSpell = profile.sustained === true || action?.item?.system?.duration?.sustained === true;
    const own = Number(damageAverage(action));
    const cantrip = Math.max(0, ...(Array.isArray(siblingSpells) ? siblingSpells : [])
      .filter((spell) => spell !== action && spell?.available !== false && (spell?.isCantrip || spell?.activityProfile?.cantrip))
      .map((spell) => Number(damageAverage(spell)))
      .filter(Number.isFinite));
    // The HP the party has seen the target has left (no estimate otherwise).
    const seenHp = Number(target?.hpValue);
    const hpSeen = Number.isFinite(seenHp) && seenHp > 0;
    if (!fromItem && !sustainedSpell && !endsTarget && ["damage", "save-damage"].includes(role)) {
      // A cantrip whose least roll covers the seen HP ends the foe on a hit or failed save, as the slot
      // would -- unless the slot can't miss (Force Barrage) or reaches more foes (Chain Lightning).
      const cantripFinishes = hpSeen && !cannotMiss(action) && !reachesSeveral(action)
        && (Array.isArray(siblingSpells) ? siblingSpells : []).some((spell) => spell !== action && spell?.available !== false
          && (spell?.isCantrip || spell?.activityProfile?.cantrip) && Number(minimumDamage(spell)) >= seenHp);
      if (Number.isFinite(own) && own > 0 && cantrip > 0 && (own <= cantrip || cantripFinishes)) {
        scoreDelta -= 40;
        reasons.push(t("ScoreReason.CantripDoesAsMuch", "A cantrip does as much; keep the slot."));
      }
    }
    // A spell that grows with actions (Force Barrage's missiles, Blazing Bolt's rays) cast for fewer
    // actions than it can take spends the whole slot, scroll or wand charge for part of the effect.
    const costs = Array.isArray(action.actionCostOptions) ? action.actionCostOptions.map(Number).filter(Number.isFinite) : [];
    const most = costs.length ? Math.max(...costs) : Number(action.actionCost);
    // Fewer actions that already end the target are not part of the effect: they are all it needs.
    if (action.variableActionCost === true && !endsTarget && ["damage", "save-damage", "area-damage"].includes(role) && Number(action.actionCost) < most) {
      scoreDelta -= 14 * (most - Number(action.actionCost));
      reasons.push(t("ScoreReason.PartialVariableCast", "Spends the whole slot for part of what more actions would give."));
    }
    const enemies = attackableEnemies(context);
    const damaging = ["damage", "save-damage", "area-damage"].includes(role);
    // The last foe, its seen HP beyond every cantrip on offer but within this spell's average: the slot
    // ends the fight, which is what it is for.
    const finisher = damaging && !fromItem && hpSeen && enemies.length === 1 && Number.isFinite(own) && own >= seenHp && cantrip < seenHp;
    if (finisher) {
      scoreDelta += 15;
      reasons.push(t("ScoreReason.SlotFinishesLastFoe", "Likely ends the last foe; no cantrip can."));
    }
    // The last slot of a rank is worth more than a spare one.
    const remaining = Number(action.spellResource?.remaining);
    if (!finisher && !fromItem && action.spellResource?.type !== "prepared" && Number.isFinite(remaining) && remaining <= 1) {
      scoreDelta -= 8;
      reasons.push(t("ScoreReason.LastSlotOfRank", "Last slot of this rank."));
    }
    // Every enemy in the fight is nearly down: a cantrip or a Strike can finish them.
    // Weak opposition doesn't deserve the top slots: the further below the caster's level the
    // strongest known foe is, the more a high-rank slot costs.
    const weakFoes = weakOppositionPenalty(context, enemies, Number(action.castRank ?? action.rank ?? profile.rank));
    if (damaging && weakFoes && !serious) {
      scoreDelta -= weakFoes;
      reasons.push(t("ScoreReason.WeakFoesSaveSlots", "Weak foes: save the high-rank slot."));
    }
    if (damaging && !finisher && !serious && enemies.length && enemies.every((enemy) => Number(enemy?.hpPercent ?? 1) < 0.3)) {
      scoreDelta -= 15;
      reasons.push(t("ScoreReason.EnemiesNearlyDown", "Enemies are nearly down; save the slot."));
    }
  }

  if (profile.sustained) {
    if (["control", "sustain-control", "buff", "summon"].includes(role)) {
      scoreDelta += 12;
      reasons.push(t("ScoreReason.SustainedSpellCanKeep", "Sustained spell can keep affecting the fight."));
    } else {
      scoreDelta -= 4;
      reasons.push(t("ScoreReason.SustainingMayCostLater", "Sustaining may cost later actions."));
    }
  } else if (profile.lastingDuration && ["control", "sustain-control", "buff", "stealth-defense", "defense", "summon"].includes(role)) {
    scoreDelta += 8;
    reasons.push(t("ScoreReason.DurationCanPersistBeyond", "Duration can persist beyond this turn."));
  }

  if (profile.terrainControl || profile.wall || profile.areaDenial) {
    const enemyCount = contextEnemies(context).length;
    scoreDelta += 14 + Math.min(12, enemyCount * 3);
    reasons.push(t("ScoreReason.BattlefieldControlCanRestrict", "Battlefield control can restrict enemy movement."));
  }
  if (profile.obscuring) {
    scoreDelta += 8;
    reasons.push(t("ScoreReason.ObscuringEffectCanBreak", "Obscuring effect can break enemy lines of sight."));
  }
  if (profile.forcedMovement) {
    scoreDelta += 8;
    reasons.push(t("ScoreReason.ForcedMovementCanImprove", "Forced movement can improve positioning."));
  }

  return { scoreDelta, reasons };
}

export function isRangeBuffSetup(action) {
  return action?.activityProfile?.rangeBuff === true;
}

function spellHasReachableTarget(context, spell) {
  const targeting = spell?.targetingProfile ?? {};
  const range = maxRange(spell);
  if (!Number.isFinite(range)) return true;
  const pool = targeting.enemy ? attackableEnemies(context) : contextAllies(context);
  return pool.some((entity) => (entity?.distance ?? Infinity) <= range);
}

export function rangeBuffIsNeeded(context, siblingSpells) {
  const relevantSpells = (siblingSpells ?? []).filter((spell) => {
    if (!isSpellAction(spell) || isRangeBuffSetup(spell)) return false;
    const targeting = spell.targetingProfile ?? {};
    if (!targeting.enemy && !targeting.ally) return false;
    return Number.isFinite(maxRange(spell));
  });
  if (!relevantSpells.length) return true;
  return relevantSpells.some((spell) => !spellHasReachableTarget(context, spell));
}
