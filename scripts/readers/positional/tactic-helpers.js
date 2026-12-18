import { normalizedTraits } from "../action/reader-helpers.js";

export function strikeMeleeReach(strike) {
  const reach = Number(strike?.range?.max);
  return Number.isFinite(reach) && reach >= 0 ? reach : 5;
}

export function rangedStrikeReach(strike) {
  const reach = Number(strike?.range?.max ?? strike?.range?.increment);
  return Number.isFinite(reach) && reach > 5 ? reach : 0;
}

export function isRangedStrike(strike) {
  if (typeof strike?.isRanged === "boolean") return strike.isRanged;
  const native = strike?.item?.isRanged;
  if (typeof native === "boolean") return native;
  if (Number(strike?.range?.increment) > 0) return true;
  if (rangedStrikeReach(strike) <= 5) return false;
  const traits = normalizedTraits(strike?.traits ?? strike?.item?.system?.traits?.value)
    .map((trait) => String(trait ?? "").toLowerCase());
  if (traits.includes("ranged")) return true;
  // Without weapon data, a long reach only means ranged when no reach trait explains it.
  return !traits.some((trait) => trait.startsWith("reach"))
    && Number(strike?.range?.max) > 10
    && !traits.some((trait) => trait.startsWith("thrown"));
}

function strikeNameMatches(strike, name) {
  const label = String(strike?.name ?? strike?.slug ?? "").toLowerCase();
  const singular = name.replace(/s$/, "");
  return label === name || label === singular || label.split(/[^a-z]+/).some((word) => word === name || word === singular);
}

// The reach of a counted-Strike activity ("two claw Strikes and one tail Strike") is its shortest
// named attack's: every Strike must land for the activity to be worth its count. Null when an
// attack it names isn't among the ready melee Strikes.
export function countedStrikeReach(action, strikes = []) {
  const names = action?.activityProfile?.countedStrikeNames;
  if (!Array.isArray(names) || !names.length) return null;
  const melee = (strikes ?? []).filter((strike) => strike?.source === "strike" && !isRangedStrike(strike));
  let reach = Infinity;
  for (const name of new Set(names)) {
    const strike = melee.find((entry) => strikeNameMatches(entry, name));
    if (!strike) return null;
    reach = Math.min(reach, strikeMeleeReach(strike));
  }
  return Number.isFinite(reach) ? reach : null;
}

export function candidateAverageDamage(candidate) {
  const values = [
    candidate?.damageProfile?.average,
    candidate?.activityProfile?.averageDamage,
    candidate?.averageDamage,
  ];
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) {
      const multiplier = candidate?.activityProfile?.damageScalesWithActions
        ? Math.max(1, Number(candidate?.actionCost) || 1)
        : 1;
      return number * multiplier;
    }
  }
  return 0;
}
