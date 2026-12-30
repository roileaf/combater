// A creature's reactions, read once per actor and kept until its items change.

import { collectionValues } from "../foundry-data.js";
import { readActionCost } from "../readers/item-action-reader.js";
import { readTrigger, slugify } from "../readers/action/reader.js";
import { isDnd5e } from "../system.js";
import { dnd5eActorReactions } from "../systems/dnd5e/reaction-prompts.js";
import { DEFAULT_AMP, ampToggleItem, isPsiCantrip } from "../readers/psi-cantrips.js";
import { reactionSpellCast, readSpellActionCost } from "../readers/spell-reader.js";
import { t } from "../i18n.js";

const cache = new Map();
const REACTION_ITEM_TYPES = new Set(["action", "feat"]);

function actorKey(actor) {
  return actor?.uuid ?? actor?.id ?? null;
}

function isReaction(item) {
  if (!REACTION_ITEM_TYPES.has(item?.type)) return false;
  const cost = readActionCost(item);
  return cost?.type === "reaction" || cost?.actionCost === "reaction";
}

// Psi cantrips whose amp lets them be cast as a reaction (amped guidance), keyed by spell slug to
// the reaction rule's slug.
const PSI_REACTION_AMPS = new Map([["guidance", "amped-guidance"]]);

function psiReactionAmps(actor) {
  if (!ampToggleItem(actor)) return [];
  return collectionValues(actor?.itemTypes?.spell ?? []).filter(isPsiCantrip).flatMap((item) => {
    const slug = PSI_REACTION_AMPS.get(slugify(item.slug ?? item.system?.slug ?? item.name ?? ""));
    if (!slug) return [];
    return [{
      id: item.id,
      slug,
      name: t("Psi.AmpedName", "{name} (Amped)", { name: item.name ?? "" }),
      item,
      trigger: "",
      traits: Array.isArray(item.system?.traits?.value) ? item.system.traits.value.map(String) : [],
      psiAmp: DEFAULT_AMP,
    }];
  });
}

// The spell's range in feet, or null when it names none.
function spellRangeFeet(item) {
  const text = String(item.system?.range?.value ?? "").toLowerCase();
  if (/\btouch\b/.test(text)) return 5;
  const feet = Number(/(\d+)\s*(?:feet|foot|ft)/.exec(text)?.[1]);
  return Number.isFinite(feet) && feet > 0 ? feet : null;
}

// Something was done to them, rather than by them: "is hit", "would die", "takes damage".
const HAPPENS_TO = /\b(?:is|are) (?:\w+ )?(?:hit|attacked|targeted|reduced|falling|damaged)\b|\bwould (?:die|take|be)\b|\btakes? damage\b|\bbecomes?\b/;

// Whom the spell is cast on: "source" (whoever set it off), "target" (whom that happened to) or null.
function spellAim(item, trigger) {
  const target = String(item.system?.target?.value ?? "").trim().toLowerCase();
  const cause = trigger.toLowerCase().replace(/[.\s]+$/, "");
  if (!target || /\bspell\b|\bother than\b|\bfamiliar\b/.test(target)) return null;
  if (/\btargeted by\b|\bthat (?:took|would take)\b|\bthe target of\b/.test(target)) return "target";
  const toThem = !cause.startsWith("you") && !/\byou$/.test(cause) && HAPPENS_TO.test(cause);
  if (/\btriggering (?:creature|foe|enemy|ally)\b/.test(target)) return toThem ? "target" : "source";
  if (/^an enemy that\b/.test(target)) return "source";
  return toThem && /^(?:1|one|a) (?:willing |living |falling )?(?:creature|ally)$/.test(target) ? "target" : null;
}

// PF2e spells with a reaction casting time (Blood Vendetta). "Within range" is the spell's own range.
function spellReactions(actor) {
  return collectionValues(actor?.itemTypes?.spell ?? [])
    .filter((item) => readSpellActionCost(item).actionCost === "reaction")
    .map((item) => {
      const trigger = readTrigger(item);
      const rangeFeet = spellRangeFeet(item);
      return {
        id: item.id,
        slug: slugify(item.slug ?? item.system?.slug ?? item.name ?? ""),
        name: item.name ?? "",
        item,
        trigger,
        readAs: rangeFeet ? trigger.replace(/\b(?:with)?in range\b/gi, `within ${rangeFeet} feet`) : trigger,
        traits: Array.isArray(item.system?.traits?.value) ? item.system.traits.value.map(String) : [],
        spell: { rangeFeet, aim: spellAim(item, trigger) },
      };
    });
}

/** The reactions of `list` the creature can use now: a spell only while it can still be cast. */
export function castableReactions(actor, list) {
  return list.filter((reaction) => !reaction.spell || reactionSpellCast(actor, reaction.item));
}

function readReactions(actor) {
  if (isDnd5e()) return dnd5eActorReactions(actor);
  return [...collectionValues(actor?.items).filter(isReaction).map((item) => ({
    id: item.id,
    // PF2e leaves most compendium slugs empty and derives them from the name.
    slug: slugify(item.slug ?? item.system?.slug ?? item.name ?? ""),
    name: item.name ?? "",
    item,
    trigger: readTrigger(item),
    traits: Array.isArray(item.system?.traits?.value) ? item.system.traits.value.map(String) : [],
  })), ...spellReactions(actor), ...psiReactionAmps(actor)];
}

export function actorReactions(actor) {
  const key = actorKey(actor);
  if (!key) return readReactions(actor);
  if (!cache.has(key)) cache.set(key, readReactions(actor));
  return cache.get(key);
}

// Forget one actor's reactions (its items changed), or everyone's.
export function clearReactionCache(actor = null) {
  const key = actorKey(actor);
  if (key) cache.delete(key);
  else cache.clear();
}
