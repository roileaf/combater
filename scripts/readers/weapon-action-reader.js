import { collectionValues, systemValue, traitSlugs } from "../foundry-data.js";
import { slugify } from "../engine/action/text.js";
import { canAttackTarget, contextEnemies, contextTargets } from "../engine/target-pool.js";
import { readItemAvailability } from "./item-action-reader.js";
import { readyStrikeCanReach } from "./action/reach.js";
import { isRangedStrike } from "./positional/tactic-helpers.js";
import { t } from "../i18n.js";
import { actionReloadCost, npcReloadWeaponKey, npcWeaponNeedsReload } from "../engine/npc-reload-state.js";
import { npcAttackWeapon, npcHandsApply, npcHandsAreSet } from "../engine/npc-hands.js";
import { targetHasMatchingDefense } from "../engine/scoring/facts.js";

const WORD_NUMBERS = {
  one: 1,
  two: 2,
  three: 3,
};

function readWeaponRange(weapon) {
  const traits = traitSlugs(weapon);
  const systemRange = weapon?.system?.range;
  const increment = Number(systemValue(systemRange?.increment ?? systemRange));
  const max = Number(systemValue(systemRange?.max));
  if (Number.isFinite(max) && max > 0) return { max, traits };
  if (Number.isFinite(increment) && increment > 0) return { increment, max: increment * 6, traits };

  const thrownRange = traits
    .map((trait) => trait.match(/^thrown-(\d+)$/)?.[1])
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (thrownRange.length) return { max: Math.max(...thrownRange), traits };

  const reachRange = traits
    .map((trait) => trait.match(/^reach-(\d+)$/)?.[1])
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (reachRange.length) return { max: Math.max(...reachRange), traits };
  if (traits.includes("reach")) return { max: 10, traits };

  // An ordinary melee weapon (rapier, longsword) has no range data at all: it reaches 5 ft.
  return { max: 5, traits };
}

function readWeaponItems(actor) {
  const typedWeapons = collectionValues(actor?.itemTypes?.weapon);
  const typedIds = new Set(typedWeapons.map((item) => item?.id).filter(Boolean));
  const fallbackWeapons = collectionValues(actor?.items)
    .filter((item) => item?.type === "weapon" && !typedIds.has(item?.id));
  return [...typedWeapons, ...fallbackWeapons];
}

function weaponCarryType(weapon) {
  return weapon?.carryType ?? weapon?.system?.equipped?.carryType ?? null;
}

function weaponHandsHeld(weapon) {
  const hands = Number(weapon?.handsHeld ?? weapon?.system?.equipped?.handsHeld);
  return Number.isFinite(hands) ? hands : 0;
}

// Hands a weapon needs to wield: "held-in-two-hands" (or hands 2) needs both, anything else one.
function weaponHandsRequired(weapon) {
  const hands = weapon?.hands ?? weapon?.system?.usage?.hands;
  if (Number(hands) >= 2) return 2;
  const usage = String(weapon?.system?.usage?.value ?? weapon?.usage?.value ?? "");
  return usage === "held-in-two-hands" ? 2 : 1;
}

// Free hands left after everything already held (weapons, shields, other held gear).
function actorFreeHands(actor) {
  const held = collectionValues(actor?.items).reduce((total, item) => {
    const hands = Number(item?.system?.equipped?.handsHeld ?? item?.handsHeld);
    if (Number.isFinite(hands) && hands > 0) return total + hands;
    return (item?.system?.equipped?.carryType ?? item?.carryType) === "held" ? total + 1 : total;
  }, 0);
  return Math.max(0, 2 - held);
}

function isDrawableWeapon(weapon, freeHands = 2) {
  if (!weapon || weapon.type !== "weapon") return false;
  if (weaponHandsRequired(weapon) > freeHands) return false;
  const category = systemValue(weapon.system?.category);
  if (category === "unarmed") return false;
  if (weapon?.isHeld === true || weaponHandsHeld(weapon) > 0) return false;
  if (weaponCarryType(weapon) === "dropped") return false;
  return readItemAvailability(weapon).available;
}

function drawStrikeTarget(context, weapon, range, readyStrikes) {
  // Any reaching Strike makes drawing a ranged weapon pointless, but a held pistol doesn't replace
  // a sheathed rapier: drawing a melee weapon is only redundant if a melee Strike already reaches.
  // A bare fist never makes a real weapon redundant: it's the fallback the weapon replaces.
  const sameKindStrikes = (isRangedStrike({ range, item: weapon })
    ? readyStrikes
    : readyStrikes.filter((ready) => !isRangedStrike(ready)))
    .filter((ready) => ready?.item?.slug !== "basic-unarmed");
  const targets = contextTargets(context);
  const enemies = contextEnemies(context);
  const open = [...targets, ...enemies].filter((target) => canAttackTarget(target) && !readyStrikeCanReach(sameKindStrikes, target));
  const inRange = open.find((target) => (target?.distance ?? Infinity) <= range.max);
  if (inRange || isRangedStrike({ range, item: weapon })) return inRange ?? null;
  // A sheathed melee weapon still beats a fist after a Stride: offer it to the approach planner.
  return sameKindStrikes.some((ready) => ready?.item?.slug !== "basic-unarmed") ? null
    : open.toSorted((left, right) => (left?.distance ?? Infinity) - (right?.distance ?? Infinity))[0] ?? null;
}

function strikeModifier(option) {
  const strike = option?.strike ?? option;
  const value = Number(strike?.totalModifier ?? strike?.variants?.[0]?.modifier);
  return Number.isFinite(value) ? value : null;
}

function strikeDamageTypes(option) {
  const profile = option?.damageProfile;
  return [...new Set([profile?.type, ...(profile?.types ?? [])].filter(Boolean))];
}

// A stowed weapon not worth drawing: a ready Strike of the same kind hits at least as often and as
// hard. A known resistance, weakness or immunity to either one's damage leaves it to the scoring.
function drawnStrikeOutclassed(context, drawn, readyStrikes) {
  const drawnModifier = strikeModifier(drawn);
  const drawnDamage = Number(drawn?.averageDamage);
  if (drawnModifier === null || !Number.isFinite(drawnDamage)) return false;
  const drawnRanged = isRangedStrike(drawn);
  const enemies = [...contextTargets(context), ...contextEnemies(context)];
  return (readyStrikes ?? [])
    .filter((ready) => ready?.item?.slug !== "basic-unarmed" && isRangedStrike(ready) === drawnRanged)
    .some((ready) => {
      const modifier = strikeModifier(ready);
      const damage = Number(ready?.averageDamage);
      if (modifier === null || !Number.isFinite(damage) || modifier < drawnModifier || damage < drawnDamage) return false;
      const types = [...strikeDamageTypes(drawn), ...strikeDamageTypes(ready)];
      return !enemies.some((enemy) => targetHasMatchingDefense(context, enemy, types));
    });
}

// The weapon's own Strike (its melee usage, not a thrown alternate), ready or not.
function weaponStrike(weapon, allStrikes) {
  const id = weapon?.id ?? weapon?._id;
  return (allStrikes ?? []).find((strike) => (strike?.item?.id ?? strike?.item?._id) === id && strike?.altUsage !== "thrown") ?? null;
}

function readDrawStrikeActivities(actor, context, readyStrikes, allStrikes = []) {
  const freeHands = actorFreeHands(actor);
  return readWeaponItems(actor)
    .filter((weapon) => isDrawableWeapon(weapon, freeHands))
    .flatMap((weapon) => {
      const range = readWeaponRange(weapon);
      if (!range) return [];

      const target = drawStrikeTarget(context, weapon, range, readyStrikes);
      if (!target) return [];

      const slug = slugify(weapon.slug ?? weapon.system?.slug ?? weapon.name);
      // Out of reach: unavailable here, so the approach planner puts a Stride in front of it.
      const reaches = (target?.distance ?? Infinity) <= range.max;
      return [{
        id: `draw-strike-${weapon.id ?? slug}`,
        name: t("Action.DrawStrike", "Draw {weapon} -> Strike", { weapon: weapon.name }),
        slug: `draw-strike-${slug}`,
        actionCost: 2,
        actionType: "action",
        source: "system-inferred",
        confidence: "medium",
        executable: "open-item",
        detected: true,
        available: reaches,
        ...(reaches ? {} : { unavailableReason: t("Avail.NoEnemyInReach", "No enemy in reach.") }),
        item: weapon,
        ...(weaponStrike(weapon, allStrikes)?.damageProfile ? { damageProfile: weaponStrike(weapon, allStrikes).damageProfile } : {}),
        ...(weaponStrike(weapon, allStrikes)?.averageDamage ? { averageDamage: weaponStrike(weapon, allStrikes).averageDamage } : {}),
        ...(weaponStrike(weapon, allStrikes)?.startsUnloaded ? { startsUnloaded: true } : {}),
        // The weapon's own Strike: a Sudden Charge after a plain Draw of this weapon lands with it.
        ...(weaponStrike(weapon, allStrikes) ? { drawnStrike: weaponStrike(weapon, allStrikes) } : {}),
        preferredTarget: target,
        role: "damage",
        activityProfile: {
          includes: ["draw", "strike"],
          includesStrike: true,
          drawsWeapon: true,
          weaponName: weapon.name,
        },
        targetingProfile: {
          enemy: true,
          maxRange: range.max,
          preferredTargetId: target.id ?? null,
          preferredTargetName: target.name ?? null,
        },
        range: { max: range.max, increment: range.increment },
        traits: range.traits,
        attackTrait: true,
        setupFor: [],
        reasons: [t("Reason.DrawEnablesStrike", "Draw {weapon} enables a Strike against {target}.", { weapon: weapon.name, target: target.name })],
      }];
    });
}

function isHeldWeapon(weapon) {
  if (!weapon || weapon.type !== "weapon") return false;
  if (systemValue(weapon.system?.category) === "unarmed") return false;
  return weapon.isHeld === true || weaponCarryType(weapon) === "held" || weaponHandsHeld(weapon) > 0;
}

function readDrawWeaponActions(actor, context, readyStrikes, allStrikes = []) {
  const freeHands = actorFreeHands(actor);
  return readWeaponItems(actor).filter((weapon) => isDrawableWeapon(weapon, freeHands)).map((weapon) => {
    const slug = slugify(weapon.slug ?? weapon.system?.slug ?? weapon.name);
    const drawn = weaponStrike(weapon, allStrikes);
    return {
      // Still offered in Browse; the planner leaves a weapon no better than a ready one sheathed.
      ...(drawn && drawnStrikeOutclassed(context, drawn, readyStrikes) ? { combatUse: "browse-only" } : {}),
      id: `draw-weapon-${weapon.id ?? slug}`,
      name: t("Action.Draw", "Draw {weapon}", { weapon: weapon.name }),
      slug: `draw-${slug}`,
      actionCost: 1,
      actionType: "action",
      source: "system-inferred",
      confidence: "medium",
      executable: "draw-weapon",
      detected: true,
      available: true,
      item: weapon,
      role: "setup",
      activityProfile: { includes: ["draw", "interact"], drawsWeapon: true, weaponName: weapon.name },
      // The weapon's own Strike: a Sudden Charge after this Draw lands with it.
      ...(weaponStrike(weapon, allStrikes) ? { drawnStrike: weaponStrike(weapon, allStrikes) } : {}),
      targetingProfile: { self: true },
      reasons: [t("Reason.DrawToReady", "Draw {weapon} to ready it.", { weapon: weapon.name })],
      traits: [],
      attackTrait: false,
    };
  });
}

function readSheatheWeaponActions(actor) {
  return readWeaponItems(actor).filter(isHeldWeapon).map((weapon) => {
    const slug = slugify(weapon.slug ?? weapon.system?.slug ?? weapon.name);
    return {
      id: `sheathe-weapon-${weapon.id ?? slug}`,
      name: t("Action.Sheathe", "Sheathe {weapon}", { weapon: weapon.name }),
      slug: `sheathe-${slug}`,
      actionCost: 1,
      actionType: "action",
      source: "system-inferred",
      confidence: "low",
      executable: "sheathe-weapon",
      detected: true,
      available: true,
      combatUse: "browse-only",
      item: weapon,
      role: "utility",
      activityProfile: { includes: ["interact"], sheathesWeapon: true, weaponName: weapon.name },
      targetingProfile: { self: true },
      reasons: [t("Reason.SheatheToStow", "Sheathe {weapon} to stow it.", { weapon: weapon.name })],
      traits: [],
      attackTrait: false,
    };
  });
}

function readReleaseWeaponActions(actor) {
  return readWeaponItems(actor).filter(isHeldWeapon).map((weapon) => {
    const slug = slugify(weapon.slug ?? weapon.system?.slug ?? weapon.name);
    return {
      id: `release-weapon-${weapon.id ?? slug}`,
      name: t("Action.Release", "Release {weapon}", { weapon: weapon.name }),
      slug: `release-${slug}`,
      actionCost: 0,
      actionType: "free",
      source: "system-inferred",
      confidence: "low",
      executable: "drop-weapon",
      detected: true,
      available: true,
      item: weapon,
      role: "utility",
      activityProfile: { includes: ["release"], dropsWeapon: true, free: true, weaponName: weapon.name },
      targetingProfile: { self: true },
      reasons: [t("Reason.ReleaseToGround", "Release {weapon}, dropping it to the ground.", { weapon: weapon.name })],
      traits: [],
      attackTrait: false,
    };
  });
}

function weaponReloadValue(weapon) {
  for (const raw of [weapon?.reload, systemValue(weapon?.system?.reload), systemValue(weapon?.system?.reload?.value)]) {
    if (raw === undefined || raw === null) continue;
    const text = String(raw).trim().toLowerCase();
    if (text === "" || text === "-" || text === "\u2014" || text === "none") return null;
    const numeric = Number(text);
    if (Number.isFinite(numeric) && numeric >= 0) return numeric;
    const word = text.match(/\b(zero|one|two|three)\b/)?.[1];
    if (word) return word === "zero" ? 0 : WORD_NUMBERS[word];
  }
  return null;
}

// As PF2e counts it: a loaded round is an attached ammo item with quantity left (a magazine, with
// uses left). A spent bolt can stay attached at 0, and the crossbow is still empty.
// "Ammo is Built In" on its sheet: nothing is ever attached, and it shoots all the same.
function weaponHasLoadedAmmo(weapon) {
  if (weapon?.system?.ammo?.builtIn === true) return true;
  const subitems = weapon?.subitems;
  if (typeof subitems?.some !== "function") return false;
  return subitems.some((item) => {
    const isRound = item?.type === "ammo" || (item?.type === "weapon" && item?.system?.usage?.canBeAmmo === true);
    if (!isRound) return false;
    const uses = item?.system?.uses;
    const rounds = Number(uses?.max) > 1 ? uses.value : item?.quantity ?? item?.system?.quantity ?? 1;
    return Number(rounds) > 0;
  });
}

// An NPC shoots with its attack, whatever its inventory says: the weapon behind it can be worn, or not exist.
// Keyed like the planner's own Reload step, so that step finds its action.
function readNpcAttackReloads(actor, held) {
  const weapons = readWeaponItems(actor);
  const known = new Set(held.map(({ weapon }) => npcReloadWeaponKey({ item: weapon })));
  const attacks = new Set([...collectionValues(actor?.itemTypes?.melee), ...collectionValues(actor?.items).filter((item) => item?.type === "melee")]);
  return [...attacks].flatMap((attack) => {
    const key = npcReloadWeaponKey({ item: attack });
    const reload = actionReloadCost({ item: attack });
    if (!key || known.has(key) || reload <= 0) return [];
    known.add(key);
    return [{ weapon: weapons.find((weapon) => weapon.id === key) ?? attack, reload, key }];
  });
}

function readReloadWeaponActions(actor) {
  const npcActor = actor?.type === "npc" || actor?.isOfType?.("npc") === true;
  const held = readWeaponItems(actor)
    .filter(isHeldWeapon)
    .map((weapon) => ({ weapon, reload: weaponReloadValue(weapon), key: weapon.id }))
    .filter(({ reload }) => reload !== null && reload > 0);
  return [...held, ...(npcActor ? readNpcAttackReloads(actor, held) : [])]
    .map(({ weapon, reload, key }) => ({
      weapon,
      reload,
      key,
      available: npcActor
        ? npcWeaponNeedsReload(actor, { item: weapon, reload })
        : !weaponHasLoadedAmmo(weapon),
    }))
    .filter(({ available }) => npcActor || available)
    .map(({ weapon, reload, key, available }) => {
      const slug = slugify(weapon.slug ?? weapon.system?.slug ?? weapon.name);
      return {
        id: `reload-weapon-${key ?? slug}`,
        name: t("Action.Reload", "Reload {weapon}", { weapon: weapon.name }),
        slug: `reload-${slug}`,
        actionCost: Math.max(1, Math.min(3, reload)),
        actionType: "action",
        source: "system-inferred",
        confidence: "medium",
        executable: "reload-weapon",
        detected: true,
        available,
        unavailableReason: available
          ? ""
          : t("Avail.WeaponAlreadyLoaded", "{weapon} is already loaded.", { weapon: weapon.name }),
        item: weapon,
        role: "setup",
        reload,
        autoFillEligible: !npcActor,
        activityProfile: { includes: ["reload"], reload: true, reloadCost: reload, free: false, weaponId: key, weaponName: weapon.name },
        targetingProfile: { self: true },
        setupFor: ["strike", "damage"],
        reasons: [t("Reason.ReloadWeapon", "Reload {weapon}.", { weapon: weapon.name })],
        traits: [],
        attackTrait: false,
      };
    });
}

// The stowed weapon's own Strike, for the attacks after "Draw X -> Strike" in the same turn. Only
// valid once the plan has drawn that weapon (the planner checks requiresDrawnWeaponId). Reload
// weapons are left out: their second shot needs a Reload the composite already accounts for.
function readAfterDrawStrikes(actor, context, readyStrikes, allStrikes) {
  const freeHands = actorFreeHands(actor);
  const drawable = new Set(readWeaponItems(actor).filter((weapon) => isDrawableWeapon(weapon, freeHands)).map((weapon) => weapon.id));
  const readyIds = new Set((readyStrikes ?? []).map((strike) => strike?.item?.id).filter(Boolean));
  return (allStrikes ?? [])
    .filter((strike) => !readyIds.has(strike?.item?.id) && strike?.altUsage !== "thrown" && drawable.has(strike?.item?.id)
      && !(Number(strike?.reload ?? strike?.item?.system?.reload?.value) > 0)
      && !drawnStrikeOutclassed(context, strike, readyStrikes))
    .map((strike) => ({
      ...strike,
      id: `${strike.id ?? strike.slug}-after-draw`,
      ready: true,
      available: true,
      requiresDrawnWeaponId: strike.item.id,
      // Browse already lists "Draw X -> Strike"; this row only resolves the planner's follow-up.
      hideFromBuilder: true,
    }));
}

// Draw, Sheathe and Release for the weapons behind an NPC's attacks. The attack is another item than the weapon:
// read as the weapon's own Strike, everything written for characters holds.
function readNpcWeaponActions(actor, context, readyStrikes, allStrikes) {
  const attacks = new Map();
  const asWeapon = (strike) => {
    const weapon = npcAttackWeapon(actor, strike?.item);
    if (weapon) attacks.set(weapon.id, strike.item);
    return weapon ? { ...strike, item: weapon } : strike;
  };
  const all = allStrikes.map(asWeapon);
  const own = (action) => attacks.has(action.item?.id);
  const withAttack = (action) => ({
    ...action,
    ...(action.drawnStrike ? { drawnStrike: { ...action.drawnStrike, item: attacks.get(action.item.id) } } : {}),
  });
  return [
    ...readDrawStrikeActivities(actor, context, readyStrikes, all).filter(own).map(withAttack),
    ...readDrawWeaponActions(actor, context, readyStrikes, all).filter(own).map(withAttack),
    ...readAfterDrawStrikes(actor, context, readyStrikes.map(asWeapon), all).filter(own).map((strike) => ({ ...strike, item: attacks.get(strike.item.id) })),
    ...readSheatheWeaponActions(actor).filter(own),
    ...readReleaseWeaponActions(actor).filter(own),
  ];
}

export function readWeaponActions(actor, context, readyStrikes, allStrikes = []) {
  // Most NPCs list their weapons as worn: nothing to draw until one is known to be in hand.
  if (actor?.type === "npc" || actor?.isOfType?.("npc") === true) {
    return [...(npcHandsApply(actor) && npcHandsAreSet(actor) ? readNpcWeaponActions(actor, context, readyStrikes, allStrikes) : []), ...readReloadWeaponActions(actor)];
  }
  return [
    ...readDrawStrikeActivities(actor, context, readyStrikes, allStrikes),
    ...readDrawWeaponActions(actor, context, readyStrikes, allStrikes),
    ...readAfterDrawStrikes(actor, context, readyStrikes, allStrikes),
    ...readSheatheWeaponActions(actor),
    ...readReleaseWeaponActions(actor),
    ...readReloadWeaponActions(actor),
  ];
}
