// Aura prompts: when a creature enters a GM-run creature's aura, or starts or ends its turn in one,
// and the aura calls for a save, a check or damage, the GM gets a chat card saying so.
//
// Everything here is pure: reading an aura, deciding who an event touches, and drawing the card.
// The hooks that feed it live in engine.js.

import { t } from "../i18n.js";

export const AURA_EVENT = Object.freeze({ ENTER: "enter", TURN_START: "turn-start", TURN_END: "turn-end" });
const KNOWN_EVENTS = new Set(Object.values(AURA_EVENT));
const SAVES = { fortitude: "Fortitude", reflex: "Reflex", will: "Will" };
const TEXT_LIMIT = 300;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function capitalize(word) {
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

// --- Inline tags --------------------------------------------------------------------------------

/**
 * Every `@Tag[...]` in the text, with nested brackets kept whole (`@Damage[(2d6+4)[fire]]`) and the
 * `{label}` after it, if any.
 */
function inlineTags(text) {
  const tags = [];
  const source = String(text ?? "");
  const opener = /@(\w+)\[/g;
  let match;
  while ((match = opener.exec(source))) {
    let depth = 1;
    let index = opener.lastIndex;
    for (; index < source.length && depth > 0; index += 1) {
      if (source[index] === "[") depth += 1;
      else if (source[index] === "]") depth -= 1;
    }
    if (depth !== 0) break;
    const body = source.slice(opener.lastIndex, index - 1);
    let end = index;
    let label = null;
    if (source[index] === "{") {
      const close = source.indexOf("}", index);
      if (close > index) {
        label = source.slice(index + 1, close);
        end = close + 1;
      }
    }
    tags.push({ start: match.index, end, tag: match[1], body, label, raw: source.slice(match.index, end) });
    opener.lastIndex = end;
  }
  return tags;
}

function checkParams(body) {
  const parts = body.split("|").map((part) => part.trim());
  const params = {};
  parts.forEach((part, index) => {
    const colon = part.indexOf(":");
    if (colon > 0) params[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).trim();
    else if (index === 0) params.type = part;
    else params[part.toLowerCase()] = true;
  });
  return params;
}

// Splits on commas that are not inside brackets or parentheses.
function topLevelParts(body) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of body) {
    if (char === "[" || char === "(") depth += 1;
    if (char === "]" || char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

// How an inline tag reads as plain text.
function tagText({ tag, body, label }) {
  if (label) return label;
  const name = tag.toLowerCase();
  if (name === "check") {
    const params = checkParams(body);
    const type = String(params.type ?? "").toLowerCase();
    const kind = SAVES[type] ?? capitalize(type);
    const basic = params.basic ? "basic " : "";
    return params.dc && /^\d+$/.test(params.dc) ? `DC ${params.dc} ${basic}${kind}` : `${basic}${kind}`.trim();
  }
  if (name === "damage") {
    return topLevelParts(body.split("|")[0]).map((part) => {
      const typed = /^(.*)\[([^\]]*)\]$/.exec(part);
      return typed ? `${typed[1].trim()} ${typed[2].split(",").map((type) => type.trim()).filter(Boolean).join(" ")}` : part;
    }).join(", ");
  }
  return "";
}

function decodeEntities(text) {
  return text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_all, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[name]);
}

function plainText(html) {
  const source = String(html ?? "");
  let text = "";
  let last = 0;
  for (const tag of inlineTags(source)) {
    text += source.slice(last, tag.start) + tagText(tag);
    last = tag.end;
  }
  text += source.slice(last);
  return decodeEntities(text.replace(/<[^>]*>/g, " ").replace(/\[\[[^\]]*\]\](?:\{([^}]*)\})?/g, "$1"))
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

/** An aura's description as one short line of plain text, inline rolls written out. */
export function auraText(html) {
  const text = plainText(html);
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 1).trimEnd()}…` : text;
}

/** The inline checks and damage rolls in a description, as written (`@Check[...]`, `@Damage[...]`). */
export function auraRollTags(html) {
  return inlineTags(html).filter((tag) => /^(check|damage)$/i.test(tag.tag)).map((tag) => tag.raw);
}

// --- Reading an aura ----------------------------------------------------------------------------

const TRIGGERS = [
  [AURA_EVENT.ENTER, /\b(?:enters?|entering|moves? into)\b/],
  [AURA_EVENT.TURN_START, /\b(?:starts?|starting|begins?|beginning) (?:its|their|his|her|your) turn\b|\bstart of (?:its|their|his|her|your|each) turn\b/],
  [AURA_EVENT.TURN_END, /\b(?:ends?|ending) (?:its|their|his|her|your) turn\b|\bend of (?:its|their|his|her|your|each) turn\b/],
];

function descriptionOf(item) {
  return String(item?.system?.description?.value ?? "");
}

/**
 * What an aura asks of the creatures in it, or null when it asks nothing Combater can name: no
 * trigger (enter, start or end of turn) or no roll (save, check or damage).
 *
 * `aura` is an entry of PF2e's `actor.auras` (slug, radius, effects); `item` is the ability that
 * grants it, whose description says what it does when the aura carries no effects of its own.
 */
export function readAura(aura, item = null) {
  if (!aura?.slug) return null;
  const effects = Array.isArray(aura.effects) ? aura.effects : [];
  const html = descriptionOf(item);
  const plain = plainText(html).toLowerCase();
  const events = new Set();
  const rolls = [];
  for (const effect of effects) {
    for (const event of effect?.events ?? []) if (KNOWN_EVENTS.has(event)) events.add(event);
    const type = String(effect?.save?.type ?? "").toLowerCase();
    const dc = Number(effect?.save?.dc);
    if (type && Number.isFinite(dc)) rolls.push(`@Check[${type}|dc:${dc}]`);
  }
  for (const [event, pattern] of TRIGGERS) if (pattern.test(plain)) events.add(event);
  const written = auraRollTags(html);
  rolls.push(...written);
  if (!written.length) {
    const plainDc = /\bDC (\d+) (Fortitude|Reflex|Will)\b/i.exec(plainText(html));
    if (plainDc) rolls.push(`@Check[${plainDc[2].toLowerCase()}|dc:${plainDc[1]}]`);
  }
  const uniqueRolls = [...new Set(rolls)];
  if (!events.size || !uniqueRolls.length) return null;
  const affects = new Set(effects.map((effect) => effect?.affects ?? "all"));
  return {
    slug: aura.slug,
    name: item?.name ?? aura.slug.split("-").map(capitalize).join(" "),
    radius: Number(aura.radius) || 0,
    events,
    rolls: uniqueRolls,
    affects: affects.size === 1 ? [...affects][0] : "all",
    text: auraText(html),
  };
}

// --- Who an event touches -----------------------------------------------------------------------

function affected(aura, source, creature) {
  if (!creature || creature.id === source.id) return false;
  if (aura.affects === "allies") return creature.disposition === source.disposition;
  if (aura.affects === "enemies") return creature.disposition !== source.disposition;
  return true;
}

/**
 * The aura hits one event makes: `[{ source, aura, kind, targets, sourceMoved }]`.
 *
 * event: { kind, subjectId } for a turn starting or ending (the creature whose turn it is), or
 *        { kind: "enter", moverId, path } for a move.
 * deps:  sources   -> GM-run creatures with their read auras ({ id, token, disposition, auras })
 *        creatures -> every creature in the fight ({ id, token, disposition })
 *        within(source, creature, feet)          -> whether the creature is in range now
 *        entered(moverToken, path, otherToken, feet) -> whether the move brought them in range
 */
export function auraHits(event, { sources = [], creatures = [], within = () => false, entered = () => false } = {}) {
  const hits = [];
  for (const source of sources) {
    for (const aura of source.auras ?? []) {
      if (!aura?.events?.has?.(event.kind)) continue;
      let targets = [];
      let sourceMoved = false;
      if (event.kind === AURA_EVENT.ENTER) {
        const mover = creatures.find((creature) => creature.id === event.moverId);
        if (!mover) continue;
        if (mover.id === source.id) {
          sourceMoved = true;
          targets = creatures.filter((creature) => affected(aura, source, creature) && entered(source.token, event.path, creature.token, aura.radius));
        } else if (affected(aura, source, mover) && entered(mover.token, event.path, source.token, aura.radius)) {
          targets = [mover];
        }
      } else {
        const subject = creatures.find((creature) => creature.id === event.subjectId);
        if (affected(aura, source, subject) && within(source, subject, aura.radius)) targets = [subject];
      }
      if (targets.length) hits.push({ source, aura, kind: event.kind, targets, sourceMoved });
    }
  }
  return hits;
}

// --- Asked once a turn --------------------------------------------------------------------------

export function createAuraPromptStore() {
  return { prompted: new Set() };
}

function hitKey(event, hit, target) {
  return `${event.stamp}|${event.kind}|${hit.source.id}|${hit.aura.slug}|${target.id}`;
}

/** A creature is told about one aura once per trigger per turn, however often it steps in and out. */
export function shouldPromptAura(store, event, hit, target) {
  return !store.prompted.has(hitKey(event, hit, target));
}

export function rememberAuraHit(store, event, hit, target) {
  store.prompted.add(hitKey(event, hit, target));
}

// --- The card -----------------------------------------------------------------------------------

function nameList(names) {
  if (names.length <= 1) return names[0] ?? "";
  return t("Auras.NameList", "{names} and {last}", { names: names.slice(0, -1).join(", "), last: names.at(-1) });
}

/** What happened, in one sentence. */
export function auraEventSentence(kind, { targets = [], source = "", aura = "", sourceMoved = false } = {}) {
  const data = { targets: nameList(targets), source, aura };
  if (kind === AURA_EVENT.TURN_START) return t("Auras.SentenceTurnStart", "{targets} starts its turn in {source}'s {aura}.", data);
  if (kind === AURA_EVENT.TURN_END) return t("Auras.SentenceTurnEnd", "{targets} ends its turn in {source}'s {aura}.", data);
  if (sourceMoved) return t("Auras.SentenceReaches", "{source}'s {aura} reaches {targets}.", data);
  return t("Auras.SentenceEnter", "{targets} enters {source}'s {aura}.", data);
}

function portraitHtml(img, className) {
  return img
    ? `<img class="${className}" src="${escapeHtml(img)}" alt="">`
    : `<span class="${className} is-empty"><i class="fa-solid fa-user" inert></i></span>`;
}

/**
 * The card's HTML. `flag` holds the sentence, the aura's owner, the aura and the creatures it
 * touches; `rollsHtml` is the aura's checks and damage already enriched by Foundry (clickable for
 * the GM, with PF2e's own buttons to post a roll request to the players).
 */
export function auraCardHtml(flag, { rollsHtml = "" } = {}) {
  const round = Number.isFinite(Number(flag?.round)) && flag?.round !== null && flag?.round !== undefined
    ? `<span class="combater-reaction-round">${escapeHtml(t("Reactions.Round", "Round {round}", { round: flag.round }))}</span>`
    : "";
  const aura = flag?.aura ?? {};
  const radius = Number(aura.radius) > 0
    ? `<span class="combater-aura-radius">${escapeHtml(t("Auras.Radius", "{radius} ft", { radius: aura.radius }))}</span>`
    : "";
  const text = aura.text ? `<span class="combater-reaction-note">${escapeHtml(aura.text)}</span>` : "";
  const rolls = rollsHtml ? `<div class="combater-aura-rolls">${rollsHtml}</div>` : "";
  const targets = (flag?.targets ?? []).map((target) => target.img
    ? `<span class="combater-aura-target"><img src="${escapeHtml(target.img)}" alt="">${escapeHtml(target.name)}</span>`
    : `<span class="combater-aura-target is-empty"><i class="fa-solid fa-user" inert></i>${escapeHtml(target.name)}</span>`).join("");
  const targetList = targets
    ? `<div class="combater-aura-targets" aria-label="${escapeHtml(t("Auras.Affected", "Affected"))}">${targets}</div>`
    : "";
  return `<div class="pf2e-combater-reaction-card pf2e-combater-aura-card" data-aura-kind="${escapeHtml(flag?.kind)}">`
    + `<p class="combater-reaction-sentence"><i class="fa-solid fa-circle-dot" inert></i><span>${escapeHtml(flag?.sentence)}</span>${round}</p>`
    + `<div class="combater-reaction-row" data-state="pending">${portraitHtml(flag?.source?.img, "combater-reaction-portrait")}`
    + `<div class="combater-reaction-body"><span class="combater-reaction-who">${escapeHtml(flag?.source?.name)}</span>`
    + `<div class="combater-reaction-text"><span class="combater-reaction-title"><strong>${escapeHtml(aura.name)}</strong>${radius}</span>${text}</div>`
    + `${rolls}${targetList}</div></div></div>`;
}
