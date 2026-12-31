import { PF2E_SYSTEM_ID, systemFlags, systemId } from "../system.js";
import { MODULE_ID } from "../constants.js";
import { canRestoreSnapshot } from "./revert/transaction.js";

export const NPC_RELOAD_STATE_FLAG = "npcReloadState";
// The attack card that emptied each weapon, so taking that card back loads it again.
const NPC_SHOTS_FLAG = "npcReloadShots";

function valueOf(value) {
  return value && typeof value === "object" && "value" in value ? value.value : value;
}

function numericReload(value) {
  const raw = valueOf(value);
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim().toLowerCase();
  if (!text || text === "-" || text === "\u2014") return null;
  if (text === "none") return 0;
  const number = Number(text);
  if (Number.isFinite(number) && number >= 0) return number;
  const word = text.match(/\b(zero|one|two|three)\b/)?.[1];
  return word ? { zero: 0, one: 1, two: 2, three: 3 }[word] : null;
}

function values(value) {
  if (Array.isArray(value)) return value;
  if (value instanceof Set) return [...value];
  return value === undefined || value === null ? [] : [value];
}

function traitSlug(value) {
  return String(value?.slug ?? value?.name ?? value ?? "").trim().toLowerCase();
}

function actionItem(action) {
  return action?.item ?? action?.strike?.item ?? action?.action?.item ?? null;
}

export function actionReloadCost(action) {
  const item = actionItem(action);
  for (const value of [
    action?.reload,
    action?.reloadValue,
    action?.strike?.reload,
    item?.reload,
    item?.system?.reload?.value,
    item?.system?.reload,
  ]) {
    const parsed = numericReload(value);
    if (parsed !== null) return parsed;
  }

  // Atomic Strike steps intentionally reset their extra planned reload to zero. That must not
  // erase the backing weapon's actual reload trait, because firing still empties an NPC weapon.
  const profileReload = numericReload(action?.activityProfile?.reloadCost);
  if (profileReload !== null && profileReload > 0) return profileReload;
  // A melee+ranged pair (Triggerbrand Salvo) pays its gun's reload through pairedReload.
  const pairedReload = numericReload(action?.activityProfile?.pairedReload);
  if (pairedReload !== null && pairedReload > 0) return pairedReload;

  const traits = [
    ...values(action?.traits),
    ...values(action?.weaponTraits),
    ...values(item?.system?.traits?.value),
    ...values(item?.system?.traits),
  ].map(traitSlug);
  for (const trait of traits) {
    const match = trait.match(/^reload-(\d+)$/);
    if (match) return Number(match[1]);
  }
  // A few ranged NPC attacks leave the reload to the weapon behind them.
  return item?.type === "melee" && item.system?.range ? numericReload(item.linkedWeapon?.system?.reload) ?? 0 : 0;
}

export function npcReloadWeaponKey(action) {
  const item = actionItem(action);
  const linkedWeaponId = systemFlags(item)?.linkedWeapon
    ?? systemFlags(item)?.linkedWeaponId
    ?? systemFlags(action?.strike?.item)?.linkedWeapon;
  const key = linkedWeaponId
    ?? action?.activityProfile?.reloadWeaponKey
    ?? action?.activityProfile?.weaponId
    ?? action?.weapon?.id
    ?? item?.id
    ?? item?._id;
  return key === undefined || key === null || key === "" ? null : String(key);
}

function isNpc(actor) {
  return actor?.type === "npc" || actor?.isOfType?.("npc") === true;
}

function reloadState(actor) {
  const state = actor?.getFlag?.(MODULE_ID, NPC_RELOAD_STATE_FLAG)
    ?? actor?.flags?.[MODULE_ID]?.[NPC_RELOAD_STATE_FLAG];
  return state && typeof state === "object" && !Array.isArray(state) ? state : {};
}

function loadedFromState(actor, weaponKey) {
  return reloadState(actor)?.[weaponKey] !== false;
}

function isReloadAction(action) {
  const source = action?.action ?? action;
  return source?.executable === "reload-weapon"
    || source?.activityProfile?.reload === true
    || String(source?.slug ?? "").startsWith("reload-");
}

function isReloadableAttack(action) {
  const source = action?.action ?? action;
  if (actionReloadCost(source) <= 0) return false;
  const includes = values(source?.activityProfile?.includes).map((entry) => String(entry).toLowerCase());
  return source?.executable === "strike"
    || source?.source === "strike"
    || source?.slug === "strike"
    || source?.activityProfile?.includesStrike === true
    || includes.includes("strike");
}

export function npcWeaponNeedsReload(actor, action) {
  if (!isNpc(actor) || actionReloadCost(action) <= 0) return false;
  const weaponKey = npcReloadWeaponKey(action);
  return Boolean(weaponKey) && !loadedFromState(actor, weaponKey);
}

// Project pending plan steps over the persisted state. Executed draft steps are skipped because
// their result is already represented by the live actor flag.
export function npcWeaponNeedsReloadAfterSteps(actor, action, steps = []) {
  if (!isNpc(actor) || actionReloadCost(action) <= 0) return false;
  const weaponKey = npcReloadWeaponKey(action);
  if (!weaponKey) return false;
  let loaded = loadedFromState(actor, weaponKey);
  for (const step of Array.isArray(steps) ? steps : []) {
    if (step?.execution?.status === "done") continue;
    const source = step?.action ?? step;
    if (npcReloadWeaponKey(source) !== weaponKey) continue;
    if (isReloadAction(source)) loaded = true;
    if (isReloadableAttack(source)) loaded = false;
  }
  return !loaded;
}

async function writeReloadState(actor, state) {
  if (typeof actor?.setFlag === "function") {
    await actor.setFlag(MODULE_ID, NPC_RELOAD_STATE_FLAG, state);
    return;
  }
  if (typeof actor?.update === "function") {
    await actor.update({ [`flags.${MODULE_ID}.${NPC_RELOAD_STATE_FLAG}`]: state });
    return;
  }
  throw new Error("NPC reload-state API is unavailable");
}

export async function setNpcWeaponLoaded(actor, action, loaded) {
  if (!isNpc(actor) || actionReloadCost(action) <= 0) return null;
  const weaponKey = npcReloadWeaponKey(action);
  if (!weaponKey) return null;

  const before = reloadState(actor);
  const hadValueBefore = Object.prototype.hasOwnProperty.call(before, weaponKey);
  const valueBefore = loadedFromState(actor, weaponKey);
  const valueAfter = Boolean(loaded);
  if (valueBefore === valueAfter) return null;

  await writeReloadState(actor, { ...before, [weaponKey]: valueAfter });
  return reloadStateOp(actor, weaponKey, { hadValueBefore, valueBefore, valueAfter });
}

function reloadStateOp(actor, weaponKey, { hadValueBefore, valueBefore, valueAfter }) {
  return {
    kind: "npc-reload-state",
    actorUuid: actor?.uuid ?? null,
    weaponKey,
    hadValueBefore,
    valueBefore,
    expectedAfter: { loaded: valueAfter },
  };
}

/** Runs a shot and empties the weapon. The roll may have been counted from its card already: the undo is the same. */
export async function fireNpcWeapon(actor, action, roll) {
  const wasLoaded = isNpc(actor) && actionReloadCost(action) > 0 && !npcWeaponNeedsReload(actor, action);
  const result = await roll();
  await settleNpcShots();
  const op = await setNpcWeaponLoaded(actor, action, false);
  const weaponKey = npcReloadWeaponKey(action);
  return { result, op: op ?? (wasLoaded && weaponKey ? reloadStateOp(actor, weaponKey, { hadValueBefore: true, valueBefore: true, valueAfter: false }) : null) };
}

// One at a time: a reroll deletes the card and posts a new one straight after.
let shots = Promise.resolve();
export function queueShot(run) {
  shots = shots.then(run).catch((error) => console.warn(`${MODULE_ID} | NPC shot tracking failed`, error));
}

/** Resolves once every shot seen so far is written down. */
export const settleNpcShots = () => shots;

async function recordShot(message, actor) {
  const action = { item: message.item };
  if (await setNpcWeaponLoaded(actor, action, false)) await actor.setFlag(MODULE_ID, NPC_SHOTS_FLAG, { [npcReloadWeaponKey(action)]: message.id });
}

async function takeShotBack(actor, messageId) {
  const fired = Object.entries(actor.getFlag?.(MODULE_ID, NPC_SHOTS_FLAG) ?? {}).filter(([, id]) => id === messageId);
  if (fired.length) await writeReloadState(actor, { ...reloadState(actor), ...Object.fromEntries(fired.map(([key]) => [key, true])) });
}

// PF2e gives NPCs no ammunition and no Reload. Count their shots however they were fired (a plan, the sheet,
// another HUD, a reaction), from the attack roll. Only the client that posted it writes. SF2e guns hold a magazine.
export function registerNpcShotTracking() {
  const Hooks = globalThis.Hooks;
  const mine = (userId) => userId === globalThis.game?.user?.id && systemId() === PF2E_SYSTEM_ID;
  Hooks?.on?.("createChatMessage", (message, _options, userId) => {
    if (!mine(userId) || systemFlags(message)?.context?.type !== "attack-roll") return;
    const actor = message.actor;
    if (!isNpc(actor) || actor.combatant?.parent?.started !== true || actionReloadCost({ item: message.item }) <= 0) return;
    queueShot(() => recordShot(message, actor));
  });
  Hooks?.on?.("deleteChatMessage", (message, options, userId) => {
    // Clearing the chat log takes no shot back.
    if (!mine(userId) || options?.deleteAll || systemFlags(message)?.context?.type !== "attack-roll" || !isNpc(message.actor)) return;
    queueShot(() => takeShotBack(message.actor, message.id));
  });
  // Another fight: it had time to load.
  Hooks?.on?.("createCombatant", (combatant, _options, userId) => {
    const actor = combatant?.actor;
    const empty = mine(userId) && isNpc(actor) ? Object.entries(reloadState(actor)).filter(([, loaded]) => loaded === false) : [];
    if (empty.length) queueShot(() => writeReloadState(actor, { ...reloadState(actor), ...Object.fromEntries(empty.map(([key]) => [key, true])) }));
  });
}

async function actorForRevert(op, actor) {
  if (!op?.actorUuid || actor?.uuid === op.actorUuid || typeof globalThis.fromUuid !== "function") return actor;
  return await globalThis.fromUuid(op.actorUuid) ?? actor;
}

export async function revertNpcReloadState(op, { actor, warnings = [] } = {}) {
  if (!op?.weaponKey) return;
  const targetActor = await actorForRevert(op, actor);
  if (!targetActor) throw new Error("NPC actor is unavailable");
  const before = reloadState(targetActor);
  const current = { loaded: loadedFromState(targetActor, op.weaponKey) };
  if (!canRestoreSnapshot({
    current,
    expectedAfter: op.expectedAfter,
    warnings,
    label: "NPC reload state",
  })) return;

  // Written out even when nothing was stored before: setFlag merges, so a missing key would stay as it is.
  await writeReloadState(targetActor, { ...before, [op.weaponKey]: op.valueBefore !== false });
}
