// The extra reactions some feats and monster abilities give ("At the start of each of your turns, you
// gain an additional reaction that you can use only to Shield Block"): read from the ability's own text,
// counted on the combatant, and spent before the ordinary reaction.

import { MODULE_ID } from "../constants.js";
import { collectionValues } from "../foundry-data.js";
import { guarderReactionPool } from "../integrations/guarder.js";
import { awaitingFirstTurn } from "../rules/reaction-block.js";
import { isDnd5e } from "../system.js";

export const EXTRA_REACTIONS_FLAG = "extraReactions";

const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const GRANT = /\b(?:gains?|gets?|receives?|has|gives (?:him|her|them|it|you)) (?:(an?|one|two|three|four|five|six|seven|eight|nine|ten|\d+) )?(?:additional|extra) reactions?\b/;
// Boundless Reprisals: "At the start of each enemy's turn, you gain a reaction you can use only during that turn".
const TURN_GRANT = /\bgains? (a) reaction\b/;
// "Gains 3 reactions each round": the ordinary one and two more.
const TOTAL = /\bgains (two|three|four|five|six|\d+) reactions (?:each|per|every) round\b/;
const EACH_ENEMY = /\beach enemy's turn\b/;
const EACH_CREATURE = /\beach creature's turn\b/;
const RECURS = /\b(?:each|every|per) (?:round|turn|of)\b|\b(?:start|beginning) of\b|\bon (?:its|their|his|her) turn\b|\bhas an? (?:additional|extra)\b/;
// Only at times, or only against someone: not a reaction the creature simply has.
const CONDITIONAL = /n't gain|\bnot gain|\b(?:while|until|for the next|immediately|once per|as long as|next turn|whenever|against (?:their|its|his|her|that|the))\b|\bduring (?:his|her|its|their|your) (?!turn)/;
const CONDITION_BEFORE = /\bif\b|\bwhen (?!.{0,30}\bregains? (?:your|his|her|its|their) actions)/;

// "You gain two extra reactions" only once its ideaform has replaced the dead character.
const NOT_ALWAYS = new Set(["you cant kill an idea"]);

const CHAMPION_REACTIONS = /^(?:exalted )?(?:retributive strike|glimpse of redemption|liberating step|flash of grandeur|iron command|selfish shield|destructive vengeance)$/;
const IMPLEMENT_REACTIONS = new Set(["amulets abeyance", "implements interruption", "ring bell"]);
// Class features that carry no class trait of their own.
const CLASS_FEATURES = { fighter: ["reactive strike", "shield block"], guardian: ["shield block"] };

function plain(value) {
  return String(value ?? "")
    .replace(/<\/(?:p|li|h\d|div)>|<(?:br|hr)\s*\/?>/gi, "\n")
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@\w+\[[^\]]*\]/g, " ")
    .replace(/<[^>]+>|&nbsp;/g, " ")
    .replace(/[’`]/g, "'")
    .toLowerCase();
}

// One spelling for a reaction's name, and Attack of Opportunity under its current name.
function nameWords(value) {
  return String(value ?? "").toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\battacks? of opportunity\b|\breactive strikes\b/g, "reactive strike")
    .trim();
}

// What the text after "an additional reaction" lets it be used for; null when it doesn't say.
function restriction(tail) {
  const only = /\bonly\b/.exec(tail);
  if (!only) return /\bused? (?:it )?(?:to|for) (.+)$/.exec(tail)?.[1] ?? null;
  const rest = tail.slice(only.index + 4);
  // "that she can use only during that turn" limits when, not for what.
  if (/^ (?:during|on) that (?:\w+'s )?turn\W*$/.test(rest)) return null;
  if (/\bfor $/.test(tail.slice(0, only.index))) return rest;
  return /\b(?:to|for) (.+)$/.exec(rest)?.[1] ?? rest;
}

function grantCount(word, sentence) {
  const heads = /\bfor each (?:of (?:its|their|his|her) (\w+)|\w+)/.exec(sentence);
  // One per head: only the table knows how many are left.
  if (heads) return NUMBERS[heads[1]] ?? Infinity;
  return NUMBERS[word] ?? (Number(word) || 1);
}

/**
 * The extra reactions an ability's description always gives: [{ count, each, any, scope }]. `each` is
 * "round" (back at the creature's own turn), "enemy" or "creature" (one on each of those turns).
 */
export function parseExtraReactions(description) {
  if (!/reaction/i.test(String(description ?? ""))) return [];
  const grants = [];
  for (const raw of plain(description).split(/(?<=[.!?])\s+|\n/)) {
    const sentence = raw.replace(/\s+/g, " ").replace(/\s+([.,])/g, "$1").trim();
    const each = EACH_ENEMY.test(sentence) ? "enemy" : EACH_CREATURE.test(sentence) ? "creature" : "round";
    const total = TOTAL.exec(sentence);
    if (total && !CONDITIONAL.test(sentence)) {
      grants.push({ count: (NUMBERS[total[1]] ?? Number(total[1])) - 1, each, any: true, scope: "" });
      continue;
    }
    const grant = GRANT.exec(sentence) ?? (each === "round" ? null : TURN_GRANT.exec(sentence));
    if (!grant || (each === "round" && !RECURS.test(sentence))) continue;
    if (CONDITIONAL.test(sentence) || CONDITION_BEFORE.test(sentence.slice(0, grant.index))) continue;
    const scope = restriction(sentence.slice(grant.index + grant[0].length));
    grants.push({ count: grantCount(grant[1], sentence), each, any: scope === null, scope: nameWords((scope ?? "").replace(/[()]/g, " ")) });
  }
  return grants;
}

// "a gunslinger reaction", "any reaction from a fighter feat or class feature": which class.
function grantClass(grant) {
  return /\b(\w+) (?:reactions?|feats?)\b/.exec(grant.scope.replace(/\b(?:any|a) reactions?\b/g, " "))?.[1] ?? null;
}

/** Whether an extra reaction may be used for `reaction` ({ name, traits }). */
export function extraReactionAllows(grant, reaction) {
  if (grant.any) return true;
  const name = nameWords(reaction?.name);
  if (!name) return false;
  if (` ${grant.scope} `.includes(` ${name} `)) return true;
  if (/\bchampions reaction\b/.test(grant.scope) && CHAMPION_REACTIONS.test(name)) return true;
  // Its Special entry: an extra reaction for either of these pays for it too.
  if (name === "shield of reckoning" && /\bshield block\b|\bchampions reaction\b/.test(grant.scope)) return true;
  if (/\bimplements\b/.test(grant.scope) && IMPLEMENT_REACTIONS.has(name)) return true;
  if (/\bany dueling action\b/.test(grant.scope) && /\bdueling\b/.test(name)) return true;
  const owner = grantClass(grant);
  return Boolean(owner) && (Boolean(reaction.traits?.includes?.(owner)) || Boolean(CLASS_FEATURES[owner]?.includes(name)));
}

const parsed = new WeakMap();

function grantsOf(item) {
  const text = item?.system?.description?.value ?? "";
  const known = parsed.get(item);
  if (known?.text === text) return known.grants;
  const grants = parseExtraReactions(text);
  parsed.set(item, { text, grants });
  return grants;
}

function inStance(actor, item) {
  const name = String(item.name ?? "").toLowerCase();
  return collectionValues(actor?.itemTypes?.effect).some((effect) => !effect.isExpired && !effect.system?.expired
    && String(effect.name ?? "").toLowerCase().includes(name));
}

function alwaysOn(actor, item) {
  if (item?.type !== "feat" && item?.type !== "action") return false;
  if (NOT_ALWAYS.has(nameWords(item.name))) return false;
  const type = item.system?.actionType?.value ?? "passive";
  // A monster's "Reactive Strike (Special)" can be the reaction and the extra one in a single entry.
  if (type === "passive" || (type === "reaction" && item.type === "action")) return true;
  return Boolean(item.system?.traits?.value?.includes?.("stance")) && inStance(actor, item);
}

function isReactionItem(item) {
  return item?.system?.actionType?.value === "reaction" || /reaction/i.test(String(item?.system?.time?.value ?? ""));
}

function actorGrants(actor) {
  const items = collectionValues(actor?.items);
  const own = actor?.class?.slug ?? null;
  const grants = items.filter((item) => alwaysOn(actor, item)).flatMap((item) => {
    const all = grantsOf(item);
    return all
      .map((grant, index) => ({ ...grant, id: index ? `${item.id}-${index}` : item.id, name: item.name ?? "" }))
      // One paragraph per class (Boundless Reprisals): a character has their own class's.
      .filter((grant) => all.length === 1 || !own || !grantClass(grant) || grantClass(grant) === own);
  });
  if (!grants.length) return grants;
  // An extra reaction for something the creature doesn't have is no use to it.
  const reactions = items.filter(isReactionItem).map((item) => ({ name: item.name, traits: item.system?.traits?.value ?? [] }));
  return grants.filter((grant) => grant.any || reactions.some((reaction) => extraReactionAllows(grant, reaction)));
}

const combatOf = (combatant) => combatant?.parent ?? combatant?.combat ?? globalThis.game?.combat ?? null;
const turnStamp = (combat) => `${combat?.id}:${combat?.round}:${combat?.turn}`;

function allianceOf(combatant) {
  const alliance = combatant?.actor?.alliance;
  if (alliance) return alliance;
  const disposition = Number(combatant?.token?.disposition);
  if (disposition > 0) return "party";
  return disposition < 0 ? "opposition" : null;
}

function existsNow(grant, combatant, combat) {
  const current = combat?.combatant ?? null;
  if (grant.each === "creature") return Boolean(current);
  if (grant.each === "enemy") return Boolean(current) && current.id !== combatant.id && allianceOf(current) !== allianceOf(combatant);
  // Gained at the start of its turns: none before the first.
  return !awaitingFirstTurn(combatant, combat, { reactionsBeforeFirstTurn: false });
}

/** The extra reactions a combatant has right now: [{ id, name, each, count, used, left, any, scope }]. */
export function extraReactionStatus(combatant, combat = combatOf(combatant)) {
  const actor = combatant?.actor;
  // D&D 5e has none; a guardian's are PF2e Guarder's to count.
  if (!actor || !combat?.started || isDnd5e() || guarderReactionPool(actor)) return [];
  const uses = combatant.flags?.[MODULE_ID]?.[EXTRA_REACTIONS_FLAG] ?? {};
  return actorGrants(actor).filter((grant) => existsNow(grant, combatant, combat)).map((grant) => {
    const use = uses[grant.id];
    const used = use && (grant.each === "round" || use.stamp === turnStamp(combat)) ? Number(use.used) || 0 : 0;
    return { ...grant, used, left: Math.max(0, grant.count - used) };
  });
}

/** The extra reaction that would pay for `reaction` now, or null. The one that runs out soonest goes first. */
export function extraReactionFor(combatant, reaction, combat = combatOf(combatant)) {
  const rank = (entry) => (entry.any ? 2 : Number(entry.each === "round"));
  return extraReactionStatus(combatant, combat)
    .filter((entry) => entry.left > 0 && extraReactionAllows(entry, reaction))
    .toSorted((left, right) => rank(left) - rank(right))[0] ?? null;
}

/** The combatant update that spends (1) or gives back (-1) one use of an extra reaction. */
export function extraReactionChanges(entry, amount, combat) {
  const used = Math.max(0, entry.used + amount);
  return { [`flags.${MODULE_ID}.${EXTRA_REACTIONS_FLAG}.${entry.id}`]: { used, stamp: turnStamp(combat) } };
}
