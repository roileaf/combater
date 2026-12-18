// Encounter odds: reads a PF2e actor into the plain combatant profile that
// engine/encounter-sim/simulate.js plays out. Everything here is read-only.
//
// Features are recognized by feat/action slug (falling back to the item name), so any party gets
// its own tactics: a Titan Wrestler monk trips, a rogue sneak attacks, a ranger hunts prey and
// Disrupts Prey, a thaumaturge exploits, a caster spends its top slots on a damaging spell.

import { strikeValue } from "../engine/encounter-sim/simulate.js";

const SIZE_ORDER = ["tiny", "sm", "med", "lg", "huge", "grg"];

function slugOf(item) {
  return String(item?.slug ?? item?.system?.slug ?? item?.name ?? "")
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function itemSlugs(actor) {
  return new Set((actor?.items?.contents ?? Array.from(actor?.items ?? [])).map(slugOf));
}

function statValue(stat) {
  const value = stat?.mod ?? stat?.totalModifier ?? stat?.value;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function sizeStep(size, steps) {
  const index = Math.max(0, SIZE_ORDER.indexOf(size));
  return SIZE_ORDER[Math.min(SIZE_ORDER.length - 1, index + steps)];
}

const TRIP_FEATS = ["titan-wrestler", "wrestler-dedication", "knockdown", "improved-knockdown", "slam-down", "trip-up"];
const STAND_STILL = ["stand-still"];
const DISRUPT_PREY = ["disrupt-prey"];
const REACTIVE_STRIKE = ["reactive-strike", "attack-of-opportunity"];
const KIP_UP = ["kip-up"];

// Rogue sneak attack: 1d6, 2d6 at 5, 3d6 at 11, 4d6 at 17. A dedication's is 1d6. An NPC's
// Sneak Attack action states its dice in its description.
function sneakAttackFormula(actor, slugs, level) {
  if (!slugs.has("sneak-attack") && !slugs.has("sneak-attacker")) return null;
  if (actor?.type === "npc") {
    const item = (actor.items?.contents ?? []).find((i) => slugOf(i) === "sneak-attack");
    const match = String(item?.system?.description?.value ?? "").match(/(\d+d\d+)/);
    return match ? match[1] : "1d6";
  }
  const isRogue = slugOf(actor?.class) === "rogue";
  if (!isRogue) return "1d6";
  return `${1 + Math.floor((level + 1) / 6)}d6`;
}

async function strikeProfiles(actor) {
  const strikes = [];
  for (const action of (actor?.system?.actions ?? []).filter((a) => a?.type === "strike")) {
    let damage = "";
    try { damage = String(await action.damage?.({ getFormula: true }) ?? ""); } catch { damage = ""; }
    if (!damage || !Number.isFinite(Number(action.totalModifier))) continue;
    const traits = action.item?.system?.traits?.value ?? action.traits?.map?.((t) => t.name ?? t) ?? [];
    strikes.push({
      name: action.label ?? action.item?.name ?? "Strike",
      attack: Number(action.totalModifier),
      damage,
      agile: traits.includes("agile"),
      ranged: action.item?.isRanged === true || traits.some((trait) => /^range(-increment)?-\d+/.test(String(trait))),
      force: traits.includes("force") || traits.includes("ghost-touch"),
    });
  }
  // Keep the useful few: a creature uses its best melee and best ranged strike.
  return strikes.sort((a, b) => strikeValue(b) - strikeValue(a)).slice(0, 4);
}

// GMG moderate spell damage for a 2-action spell, by creature level.
const NPC_SPELL_DAMAGE = [5, 7, 9, 11, 13, 15, 17, 19, 22, 24, 26, 28, 31, 33, 35, 38, 40, 42, 45, 48, 50, 53, 55, 58, 60, 63];

function entrySpells(entry) {
  return entry?.spells?.contents ?? Array.from(entry?.spells ?? []);
}

function spellRank(spell) {
  return Number(spell?.rank ?? spell?.system?.level?.value ?? 0);
}

// A spell that hurts the other side, not a cantrip: what the simulator can play as a blast.
// PF2e healing spells (Heal, Soothe) carry damage partials too: only partials whose kinds include
// "damage" count, and vitality (it hurts only undead) only when the foes include undead.
export function isDamagingSpell(spell, { vsUndead = false } = {}) {
  if (!spell) return false;
  const traits = spell.system?.traits?.value ?? [];
  if (spell.isCantrip || traits.includes("cantrip")) return false;
  return Object.values(spell.system?.damage ?? {}).some((partial) => {
    const kinds = Array.isArray(partial?.kinds) ? partial.kinds : (partial?.kinds ? Array.from(partial.kinds) : ["damage"]);
    return kinds.includes("damage") && (partial?.type !== "vitality" || vsUndead);
  });
}

// Damage that only vitality carries (Heal): it hurts undead and nothing else.
function vitalityOnly(spell) {
  const partials = Object.values(spell?.system?.damage ?? {});
  return partials.length > 0 && partials.every((partial) => partial?.type === "vitality");
}

// The save a spell calls for: reflex, fortitude or will (Reflex when it doesn't say).
function spellSave(spell) {
  const save = spell?.system?.defense?.save?.statistic ?? spell?.system?.save?.value;
  return ["reflex", "fortitude", "will"].includes(save) ? save : "reflex";
}

function castOf(rank, spells) {
  const list = [].concat(spells);
  return { rank, area: list.some(isAreaSpell), vitality: list.every(vitalityOnly), save: spellSave(list[0]) };
}

function isAreaSpell(spell) {
  return Boolean(spell?.system?.area?.type ?? spell?.area?.type);
}

// The damaging casts an entry has left right now: prepared slots not expended, spontaneous slots
// of a rank that knows a damaging spell (a signature spell heightens into higher slots), focus
// spells (auto-heightened to half level, rounded up) up to the actor's focus pool, innate uses.
// `focusPool` is shared across an actor's entries so class and dedication focus spells draw on one
// pool.
export function remainingDamagingCasts(entry, { level = 0, vsUndead = false, focusPool = null } = {}) {
  const damages = (spell) => isDamagingSpell(spell, { vsUndead });
  const spells = entrySpells(entry);
  const byId = new Map(spells.map((spell) => [spell.id, spell]));
  const slots = entry?.system?.slots ?? {};
  const mode = entry?.system?.prepared?.value;
  const prepared = entry?.isPrepared ?? mode === "prepared";
  const spontaneous = entry?.isSpontaneous ?? mode === "spontaneous";
  const focus = entry?.isFocusPool ?? mode === "focus";
  const casts = [];
  if (prepared) {
    for (const [key, slot] of Object.entries(slots)) {
      const rank = Number(key.replace("slot", ""));
      for (const entrySlot of slot?.prepared ?? []) {
        const spell = byId.get(entrySlot?.id);
        if (!entrySlot?.expended && damages(spell)) casts.push(castOf(rank, spell));
      }
    }
  } else if (spontaneous) {
    const damaging = spells.filter(damages);
    for (const [key, slot] of Object.entries(slots)) {
      const rank = Number(key.replace("slot", ""));
      const known = damaging.filter((spell) => spellRank(spell) === rank || (spell.system?.location?.signature && spellRank(spell) <= rank));
      const left = Number(slot?.value ?? 0);
      for (let i = 0; known.length && i < left; i += 1) casts.push(castOf(rank, known));
    }
  } else if (focus) {
    const damaging = spells.filter(damages);
    const pool = focusPool ?? { left: Number(entry?.actor?.system?.resources?.focus?.value ?? 0) };
    const rank = Math.max(1, Math.ceil(level / 2));
    for (; damaging.length && pool.left > 0; pool.left -= 1) casts.push(castOf(rank, damaging));
  } else {
    for (const spell of spells.filter(damages)) {
      const uses = Number(spell.system?.location?.uses?.value ?? 1);
      for (let i = 0; i < uses; i += 1) casts.push(castOf(spellRank(spell), spell));
    }
  }
  return casts;
}

export function spellProfile(actor, level, { vsUndead = false } = {}) {
  const entries = actor?.spellcasting?.contents ?? Array.from(actor?.spellcasting ?? []);
  const focusPool = { left: Number(actor?.system?.resources?.focus?.value ?? 0) };
  let dc = null;
  const casts = [];
  for (const entry of entries) {
    const entryDc = Number(entry?.statistic?.dc?.value);
    if (!Number.isFinite(entryDc)) continue;
    const entryCasts = remainingDamagingCasts(entry, { level, vsUndead, focusPool });
    if (!entryCasts.length) continue;
    dc = Math.max(dc ?? 0, entryDc);
    casts.push(...entryCasts);
  }
  if (!casts.length || dc === null) return null;
  // The caster spends its best casts first: the top two ranks it still has.
  // Prefer blasts that hurt anyone; keep vitality-only casts (Heal) only when there is nothing else,
  // and then aim them at undead alone.
  const general = casts.filter((cast) => !cast.vitality);
  const pool = general.length ? general : casts;
  const poolTop = Math.max(...pool.map((cast) => cast.rank));
  const usable = pool.filter((cast) => cast.rank >= poolTop - 1);
  const area = usable.some((cast) => cast.area);
  const saves = usable.map((cast) => cast.save);
  const save = ["reflex", "fortitude", "will"].reduce((best, s) => (saves.filter((x) => x === s).length > saves.filter((x) => x === best).length ? s : best), "reflex");
  const extra = { save, ...(general.length ? {} : { vitalityOnly: true }) };
  if (actor?.type === "npc") {
    const avg = NPC_SPELL_DAMAGE[Math.max(0, Math.min(NPC_SPELL_DAMAGE.length - 1, level))];
    return { dc, damage: `${Math.max(1, Math.round(avg / 3.5))}d6`, targets: area ? 2 : 1, uses: Math.min(3, usable.length), ...extra };
  }
  return { dc, damage: `${2 * Math.max(1, poolTop)}d6`, targets: area ? 3 : 1, uses: usable.length, preferred: area, ...extra };
}

// How often a once-in-a-while ability works in one fight: its frequency, or always.
function abilityUses(actor, slugList) {
  const item = (actor?.items?.contents ?? []).find((i) => slugList.includes(slugOf(i)));
  const max = Number(item?.system?.frequency?.max);
  return Number.isFinite(max) && max > 0 ? max : Infinity;
}

// Ranger precision edge: 1d8, 2d8 at 11, 3d8 at 19.
function precisionEdge(level) {
  return `${level >= 19 ? 3 : level >= 11 ? 2 : 1}d8`;
}

export async function encounterSimProfile(actor, { side, initiative, vsUndead = false } = {}) {
  if (!actor) return null;
  const system = actor.system ?? {};
  const level = Number(system.details?.level?.value ?? actor.level ?? 0);
  const hp = Number(system.attributes?.hp?.value ?? system.attributes?.hp?.max ?? 0);
  const slugs = itemSlugs(actor);
  const size = system.traits?.size?.value ?? "med";
  const athletics = statValue(actor.skills?.athletics);
  const features = {};
  if (athletics !== null && TRIP_FEATS.some((s) => slugs.has(s))) {
    features.trip = { modifier: athletics, maxSize: sizeStep(size, slugs.has("titan-wrestler") ? 2 : 1) };
  }
  const sneak = sneakAttackFormula(actor, slugs, level);
  if (sneak) features.sneakAttack = sneak;
  if (slugs.has("hunt-prey")) features.huntPrey = { precision: slugs.has("precision") ? precisionEdge(level) : null };
  if (slugs.has("exploit-vulnerability")) features.exploit = 2 + Math.floor(level / 2);
  if (slugs.has("flurry-of-blows")) features.flurry = true;
  if (STAND_STILL.some((s) => slugs.has(s))) features.standStill = true;
  if (DISRUPT_PREY.some((s) => slugs.has(s))) features.disruptPrey = true;
  if (REACTIVE_STRIKE.some((s) => slugs.has(s))) features.reactiveStrike = true;
  if (KIP_UP.some((s) => slugs.has(s))) features.kipUp = { uses: abilityUses(actor, KIP_UP) };
  const spell = spellProfile(actor, level, { vsUndead });
  if (spell) features.spell = spell;
  const fly = system.movement?.speeds?.fly ?? (system.attributes?.speed?.otherSpeeds ?? []).find((s) => s?.type === "fly");
  return {
    id: actor.uuid ?? actor.id,
    name: actor.name,
    side,
    level,
    hp,
    ac: Number(actor.armorClass?.value ?? system.attributes?.ac?.value ?? 10 + level),
    saves: {
      fortitude: statValue(actor.saves?.fortitude) ?? level + 5,
      reflex: statValue(actor.saves?.reflex) ?? level + 5,
      will: statValue(actor.saves?.will) ?? level + 5,
    },
    size,
    traits: Array.from(system.traits?.value ?? []),
    immunities: (system.attributes?.immunities ?? []).map((i) => i?.type ?? i),
    // A creature with a fly Speed is treated as airborne, out of Trip reach.
    flying: Number(fly?.value ?? fly) > 0,
    ...(Number.isFinite(Number(initiative)) ? { initiative: Number(initiative) } : {}),
    strikes: await strikeProfiles(actor),
    features,
  };
}
