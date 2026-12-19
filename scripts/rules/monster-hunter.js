// Monster Hunter (ranger 1, Player Core): "As part of the action used to Hunt your Prey, you can
// attempt a check to Recall Knowledge about your prey." A critical success at identifying the
// hunted prey gives a +1 circumstance bonus to the next attack roll against it (the ranger and any
// ally they tell); Master Monster Hunter gives it on a success too. Once per day per creature.
import { MODULE_ID } from "../constants.js";
import { collectionValues } from "../foundry-data.js";
import { intelActor } from "./intel-ledger.js";

export const MONSTER_HUNTER_BONUS_FLAG = "monsterHunterBonuses";
const DAY_SECONDS = 24 * 3600;

function itemSlug(item) {
  return String(item?.slug ?? item?.system?.slug ?? "").trim().toLowerCase();
}

function actorHasFeat(actor, slug) {
  return [...collectionValues(actor?.itemTypes?.feat), ...collectionValues(actor?.items)]
    .some((item) => itemSlug(item) === slug);
}

export function hasMonsterHunter(actor) {
  return actorHasFeat(actor, "monster-hunter");
}

export function hasMasterMonsterHunter(actor) {
  return actorHasFeat(actor, "master-monster-hunter");
}

// The bonus is once per day against a creature, not one token of it: keyed on the base actor.
function creatureKey(target) {
  const actor = target?.actor ?? target;
  const base = actor && typeof actor === "object" ? intelActor(actor) : actor;
  const raw = String(base?.uuid ?? base?.id ?? "").trim();
  return raw ? `creature:${encodeURIComponent(raw).replaceAll(".", "%2E").replaceAll("$", "%24")}` : "";
}

function bonusLog(actor) {
  const value = actor?.getFlag?.(MODULE_ID, MONSTER_HUNTER_BONUS_FLAG) ?? actor?.flags?.[MODULE_ID]?.[MONSTER_HUNTER_BONUS_FLAG];
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// Whether this Recall Knowledge result earns the bonus. `prey`: the check was about the ranger's
// hunted prey. `now`: in-game seconds.
export function monsterHunterBonus({ actor, target, outcome, prey = false, now = 0 } = {}) {
  if (!hasMonsterHunter(actor)) return { grant: false, reason: "no-feat" };
  if (!prey) return { grant: false, reason: "not-prey" };
  const good = outcome === "criticalsuccess" || (outcome === "success" && hasMasterMonsterHunter(actor));
  if (!good) return { grant: false, reason: "outcome" };
  const key = creatureKey(target);
  const last = Number(bonusLog(actor)[key]);
  if (key && Number.isFinite(last) && Number(now) - last < DAY_SECONDS) return { grant: false, reason: "used-today" };
  return { grant: true, reason: "" };
}

export function nextMonsterHunterBonuses(value, target, now) {
  const key = creatureKey(target);
  const log = value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
  if (key) log[key] = Number(now) || 0;
  return log;
}

export async function recordMonsterHunterBonus(actor, target, now) {
  if (typeof actor?.setFlag !== "function") return;
  await actor.setFlag(MODULE_ID, MONSTER_HUNTER_BONUS_FLAG, nextMonsterHunterBonuses(bonusLog(actor), target, now));
}
