import { actorItems, collectionValues } from "../foundry-data.js";
import { t } from "../i18n.js";
import { isDnd5e } from "../system.js";
import { dnd5eSmarts, isDnd5eCaster, typicalDamage, wieldsDnd5eWeapon } from "../systems/dnd5e/npc-facts.js";
import { fightEvents, isEventCreature } from "./fight-memory.js";

// How an NPC sees its foes: by what they did in this fight and what they plainly are, never by what
// is hidden on their sheets. Design: docs/superpowers/specs/2026-12-28-npc-targeting-design.md.

// Target points per doubling: a foe twice as dangerous is worth what one half as hard to drop is.
export const POINTS_PER_DOUBLING = 40;
const RATIO_LIMIT = 4;
// How much each past round's deeds fade per round since.
const ROUND_FADE = 0.75;
// Share of a creature's danger left while it lies dying.
const DYING_DANGER = 0.15;
const FORESIGHT = 1.3;
const POINTS_PER_5_FEET = 6;
const MAX_DISTANCE_POINTS = 60;

const SMARTS = {
  mindless: { danger: 0, effect: 0, grudge: 0, lastAttacker: 35, distance: 1, isolated: 0, tactic: false },
  animal: { danger: 0, effect: 0.4, grudge: 50, lastAttacker: 0, distance: 0.4, isolated: 15, tactic: true },
  average: { danger: 1, effect: 1, grudge: 25, lastAttacker: 0, distance: 0, isolated: 0, tactic: true },
  clever: { danger: 1, effect: 1, grudge: 15, lastAttacker: 0, distance: 0, isolated: 0, tactic: true, foresight: true, finish: 20 },
};

function document(entity) {
  const actor = entity?.actor?.document ?? entity?.actor?.object ?? entity?.actor;
  return actor && typeof actor === "object" ? actor : null;
}

function actingActor(context) {
  return context?.actor?.document ?? context?.combatant?.actor ?? context?.actor ?? null;
}

export function canUseFullAggro(context) {
  const isGM = context?.isGM === true || globalThis.game?.user?.isGM === true;
  if (!isGM) return false;
  const type = context?.profile?.actorType ?? context?.actor?.profile?.actorType
    ?? actingActor(context)?.type ?? actingActor(context)?.document?.type;
  return String(type ?? "").toLowerCase() === "npc";
}

/** The GM planning an NPC: targets are judged by the fight. */
export function judgesByFight(context) {
  return canUseFullAggro(context);
}

export function npcSmarts(context) {
  const actor = actingActor(context);
  if (isDnd5e()) return dnd5eSmarts(actor);
  const traits = new Set([
    ...collectionValues(context?.profile?.traits),
    ...collectionValues(actor?.system?.traits?.value),
  ].map((trait) => String(trait).toLowerCase()));
  if (traits.has("mindless")) return "mindless";
  const rawInt = actor?.system?.abilities?.int?.mod;
  const int = Number.isFinite(rawInt) ? rawInt : 0;
  if (traits.has("animal") || int <= -4) return "animal";
  return int >= 2 ? "clever" : "average";
}

export function smartsProfile(context) {
  return SMARTS[npcSmarts(context)];
}

function hasCondition(entity, slug) {
  const conditions = entity?.conditions;
  const slugs = Array.isArray(conditions) ? conditions.map((entry) => entry?.slug ?? entry) : conditions?.slugs ?? [];
  return slugs.includes(slug) || Number(conditions?.values?.[slug]) > 0;
}

export function isDown(entity) {
  return hasCondition(entity, "dying") || hasCondition(entity, "unconscious") || Number(entity?.hpPercent) === 0;
}

// Someone whose trade is spells. Focus spells, innate spells and items don't make a caster.
export function isPlainCaster(entity) {
  if (isDnd5e()) return isDnd5eCaster(entity);
  return actorItems(document(entity), "spellcastingEntry")
    .some((entry) => ["prepared", "spontaneous", "flexible"].includes(String(entry?.system?.prepared?.value ?? "")));
}

function holdsWeapon(entity) {
  if (isDnd5e()) return wieldsDnd5eWeapon(entity);
  return actorItems(document(entity), "weapon").some((weapon) => weapon?.isHeld === true || Number(weapon?.system?.equipped?.handsHeld) > 0);
}

export function creatureLevel(context, entity) {
  const actor = document(entity);
  for (const value of [entity?.level, actor?.level, actor?.system?.details?.level?.value, context?.profile?.level]) {
    if (Number.isFinite(value)) return value;
  }
  return 1;
}

// HP a turn a creature like this one usually swings, before it has shown anything.
function expectedDanger(context, entity) {
  const typical = isDnd5e() ? typicalDamage(entity) : 1.2 * Math.max(4, 2 * creatureLevel(context, entity) + 6);
  return typical * (holdsWeapon(entity) || isPlainCaster(entity) || document(entity)?.type === "npc" ? 1 : 0.85);
}

function currentRound(context) {
  return Math.max(1, Number(context?.combat?.round) || 1);
}

function events(context) {
  return context?.fightEvents ?? fightEvents(context?.combat?.id);
}

// Full rounds since the foes first did something. The rounds spent closing in show nothing about
// anyone, and neither does having acted earlier or later in this one.
function roundsSeen(context) {
  const pool = foes(context);
  const first = events(context).find((event) => event.kind !== "control" && pool.some((foe) => isEventCreature(event.source, foe)));
  return first ? Math.max(0, currentRound(context) - first.round) : 0;
}

/** What this foe did so far: { damage, healing, control, toSelf, lastAttacker, swing }. */
export function fightRecord(context, entity) {
  const deeds = events(context);
  const self = { id: context?.token?.id, token: context?.token, actor: { document: actingActor(context) } };
  const record = { damage: 0, healing: 0, control: 0, toSelf: 0, lastAttacker: false, swing: 0 };
  if (!deeds.length) return record;
  const round = currentRound(context);
  for (const event of deeds) {
    const atSelf = event.kind === "damage" && isEventCreature(event.target, self);
    const own = isEventCreature(event.source, entity);
    if (atSelf) record.lastAttacker = own;
    if (!own) continue;
    if (event.kind === "control") {
      record.control += 1;
      continue;
    }
    record[event.kind] += event.amount;
    if (atSelf) record.toSelf += event.amount;
    record.swing += event.amount * ROUND_FADE ** Math.max(0, round - event.round);
  }
  return record;
}

const dangerCache = new WeakMap();

/** HP a round this foe swings: what it was seen doing, over a one-round guess that fades. */
export function foeDanger(context, entity) {
  let cache = dangerCache.get(context);
  if (!cache) dangerCache.set(context, cache = new WeakMap());
  if (cache.has(entity)) return cache.get(entity);
  const record = fightRecord(context, entity);
  let seen = 0;
  for (let round = 1; round <= roundsSeen(context); round += 1) seen += ROUND_FADE ** round;
  let danger = (expectedDanger(context, entity) + record.swing) / (1 + seen);
  if (smartsProfile(context).foresight) {
    if (isPlainCaster(entity)) danger *= FORESIGHT;
    if (record.healing > 0) danger *= FORESIGHT;
  }
  if (isDown(entity)) danger *= DYING_DANGER;
  cache.set(entity, danger);
  return danger;
}

function foes(context) {
  return collectionValues(context?.enemies ?? context?.battlefield?.enemies ?? context?.targets).filter(Boolean);
}

/** This foe's danger against the average foe's (1 = average). */
export function dangerRatio(context, entity) {
  const pool = foes(context);
  if (!pool.length) return 1;
  const mean = pool.reduce((total, foe) => total + foeDanger(context, foe), 0) / pool.length;
  return mean > 0 ? foeDanger(context, entity) / mean : 1;
}

export function ratioPoints(ratio) {
  return POINTS_PER_DOUBLING * Math.log2(Math.max(1 / RATIO_LIMIT, Math.min(RATIO_LIMIT, ratio)));
}

function center(entity) {
  const point = entity?.center ?? entity?.token?.center;
  return Number.isFinite(point?.x) && Number.isFinite(point?.y) ? point : null;
}

// Nobody of its side within two squares.
function isIsolated(context, entity) {
  const own = center(entity);
  const size = Number(globalThis.canvas?.grid?.size);
  if (!own || !(size > 0)) return false;
  return !foes(context).some((other) => other !== entity && other.id !== entity.id && !isDown(other) && center(other)
    && Math.max(Math.abs(center(other).x - own.x), Math.abs(center(other).y - own.y)) <= size * 2.5);
}

/** Who this NPC wants to go for, whatever the action: named point terms. */
export function interestParts(context, entity) {
  const smarts = smartsProfile(context);
  const record = fightRecord(context, entity);
  const hurtSelf = foes(context).reduce((total, foe) => total + fightRecord(context, foe).toSelf, 0);
  const distance = Number(entity?.distance);
  return {
    danger: smarts.danger * ratioPoints(dangerRatio(context, entity)),
    grudge: (hurtSelf > 0 ? smarts.grudge * record.toSelf / hurtSelf : 0) + (record.lastAttacker ? smarts.lastAttacker : 0),
    distance: Number.isFinite(distance)
      ? -smarts.distance * Math.min(MAX_DISTANCE_POINTS, Math.max(0, distance - 5) / 5 * POINTS_PER_5_FEET) : 0,
    isolated: smarts.isolated && isIsolated(context, entity) ? smarts.isolated : 0,
  };
}

export function interestValue(context, entity) {
  return Object.values(interestParts(context, entity)).reduce((total, value) => total + value, 0);
}

/** Why this NPC wants this foe, in words: only what happened. */
export function interestReasons(context, entity) {
  const record = fightRecord(context, entity);
  const smarts = smartsProfile(context);
  const reasons = [];
  if (smarts.danger) {
    if (record.damage > 0) reasons.push(t("Aggro.DealtDamage", "Dealt {amount} damage this fight.", { amount: record.damage }));
    if (record.healing > 0) reasons.push(t("Aggro.HealedHp", "Healed {amount} HP this fight.", { amount: record.healing }));
  }
  if (record.lastAttacker && smarts.lastAttacker) reasons.push(t("Aggro.LastAttacker", "Hurt this creature last."));
  else if (record.toSelf > 0 && smarts.grudge) reasons.push(t("Aggro.HurtSelf", "Hurt this creature."));
  if (smarts.distance === 1 && Number.isFinite(Number(entity?.distance))
    && foes(context).every((foe) => foe === entity || isDown(foe) || !(Number(foe.distance) < Number(entity.distance)))) {
    reasons.push(t("Aggro.Nearest", "Nearest enemy."));
  }
  return reasons;
}
