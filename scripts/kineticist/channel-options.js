// Channel Elements: "as a part of this action, you can use a 1-action Elemental Blast or a 1-action
// stance impulse." What a kineticist whose aura just went up can take with it. No Foundry UI here.

import { collectionValues } from "../foundry-data.js";
import { systemFlags } from "../system.js";

export const KINETIC_AURA = "effect-kinetic-aura";

const slugOf = (item) => item?.slug ?? item?.system?.slug ?? "";
const traitsOf = (item) => collectionValues(item?.system?.traits?.value);

/** The effect Channel Elements puts on the kineticist. */
export function isKineticAura(item) {
  return item?.type === "effect" && slugOf(item) === KINETIC_AURA;
}

// Whether the stance's own effect is already on the actor.
function stanceActive(actor, item) {
  const uuid = item.system?.selfEffect?.uuid;
  if (!uuid) return false;
  return collectionValues(actor?.itemTypes?.effect).some((effect) => (effect.sourceId ?? effect._stats?.compendiumSource) === uuid);
}

/** The 1-action stance impulses the actor has and isn't in. */
export function channelStances(actor) {
  return [...collectionValues(actor?.itemTypes?.feat), ...collectionValues(actor?.itemTypes?.action)].filter((item) => {
    const traits = traitsOf(item);
    return traits.includes("stance") && traits.includes("impulse")
      && item.system?.actionType?.value === "action" && Number(item.system?.actions?.value) === 1
      && !stanceActive(actor, item);
  });
}

/** Whether the plan already spends this Channel's extra: a folded step that is still to come. */
export function planHasFollowUp(draft) {
  return (draft?.steps ?? []).some((step) => step?.foldedInto && !step.stale && step.execution?.status !== "done");
}

/** Whether to ask on this client: whoever put the aura up is asked, for a creature in a started encounter. */
export function shouldAskChannel({ enabled, item, userId, currentUserId, combatant, draft } = {}) {
  return enabled === true && isKineticAura(item) && Boolean(userId) && userId === currentUserId
    && Boolean(combatant) && !planHasFollowUp(draft);
}

/** The blasts of PF2e's ElementalBlast, one per element, as the window shows them. */
export function channelBlasts(blast) {
  return collectionValues(blast?.configs).map((config) => ({
    element: config.element,
    label: config.label ?? config.element,
    img: config.img ?? "",
    range: config.range?.label ?? "",
    damageTypes: collectionValues(config.damageTypes).map(({ value, label, selected }) => ({ value, label: label ?? value, selected: selected === true })),
    bonuses: Object.fromEntries(["melee", "ranged"].map((mode) => [mode,
      ["map0", "map1", "map2"].map((key) => String(config.maps?.[mode]?.[key] ?? "").match(/^[+\-\u2212]?\d+/)?.[0] ?? "")])),
  }));
}

/** The bonus-step labels under each attack: "MAP -5" from the numbers PF2e gives. */
export function mapSteps(bonuses) {
  const number = (value) => Number(String(value).replace("\u2212", "-"));
  return bonuses.map((bonus) => (bonus === "" || bonuses[0] === "" ? 0 : number(bonus) - number(bonuses[0])));
}

/** The user's flags hold the damage type last picked on the sheet, so `selected` wins over the first. */
export function defaultDamageType(blast) {
  return (blast?.damageTypes.find((type) => type.selected) ?? blast?.damageTypes[0])?.value ?? "";
}

/** Elemental Blast needs the kineticist's blast action; its flag is PF2e's own. */
export function canBlast(actor) {
  return Boolean(systemFlags(actor)?.kineticist)
    && collectionValues(actor?.itemTypes?.action).some((item) => slugOf(item) === "elemental-blast");
}
