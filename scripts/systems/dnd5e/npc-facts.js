import { actorItems } from "../../foundry-data.js";

// What a D&D 5e creature plainly is, for NPCs judging their foes (rules/npc-targeting.js).

const MINDLESS_TYPES = new Set(["undead", "construct", "ooze", "plant"]);
// A monster with this many leveled spells is a spellcaster by trade.
const CASTER_SPELLS = 3;

function sheet(entity) {
  return entity?.actor?.document ?? entity?.actor ?? entity ?? null;
}

const number = (value) => (value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);

// Characters have a level, everyone else a Challenge Rating.
function power(entity) {
  const details = sheet(entity)?.system?.details;
  const level = sheet(entity)?.type === "npc" ? null : number(details?.level);
  return level !== null ? { level } : { cr: number(details?.cr) ?? 1 };
}

/** HP a round it usually takes off its foes, misses included. */
export function typicalDamage(entity) {
  const { level, cr } = power(entity);
  return level !== undefined ? 4 + 2.2 * level : 3 + 3.5 * cr;
}

export function typicalHp(entity) {
  const { level, cr } = power(entity);
  return level !== undefined ? 3 + 7 * level : 10 + 17 * cr;
}

export function dnd5eSmarts(actor) {
  const type = String(actor?.system?.details?.type?.value ?? "").toLowerCase();
  const int = number(actor?.system?.abilities?.int?.mod) ?? 0;
  // 5e has no mindless trait: Intelligence 3 or less on something that isn't a living animal.
  if (int <= -4 && MINDLESS_TYPES.has(type)) return "mindless";
  if (type === "beast" || int <= -4) return "animal";
  return int >= 2 ? "clever" : "average";
}

export function isDnd5eCaster(entity) {
  const actor = sheet(entity);
  if (actor?.type === "npc") return actorItems(actor, "spell").filter((spell) => number(spell?.system?.level) > 0).length >= CASTER_SPELLS;
  return actorItems(actor, "class").some((entry) => ["full", "pact"].includes(entry?.system?.spellcasting?.progression));
}

export function wieldsDnd5eWeapon(entity) {
  return actorItems(sheet(entity), "weapon").some((weapon) => weapon?.system?.equipped === true);
}
