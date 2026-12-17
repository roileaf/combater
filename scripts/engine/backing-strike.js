const BACKING_STRIKE_FILTERS = {
  unarmed: (strike) => strike?.traits?.includes?.("unarmed") === true,
  "ranged-reload-zero": (strike) => strike?.item?.system?.range != null && strike.reload === 0,
  // The melee half of a Strike that also reloads (Reloading Strike): any Strike without a range.
  melee: (strike) => strike?.item?.system?.range == null && !(Number(strike?.range?.increment) > 0),
  // The shot of an aimed ranged Strike (Sniper's Aim): any Strike with a range.
  ranged: (strike) => strike?.item?.system?.range != null || Number(strike?.range?.increment) > 0 || strike?.isRanged === true,
};

export function backingStrikeFilterByPreset(preset) {
  return BACKING_STRIKE_FILTERS[preset];
}

function strikeOptions(values) {
  // A stowed weapon's follow-up Strike isn't in hand yet: it can't back a Sudden Charge.
  return (Array.isArray(values) ? values : [])
    .filter((strike) => (strike?.source === "strike" || strike?.slug === "strike") && !strike?.requiresDrawnWeaponId);
}

function heldItem(item) {
  const carryType = String(item?.carryType ?? item?.system?.equipped?.carryType ?? "").toLowerCase();
  const handsHeld = Number(item?.handsHeld ?? item?.system?.equipped?.handsHeld);
  return item?.isHeld === true || carryType === "held" || (Number.isFinite(handsHeld) && handsHeld > 0);
}

export function bestReadyStrikeFromOptions(values, filter = null) {
  const strikes = strikeOptions(values)
    .filter((strike) => (typeof filter === "function" ? filter(strike) : true));
  if (!strikes.length) return null;
  return strikes.toSorted((left, right) => (Number(right.averageDamage) || 0) - (Number(left.averageDamage) || 0))[0];
}

export function heldMeleeBackingStrikesFromOptions(values) {
  return strikeOptions(values)
    .filter((strike) => strike?.item?.system?.range == null)
    .filter((strike) => heldItem(strike?.item))
    .slice(0, 2);
}

export function bestReadyStrikeAverageDamageFromOptions(values) {
  const averages = strikeOptions(values)
    .map((strike) => Number(strike.averageDamage))
    .filter((value) => Number.isFinite(value) && value > 0);
  return averages.length ? Math.max(...averages) : null;
}

export function backingStrikeForAction(action, strikeValues) {
  if (!action?.activityProfile?.requiresDistinctTargets && !action?.activityProfile?.requiresBackingStrike) return null;
  const filter = backingStrikeFilterByPreset(action.activityProfile?.backingStrikeFilter);
  return bestReadyStrikeFromOptions(strikeValues, filter);
}

// A reload gun: firearm or crossbow, not a bow (reload 0, no group) or a thrown usage.
function isReloadGunStrike(strike) {
  if (strike?.altUsage === "thrown") return false;
  const group = String(strike?.item?.system?.group?.value ?? strike?.item?.system?.group ?? "").toLowerCase();
  return BACKING_STRIKE_FILTERS.ranged(strike) && (Number(strike?.reload) > 0 || group === "firearm" || group === "crossbow");
}

const strikeItemId = (strike) => strike?.item?.id ?? strike?.item?._id ?? null;

// pf2e lists an attached weapon (a bayonet) as its own item; item.parentItem is the gun it is attached to.
function parentItemId(strike) {
  const parent = strike?.item?.parentItem;
  return typeof parent === "string" ? parent : (parent?.id ?? parent?._id ?? null);
}

function sameOrAttached(melee, gun, allowAttached) {
  const gunId = strikeItemId(gun);
  if (gunId === null) return false;
  return strikeItemId(melee) === gunId || (allowAttached && parentItemId(melee) === gunId);
}

// The melee Strike and the ranged firearm Strike a melee+ranged pair (Break Them Down, Drifter's Juke)
// makes. A pair that names one combination weapon needs the melee and ranged usage of the SAME item;
// the two-weapon pair takes the best melee Strike and the best firearm. Null when the actor has no such pair.
export function mixedPairStrikesForAction(action, strikeValues) {
  const options = strikeOptions(strikeValues).filter((strike) => strike?.available !== false);
  const melee = options.filter(BACKING_STRIKE_FILTERS.melee);
  const guns = options.filter(isReloadGunStrike);
  const damage = (strike) => Number(strike?.averageDamage) || 0;
  let best = null;
  for (const gun of guns) {
    for (const blade of melee) {
      if (action?.activityProfile?.pairsSameWeapon === true && !sameOrAttached(blade, gun, action.activityProfile.pairsAttachedMelee === true)) continue;
      if (!best || damage(blade) + damage(gun) > damage(best.melee) + damage(best.ranged)) best = { melee: blade, ranged: gun };
    }
  }
  return best;
}

const traitList = (value) => (Array.isArray(value) ? value : Array.isArray(value?.value) ? value.value : [])
  .map((trait) => String(trait?.value ?? trait).toLowerCase());

function strikeQuantity(strike) {
  const quantity = Number(strike?.item?.quantity ?? strike?.item?.system?.quantity);
  return Number.isFinite(quantity) ? quantity : 1;
}

// What a bomb deals on a hit: its damage, plus its persistent damage (flat or dice) and its splash,
// read from the item (pf2e system.damage.persistent, system.splashDamage).
export function bombExpectedDamage(strike) {
  const system = strike?.item?.system ?? {};
  const persistent = system.damage?.persistent;
  const number = Number(persistent?.number);
  const faces = Number(persistent?.faces);
  const persistentAverage = Number.isFinite(number) && number > 0
    ? (Number.isFinite(faces) && faces > 0 ? number * (faces + 1) / 2 : number) : 0;
  const splash = Number(system.splashDamage?.value ?? system.splashDamage);
  return (Number(strike?.averageDamage) || 0) + persistentAverage + (Number.isFinite(splash) && splash > 0 ? splash : 0);
}

// The bombs a draw-and-throw activity (Quick Bomber) can throw: Strikes of carried bomb items,
// ready or not, best expected damage first.
export function bombStrikesFromOptions(values) {
  return (Array.isArray(values) ? values : [])
    .filter((strike) => (strike?.source === "strike" || strike?.slug === "strike") && !strike?.altUsage
      && [...traitList(strike?.traits), ...traitList(strike?.item?.system?.traits)].includes("bomb")
      && strikeQuantity(strike) > 0)
    .toSorted((left, right) => bombExpectedDamage(right) - bombExpectedDamage(left));
}

// Quick Bomber: "Interact to draw a bomb ... then Strike with the bomb" (Player Core 2). It throws the
// best bomb carried: its range, damage and item back the activity. Unchanged when no bomb is carried.
export function withBombBackingStrike(action, strikeValues) {
  const profile = action?.activityProfile ?? {};
  if (profile.bomb !== true || profile.includesStrike !== true || profile.backingStrike) return action;
  const bomb = bombStrikesFromOptions(strikeValues)[0];
  if (!bomb) return action;
  const backingStrike = { ...bomb, averageDamage: bombExpectedDamage(bomb), available: true };
  return {
    ...action,
    range: bomb.range,
    isRanged: true,
    activityProfile: { ...profile, backingStrike },
    targetingProfile: {
      ...(action.targetingProfile ?? {}),
      ...(Number(bomb.range?.max) > 0 ? { maxRange: Number(bomb.range.max) } : {}),
    },
  };
}

export function backingStrikesForAction(action, strikeValues) {
  return action?.activityProfile?.requiresDualBackingStrike
    ? heldMeleeBackingStrikesFromOptions(strikeValues)
    : null;
}
