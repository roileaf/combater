// Encounter odds: reads a PF2e actor into the plain combatant profile that
// engine/encounter-sim/simulate.js plays out. Everything here is read-only.
//
// Features are recognized by feat/action slug (falling back to the item name), so any party gets
// its own tactics: a Titan Wrestler monk trips, a rogue sneak attacks, a ranger hunts prey and
// Disrupts Prey, a thaumaturge exploits, a caster spends its top slots on a damaging spell.

import { averageFormula } from "../engine/encounter-sim/dice.js";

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
      ranged: Boolean(action.item?.isRanged ?? action.item?.system?.range),
      force: traits.includes("force") || traits.includes("ghost-touch"),
    });
  }
  // Keep the useful few: a creature uses its best melee and best ranged strike.
  return strikes.sort((a, b) => (b.attack + averageFormula(b.damage) / 2) - (a.attack + averageFormula(a.damage) / 2)).slice(0, 4);
}

// GMG moderate spell damage for a 2-action spell, by creature level.
const NPC_SPELL_DAMAGE = [5, 7, 9, 11, 13, 15, 17, 19, 22, 24, 26, 28, 31, 33, 35, 38, 40, 42, 45, 48, 50, 53, 55, 58, 60, 63];

function spellProfile(actor, level) {
  const entries = actor?.spellcasting?.contents ?? Array.from(actor?.spellcasting ?? []);
  const dcs = entries.map((entry) => Number(entry?.statistic?.dc?.value)).filter(Number.isFinite);
  if (!dcs.length) return null;
  const dc = Math.max(...dcs);
  if (actor?.type === "npc") {
    const avg = NPC_SPELL_DAMAGE[Math.max(0, Math.min(NPC_SPELL_DAMAGE.length - 1, level))];
    return { dc, damage: `${Math.max(1, Math.round(avg / 3.5))}d6`, targets: 2, uses: 3 };
  }
  // A PC: count prepared/spontaneous slots in the two highest ranks with any.
  const rank = Math.max(1, Math.min(10, Math.ceil(level / 2)));
  let uses = 0;
  for (const entry of entries) {
    const slots = entry?.system?.slots ?? {};
    for (const r of [rank, rank - 1]) uses += Number(slots[`slot${r}`]?.max ?? 0);
  }
  if (!uses) return null;
  return { dc, damage: `${2 * rank}d6`, targets: 3, uses, preferred: true };
}

export async function encounterSimProfile(actor, { side } = {}) {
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
  if (slugs.has("hunt-prey")) features.huntPrey = { precision: slugs.has("precision") ? "1d8" : null };
  if (slugs.has("exploit-vulnerability")) features.exploit = 2 + Math.floor(level / 2);
  if (slugs.has("flurry-of-blows")) features.flurry = true;
  if (STAND_STILL.some((s) => slugs.has(s))) features.standStill = true;
  if (DISRUPT_PREY.some((s) => slugs.has(s))) features.disruptPrey = true;
  if (REACTIVE_STRIKE.some((s) => slugs.has(s))) features.reactiveStrike = true;
  if (KIP_UP.some((s) => slugs.has(s))) features.kipUp = true;
  const spell = spellProfile(actor, level);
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
    flying: side === "foe" && Boolean(fly) && !features.trip,
    strikes: await strikeProfiles(actor),
    features,
  };
}
