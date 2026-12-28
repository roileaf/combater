import { MODULE_ID } from "../constants.js";
import { collectionValues } from "../foundry-data.js";
import { isDnd5e, systemFlags } from "../system.js";
import { registerDnd5eFightMemoryHooks } from "../systems/dnd5e/fight-memory.js";
import { combatForMessage } from "./observed-intel.js";

// Who hurt, healed or controlled whom in this fight. The client that posts a chat message stamps what
// happened on it, so the chat log is the memory: it survives a reload, and undoing the damage or
// deleting the message forgets it. D&D 5e has no card for applied damage: that part is kept on the
// encounter (systems/dnd5e/fight-memory.js).
export const FIGHT_EVENT_FLAG = "fightEvent";

export function cuePattern(words) {
  return new RegExp(`\\b(${words.join("|")})\\b`, "i");
}

// Control: actions and spells that impose conditions or restrict an enemy's options.
export const CONTROL_WORDS = cuePattern([
  "slow", "slowed", "fear", "frighten", "frightened", "stun", "stunned", "paralyze", "paralyzed",
  "grapple", "grab", "grabbed", "trip", "knockdown", "restrain", "restrained", "immobilize",
  "immobilized", "entangle", "wall", "web", "command", "bane", "blind", "blinded", "dazzle",
  "dazzled", "sicken", "sickened", "nauseate", "demoralize", "feint", "bon mot", "confuse",
  "confusion", "sleep", "stupefy", "stupefied", "clumsy", "enfeeble", "enfeebled", "drained",
  "doomed", "fascinate", "hideous laughter", "shove", "reposition", "disarm", "hold person",
  "petrify", "deafen", "calm emotions", "synesthesia", "create a diversion", "stuck",
]);

// How far back a damage roll may be to explain damage applied without naming its item.
const ROLL_LOOKBACK = 15;
const ROLL_LOOKBACK_MS = 3 * 60 * 1000;
const LOST_PATHS = new Set(["system.attributes.hp.value", "system.attributes.hp.temp", "system.attributes.hp.sp.value"]);

const words = (value) => String(value ?? "").replace(/[-_]+/g, " ");
const lastPart = (value) => (value ? String(value?.id ?? value).split(".").at(-1) : null);

function speakerRef(message) {
  const actorUuid = message?.actor?.uuid ?? (message?.speaker?.actor ? `Actor.${message.speaker.actor}` : null);
  const tokenId = message?.speaker?.token ?? null;
  return actorUuid || tokenId ? { actorUuid, tokenId } : null;
}

// "Scene.s.Token.t.Actor.a" (an unlinked token's own actor) names its token too.
function actorRef(uuid) {
  if (!uuid) return null;
  return { actorUuid: String(uuid), tokenId: /\.Token\.([^.]+)/.exec(String(uuid))?.[1] ?? null };
}

function sameCreature(left, right) {
  if (!left || !right) return false;
  // Unlinked tokens share a base actor, never a token.
  if (left.tokenId && right.tokenId) return left.tokenId === right.tokenId;
  return Boolean(left.actorUuid) && left.actorUuid === right.actorUuid;
}

function messageItem(message) {
  // The item getter can throw when the origin is gone.
  try { return message?.item ?? null; } catch { return null; }
}

function appliedAmount(applied) {
  return collectionValues(applied?.updates)
    .filter((update) => LOST_PATHS.has(update?.path))
    .reduce((total, update) => total + Math.abs(Number(update.value) || 0), 0);
}

// The creature behind the latest damage (or healing) roll aimed at `target`.
function latestRoller(message, target, recent) {
  const now = Number(message?.timestamp) || Date.now();
  for (const roll of recent.slice(-ROLL_LOOKBACK).toReversed()) {
    const context = systemFlags(roll).context;
    if (context?.type !== "damage-roll" || now - (Number(roll.timestamp) || 0) > ROLL_LOOKBACK_MS) continue;
    const aimed = context.target ? { actorUuid: context.target.actor ?? null, tokenId: lastPart(context.target.token) } : null;
    if (sameCreature(aimed, target)) return speakerRef(roll);
  }
  return null;
}

function controlEvent(message, flags) {
  if (isDnd5e()) {
    const used = message.type === "usage" ? message.system?.item : null;
    return used?.type === "spell" && CONTROL_WORDS.test(words(used.name ?? messageItem(message)?.name));
  }
  const item = messageItem(message);
  if (flags.casting && item?.type === "spell") return CONTROL_WORDS.test(`${words(item.slug)} ${words(item.name)}`);
  if (!["success", "criticalSuccess"].includes(flags.context?.outcome)) return false;
  return collectionValues(flags.context?.options)
    .some((option) => /^(?:origin:)?action:/.test(String(option)) && CONTROL_WORDS.test(words(String(option).split(":").at(-1))));
}

/** One chat message -> what happened in the fight, or null. `recent` is the chat log so far. */
export function fightEventForMessage(message, combat, recent = []) {
  if (!message || !combat?.started) return null;
  const flags = systemFlags(message);
  const event = (kind, amount, source, target) => ({ combatId: combat.id, round: Number(combat.round) || 1, kind, amount, source, target });
  if (flags.context?.type === "damage-taken") {
    const amount = appliedAmount(flags.appliedDamage);
    const target = speakerRef(message);
    if (!(amount > 0) || !target) return null;
    const source = actorRef(flags.origin?.actor) ?? latestRoller(message, target, recent);
    const healing = flags.appliedDamage.isHealing === true;
    if (!healing && sameCreature(source, target)) return null;
    return event(healing ? "healing" : "damage", amount, source, target);
  }
  const source = speakerRef(message);
  return source && controlEvent(message, flags) ? event("control", 0, source, null) : null;
}

let memory = null;

export function invalidateFightMemory() {
  memory = null;
}

function damageOnEncounter(combatId) {
  const combat = collectionValues(globalThis.game?.combats).find((entry) => entry?.id === combatId);
  return Object.values(combat?.flags?.[MODULE_ID]?.fightEvents ?? {}).filter((event) => event?.combatId === combatId);
}

/** Everything remembered about one combat, oldest first. */
export function fightEvents(combatId) {
  if (!combatId) return [];
  if (!memory) {
    memory = new Map();
    for (const message of collectionValues(globalThis.game?.messages)) {
      const event = message?.flags?.[MODULE_ID]?.[FIGHT_EVENT_FLAG];
      if (!event?.combatId || systemFlags(message).appliedDamage?.isReverted === true) continue;
      if (!memory.has(event.combatId)) memory.set(event.combatId, []);
      memory.get(event.combatId).push(isDnd5e() ? { ...event, at: message.timestamp } : event);
    }
  }
  if (isDnd5e() && !memory.get(combatId)?.complete) {
    const all = [...(memory.get(combatId) ?? []), ...damageOnEncounter(combatId)].toSorted((left, right) => left.at - right.at);
    memory.set(combatId, Object.assign(all, { complete: true }));
  }
  return memory.get(combatId) ?? [];
}

/** Whether an event's `source` or `target` is this battlefield entry (or the acting creature). */
export function isEventCreature(ref, entity) {
  if (!ref || !entity) return false;
  return sameCreature(ref, {
    tokenId: entity.token?.id ?? entity.id ?? null,
    actorUuid: entity.actor?.document?.uuid ?? entity.actor?.uuid ?? null,
  });
}

export function registerFightMemoryHooks() {
  if (isDnd5e()) registerDnd5eFightMemoryHooks(invalidateFightMemory);
  Hooks.on("preCreateChatMessage", (message) => {
    const combat = combatForMessage(message);
    if (!combat) return;
    const event = fightEventForMessage(message, combat, collectionValues(globalThis.game?.messages));
    if (event) message.updateSource({ [`flags.${MODULE_ID}.${FIGHT_EVENT_FLAG}`]: event });
  });
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"]) {
    Hooks.on(hook, (message) => {
      if (message?.flags?.[MODULE_ID]?.[FIGHT_EVENT_FLAG]) invalidateFightMemory();
    });
  }
}
