// What an NPC has in hand. PF2e calls every NPC attack ready, but links it to the weapon behind it, and that weapon
// knows whether it is held. Claws, jaws and gauntlets need no hand. PF2e Docker reads the same data the same way.
import { collectionValues, systemValue } from "../foundry-data.js";
import { NPC_HANDS_SETTING, settingOrDefault } from "../settings.js";
import { PF2E_SYSTEM_ID, systemFlags, systemId } from "../system.js";
import { MODULE_ID } from "../constants.js";
import { itemCarryState, itemHandsRequired } from "./equipment-items.js";
import { queueShot } from "./npc-reload-state.js";

const isNpc = (actor) => actor?.type === "npc" || actor?.isOfType?.("npc") === true;
const isHeld = (weapon) => itemCarryState(weapon).carryType === "held";

/** Whether this creature is limited to the weapons it holds. */
export const npcHandsApply = (actor) => isNpc(actor) && systemId() === PF2E_SYSTEM_ID && settingOrDefault(NPC_HANDS_SETTING, true) !== false;

/** The weapon an NPC's attack is made with, when it takes a hand; null for anything else. */
export function npcAttackWeapon(actor, attack) {
  const id = systemFlags(attack)?.linkedWeapon;
  const weapon = id ? collectionValues(actor?.items).find((item) => item?.id === id && item.type === "weapon") : null;
  return systemValue(weapon?.system?.usage?.type) === "held" ? weapon : null;
}

const attackWeapons = (actor) => [...new Set(collectionValues(actor?.itemTypes?.melee).map((attack) => npcAttackWeapon(actor, attack)).filter(Boolean))];

/**
 * Whether it is known what the creature holds. Most monsters list every weapon as worn: until one is held or
 * dropped, any attack can come first, and that puts its weapon in hand.
 */
export const npcHandsAreSet = (actor) => attackWeapons(actor).some((weapon) => ["held", "dropped"].includes(itemCarryState(weapon).carryType));

/** Whether an NPC's attack can be made with what it holds. True for anyone else: the system knows for characters. */
export function npcAttackInHand(actor, attack) {
  if (!npcHandsApply(actor)) return true;
  const weapon = npcAttackWeapon(actor, attack);
  return !weapon || isHeld(weapon) || !npcHandsAreSet(actor);
}

/** Before anything is in hand, a turn starts with one weapon: a Strike with another one takes a Draw. */
export function npcNeedsOtherWeapon(actor, candidate, steps) {
  if (!npcHandsApply(actor)) return false;
  // A combo (Strike -> Stride Away -> Strike) can take two weapons itself.
  const weapons = (step) => [step?.item, step?.activityProfile?.meleeStrike?.item].map((item) => npcAttackWeapon(actor, item)).filter(Boolean);
  const own = weapons(candidate);
  if (!own.length || npcHandsAreSet(actor)) return false;
  return new Set([...own, ...steps.flatMap(weapons)]).size > 1;
}

/** Runs an attack; when it put the weapon in hand, gives the undo for that too. */
export async function withNpcHands(actor, attack, run, settle) {
  const weapon = npcHandsApply(actor) ? npcAttackWeapon(actor, attack) : null;
  const prior = weapon && !isHeld(weapon) ? itemCarryState(weapon) : null;
  const result = await run();
  await settle();
  const after = prior && itemCarryState(weapon);
  const op = after?.carryType === "held" ? { kind: "carry-type", itemUuid: weapon.uuid ?? null, ...prior, expectedAfter: after } : null;
  return { result, op };
}

/** The first Strike of a fight says which weapon the creature had out. Only the client that rolled it writes. */
export function registerNpcHands() {
  globalThis.Hooks?.on?.("createChatMessage", (message, _options, userId) => {
    if (userId !== globalThis.game?.user?.id || systemFlags(message)?.context?.type !== "attack-roll") return;
    const { actor } = message;
    if (!npcHandsApply(actor) || actor.combatant?.parent?.started !== true) return;
    const weapon = npcAttackWeapon(actor, message.item);
    if (!weapon || npcHandsAreSet(actor)) return;
    queueShot(() => actor.changeCarryType(weapon, { carryType: "held", handsHeld: itemHandsRequired(weapon) }));
  });
  globalThis.Hooks?.on?.("updateSetting", (entry) => {
    if (entry?.key === `${MODULE_ID}.${NPC_HANDS_SETTING}`) globalThis.Hooks.callAll(`${MODULE_ID}.turnStateChanged`);
  });
}
