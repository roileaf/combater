import { MODULE_ID } from "../../constants.js";
import { collectionValues } from "../../foundry-data.js";

// D&D 5e's side of the fight memory (rules/fight-memory.js). dnd5e posts no card when damage is
// applied, so hit points changing is the event. The client that applies it knows whose roll it was
// (dnd5e.preApplyDamage) and passes that along with the update; the active GM's client writes the
// event on the encounter.

// How far back a damage roll may be to explain hit points changed without naming one.
const ROLL_LOOKBACK = 15;
const ROLL_LOOKBACK_MS = 3 * 60 * 1000;

const lastPart = (uuid) => String(uuid ?? "").split(".").at(-1) || null;
const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

function speakerRef(message) {
  const speaker = message?.speaker;
  return speaker?.token || speaker?.actor ? { actorUuid: speaker.actor ? `Actor.${speaker.actor}` : null, tokenId: speaker.token ?? null } : null;
}

// Damage about to be applied on this client: actor uuid -> who rolled it.
const pending = new Map();

export function noteDamageSource(actor, options) {
  const source = speakerRef(options?.originatingMessage);
  if (source) pending.set(actor.uuid, source);
  else pending.delete(actor.uuid);
}

/** preUpdateActor: the update's options reach every client. */
export function passDamageSource(actor, changed, options) {
  if (changed?.system?.attributes?.hp === undefined && !Object.keys(changed ?? {}).some((key) => key.startsWith("system.attributes.hp"))) return;
  const source = pending.get(actor.uuid);
  if (!source) return;
  pending.delete(actor.uuid);
  options[MODULE_ID] = { ...options[MODULE_ID], damageSource: source };
}

// The creature behind the latest damage (or healing) roll aimed at the token.
function latestRoller(combatant, healing, recent, now) {
  for (const message of recent.slice(-ROLL_LOOKBACK).toReversed()) {
    if (message?.type !== "damage" || (message.system?.isHealing === true) !== healing) continue;
    if (now - number(message.timestamp) > ROLL_LOOKBACK_MS) continue;
    const aimed = collectionValues(message.system?.targets).some((target) => (target?.token
      ? lastPart(target.token) === combatant.tokenId : lastPart(target?.actor) === combatant.actorId));
    if (aimed) return speakerRef(message);
  }
  return null;
}

/** An actor's hit points changed (dnd5e passes the old ones along) -> the fight event, or null. */
export function hpFightEvent({ actor, options, combat, source = null, recent = [], now = Date.now() }) {
  const before = options?.dnd5e?.hp;
  const after = actor?.system?.attributes?.hp;
  if (!before || !after || !combat?.started || options.isRest || options.isAdvancement) return null;
  const combatant = collectionValues(combat.combatants)
    .find((entry) => (actor.token?.id ? entry.tokenId === actor.token.id : entry.actorId === actor.id));
  if (!combatant) return null;
  const gained = number(after.value) - number(before.value);
  const lost = -gained - Math.min(0, number(after.temp) - number(before.temp));
  const healing = gained > 0;
  const amount = healing ? gained : lost;
  if (!(amount > 0)) return null;
  const by = source ?? latestRoller(combatant, healing, recent, now);
  // Hit points put back by hand are a correction, and temporary ones running out are no attack.
  if (!by && (healing || gained === 0)) return null;
  const target = { actorUuid: actor.uuid ?? null, tokenId: combatant.tokenId ?? null };
  const self = by && (by.tokenId && target.tokenId ? by.tokenId === target.tokenId : by.actorUuid === target.actorUuid);
  if (self && !healing) return null;
  return { combatId: combat.id, round: Number(combat.round) || 1, kind: healing ? "healing" : "damage", amount, source: by, target, at: now };
}

/** [combat, event] for every running encounter the actor is in. */
export function hpFightEvents(combats, input) {
  return collectionValues(combats).map((combat) => [combat, hpFightEvent({ ...input, combat })]).filter(([, event]) => event);
}

// Several creatures hurt at once (a Fireball) make one write.
const WRITE_DELAY_MS = 150;
const queue = new Map();

function remember(combat, event) {
  if (!queue.has(combat)) {
    queue.set(combat, []);
    setTimeout(() => {
      const events = queue.get(combat);
      queue.delete(combat);
      if (!globalThis.game?.combats?.get?.(combat.id)) return;
      const updates = Object.fromEntries(events.map((entry) => [`flags.${MODULE_ID}.fightEvents.${foundry.utils.randomID()}`, entry]));
      combat.update(updates).catch((error) => console.warn(`${MODULE_ID} | Could not remember damage:`, error));
    }, WRITE_DELAY_MS);
  }
  queue.get(combat).push(event);
}

export function registerDnd5eFightMemoryHooks(invalidate) {
  Hooks.on("dnd5e.preApplyDamage", (actor, _amount, _updates, options) => noteDamageSource(actor, options));
  Hooks.on("preUpdateActor", passDamageSource);
  Hooks.on("updateActor", (actor, changed, options) => {
    // One writer: the active GM's client.
    if (game.user?.isActiveGM !== true || changed?.system?.attributes?.hp === undefined) return;
    const source = options?.[MODULE_ID]?.damageSource ?? null;
    for (const [combat, event] of hpFightEvents(game.combats, { actor, options, source, recent: collectionValues(game.messages) })) remember(combat, event);
  });
  Hooks.on("updateCombat", (_combat, changed) => {
    if (changed?.flags?.[MODULE_ID]?.fightEvents) invalidate();
  });
}
