// Aura prompts, the hooks: token moves and turn changes on the active GM's client become GM chat
// cards (see prompts.js). PF2e and SF2e only: their actors list their auras in `actor.auras`.

import { MODULE_ID } from "../constants.js";
import { collectionValues } from "../foundry-data.js";
import { t } from "../i18n.js";
import { movementPath } from "../reactions/engine.js";
import { turnStamp } from "../reactions/events.js";
import { feetBetween, pathEntersWithin } from "../reactions/geometry.js";
import { auraPromptsEnabled } from "../settings.js";
import { isPf2eFamily } from "../system.js";
import { AURA_EVENT, auraCardHtml, auraEventSentence, auraHits, createAuraPromptStore, readAura, rememberAuraHit, shouldPromptAura } from "./prompts.js";

const VIDEO = /\.(?:webm|mp4|m4v|ogv)(?:\?|$)/i;

/** Whether this client should be watching auras at all. */
export function auraEngineEnabled({ enabled, isActiveGM, supportedSystem } = {}) {
  return enabled === true && isActiveGM === true && supportedSystem === true;
}

/**
 * Whether a combatant's auras are the GM's to call: a creature no player owns, still in the fight,
 * and not hidden (PF2e switches a hidden token's auras off).
 */
export function auraSourceEligible(combatant) {
  const actor = combatant?.actor;
  const token = combatant?.token;
  if (!actor || !token || actor.hasPlayerOwner === true) return false;
  if (combatant.isDefeated === true || token.hidden === true || combatant.hidden === true) return false;
  return (actor.auras?.size ?? 0) > 0;
}

/** An undone move is no move; forced movement into an aura still enters it. */
export function movementEnters(movement, operation = null) {
  return Boolean(movement) && operation?.isUndo !== true && movement.method !== "undo";
}

function enabled() {
  const game = globalThis.game;
  return auraEngineEnabled({ enabled: auraPromptsEnabled(), isActiveGM: game?.user?.isActiveGM === true, supportedSystem: isPf2eFamily() });
}

function slugOf(name) {
  const sluggify = globalThis.game?.pf2e?.system?.sluggify;
  if (typeof sluggify === "function") return sluggify(String(name ?? ""));
  return String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// The ability that grants an aura: the item whose slug the aura took.
function auraItem(actor, slug) {
  return collectionValues(actor?.items).find((item) => (item.slug ?? item.system?.slug ?? slugOf(item.name)) === slug) ?? null;
}

function portrait(combatant) {
  const candidates = [combatant?.actor?.img, combatant?.token?.texture?.src, combatant?.img];
  return candidates.find((src) => typeof src === "string" && src && !VIDEO.test(src)) ?? "";
}

function creatureOf(combatant) {
  return {
    id: combatant.id,
    tokenId: combatant.tokenId ?? combatant.token?.id ?? null,
    name: combatant.name ?? combatant.actor?.name ?? "",
    img: portrait(combatant),
    token: combatant.token,
    disposition: combatant.token?.disposition ?? 0,
    combatant,
  };
}

function fightDeps(combat) {
  const sceneId = combat.scene?.id ?? combat.scene ?? null;
  const combatants = collectionValues(combat.combatants)
    .filter((combatant) => combatant.token && combatant.actor && (!sceneId || (combatant.token.parent?.id ?? combatant.sceneId) === sceneId));
  const creatures = combatants.map(creatureOf);
  const sources = creatures.filter((creature) => auraSourceEligible(creature.combatant)).map((creature) => {
    const actor = creature.combatant.actor;
    const auras = [...actor.auras.values()].map((aura) => {
      const item = auraItem(actor, aura.slug);
      const read = readAura(aura, item);
      return read ? { ...read, item } : null;
    }).filter(Boolean);
    return { ...creature, actor, auras };
  }).filter((source) => source.auras.length);
  return {
    sources,
    creatures,
    within: (source, creature, feet) => feetBetween(source.token, creature.token) <= feet,
    entered: (moverToken, path, otherToken, feet) => pathEntersWithin(moverToken, path, otherToken, feet),
  };
}

async function enrich(hit) {
  const raw = hit.aura.rolls.join(" ");
  const TextEditor = globalThis.foundry?.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  if (typeof TextEditor?.enrichHTML !== "function") return "";
  try {
    return await TextEditor.enrichHTML(raw, { rollData: hit.source.actor?.getRollData?.() ?? {}, relativeTo: hit.aura.item ?? hit.source.actor });
  } catch (error) {
    console.warn(`${MODULE_ID} | aura prompts`, error);
    return "";
  }
}

async function postCard(event, hit, targets, combat) {
  const ChatMessage = globalThis.ChatMessage;
  const gmIds = collectionValues(globalThis.game?.users).filter((user) => user?.active && user.isGM).map((user) => user.id);
  if (!ChatMessage?.create || !gmIds.length) return null;
  const flag = {
    kind: hit.kind,
    combatId: combat.id,
    stamp: event.stamp,
    round: combat.round ?? null,
    sentence: auraEventSentence(hit.kind, { targets: targets.map((target) => target.name), source: hit.source.name, aura: hit.aura.name, sourceMoved: hit.sourceMoved }),
    source: { combatantId: hit.source.id, tokenId: hit.source.tokenId, name: hit.source.name, img: hit.source.img },
    aura: { slug: hit.aura.slug, name: hit.aura.name, radius: hit.aura.radius, text: hit.aura.text },
    targets: targets.map((target) => ({ combatantId: target.id, tokenId: target.tokenId, name: target.name, img: target.img })),
  };
  return ChatMessage.create({
    content: auraCardHtml(flag, { rollsHtml: await enrich(hit) }),
    whisper: gmIds,
    speaker: { alias: t("Auras.CardSpeaker", "Aura") },
    flags: { [MODULE_ID]: { auraPrompt: flag } },
  });
}

const stores = new Map();
let queue = Promise.resolve();

async function processEvent(event, combat) {
  if (!stores.has(combat.id)) stores.set(combat.id, createAuraPromptStore());
  const store = stores.get(combat.id);
  for (const hit of auraHits(event, fightDeps(combat))) {
    const targets = hit.targets.filter((target) => shouldPromptAura(store, event, hit, target));
    if (!targets.length) continue;
    for (const target of targets) rememberAuraHit(store, event, hit, target);
    await postCard(event, hit, targets, combat);
  }
}

function enqueue(event, combat) {
  queue = queue.then(() => processEvent(event, combat))
    .catch((error) => console.warn(`${MODULE_ID} | aura prompts`, error));
}

function onTokenMove(token, movement, operation) {
  if (!enabled() || !movementEnters(movement, operation)) return;
  const combat = collectionValues(globalThis.game?.combats).find((entry) => entry.started
    && (entry.scene?.id ?? entry.scene) === token.parent?.id
    && collectionValues(entry.combatants).some((combatant) => combatant.tokenId === token.id));
  if (!combat) return;
  const mover = collectionValues(combat.combatants).find((combatant) => combatant.tokenId === token.id);
  const path = movementPath(movement);
  if (path.length < 2) return;
  enqueue({ kind: AURA_EVENT.ENTER, stamp: turnStamp(combat), moverId: mover.id, path }, combat);
}

/** The aura events one combat update stands for: the previous creature's turn ending, the next one's starting. */
export function auraTurnEvents(combat, changed) {
  if (!combat?.started || !changed || !("turn" in changed || "round" in changed)) return [];
  const stamp = turnStamp(combat);
  const previous = combat.combatants?.get?.(combat.previous?.combatantId) ?? null;
  const current = combat.combatant ?? null;
  return [
    previous && previous.id !== current?.id ? { kind: AURA_EVENT.TURN_END, stamp, subjectId: previous.id } : null,
    current ? { kind: AURA_EVENT.TURN_START, stamp, subjectId: current.id } : null,
  ].filter(Boolean);
}

function onCombatUpdate(combat, changed) {
  if (!enabled()) return;
  for (const event of auraTurnEvents(combat, changed)) enqueue(event, combat);
}

let registered = false;
export function registerAuraPromptHooks() {
  const Hooks = globalThis.Hooks;
  if (registered || !Hooks) return;
  registered = true;
  Hooks.on("moveToken", (token, movement, operation) => {
    try {
      onTokenMove(token, movement, operation);
    } catch (error) {
      console.warn(`${MODULE_ID} | aura prompts`, error);
    }
  });
  Hooks.on("updateCombat", (combat, changed) => {
    try {
      onCombatUpdate(combat, changed);
    } catch (error) {
      console.warn(`${MODULE_ID} | aura prompts`, error);
    }
  });
  Hooks.on("deleteCombat", (combat) => stores.delete(combat?.id));
}
