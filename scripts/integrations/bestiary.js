import { MODULE_ID } from '../constants.js';
import {
  intelAbilityFactId,
  intelActor,
  intelDefenseFactId,
  intelFactId,
  intelTraitFactId,
  matchIntelFacts,
  mergeIntelLedgers,
  normalizeIntelLedger,
  NONE_FACT_ID,
  readIntelLedger,
  subtractIntelLedger,
  writeIntelFlags,
} from '../rules/intel-ledger.js';

const BESTIARY_ID = 'pf2e-bestiary-tracking';

export function readBestiaryKnowledge(token) {
  const module = globalThis.game?.modules?.get?.('pf2e-bestiary-tracking');
  if (!module?.active || module.api?.version !== 1 || typeof module.api.getKnowledge !== 'function')
    return null;
  try {
    const knowledge = module.api.getKnowledge(token);
    return knowledge?.version === 1 && knowledge.scope === 'party' ? knowledge : null;
  } catch {
    return null;
  }
}

function knownNumber(fact) {
  return typeof fact?.value === 'number' && Number.isFinite(fact.value) ? fact.value : null;
}

function includesFact(value, id) {
  return value === true || (Array.isArray(value) && value.includes(id));
}

export function withBestiaryKnowledge(target, knowledge) {
  if (!knowledge || target?.actor?.type !== 'npc') return target;
  const local = normalizeIntelLedger(target.intelLedger);
  const ledger = { ...local };
  const addFact = (category, id) => {
    if (ledger[category] !== true)
      ledger[category] = [...new Set([...(ledger[category] || []), id])];
  };
  const result = {
    ...target,
    saves: { ...target.saves },
    intelSaveBands: { ...target.intelSaveBands },
  };
  for (const save of ['fortitude', 'reflex', 'will']) {
    const modifier = knownNumber(knowledge.saves?.[save]);
    if (modifier === null || includesFact(local.saves, save)) continue;
    result.saves[save] = modifier + 10;
    delete result.intelSaveBands[save];
    addFact('saves', save);
  }
  const perception = knownNumber(knowledge.perception);
  if (perception !== null && !includesFact(local.perception, 'perception')) {
    result.perception = { dc: perception + 10, mod: perception };
    result.perceptionDC = perception + 10;
    result.intelPerceptionBand = null;
    addFact('perception', 'perception');
  }
  const ac = knownNumber(knowledge.ac);
  if (ac !== null) {
    result.ac = ac;
    result.bestiaryAcKnown = true;
  }
  const traits = (Array.isArray(knowledge.traits) ? knowledge.traits : []).filter(
    (trait) => typeof trait === 'string',
  );
  result.traits = [...new Set([...(target.traits ?? []), ...traits])];
  for (const trait of traits) addFact('traits', intelTraitFactId(trait));
  const identity = knowledge.name?.display ?? knowledge.name?.value;
  if (typeof identity === 'string' && identity && !includesFact(local.identity, 'identity')) {
    result.identityName = identity;
    addFact('identity', 'identity');
  }
  for (const [category, entries] of [['actions', knowledge.actions], ['passives', knowledge.passives]]) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (typeof entry?.name === 'string' && entry.name) addFact(category, intelAbilityFactId(entry.name));
    }
  }
  if (
    [knowledge.actions, knowledge.passives]
      .flatMap((entries) => (Array.isArray(entries) ? entries : []))
      .some((entry) => /^(reactive strike|attack of opportunity)$/i.test(String(entry.name ?? '')))
  ) {
    result.reactiveStrike = true;
    result.reactiveStrikeKnown = true;
  }
  for (const category of ['weaknesses', 'resistances', 'immunities']) {
    const revealed = Array.isArray(knowledge[category]) ? knowledge[category] : [];
    const showValue = category !== 'immunities';
    const facts = revealed
      .filter((entry) => !entry.empty && typeof entry.type === 'string')
      .map((entry) => ({
        type: entry.type,
        ...(knownNumber(entry) !== null && showValue ? { value: entry.value } : {}),
        exceptions: Array.isArray(entry.exceptions) ? [...entry.exceptions] : [],
        ...(category === 'resistances'
          ? { doubleVs: Array.isArray(entry.doubleVs) ? [...entry.doubleVs] : [] }
          : {}),
      }));
    if (!facts.length && !revealed.some((entry) => entry.empty)) continue;
    const existing = Array.isArray(target[category]) ? target[category] : [];
    const merged = existing.filter(
      (entry) =>
        !facts.some((fact) => fact.type === entry.type) ||
        includesFact(local[category], intelDefenseFactId(entry, { showValue })),
    );
    for (const entry of facts) {
      if (
        merged.some(
          (value) =>
            value.type === entry.type &&
            includesFact(local[category], intelDefenseFactId(value, { showValue })),
        )
      )
        continue;
      merged.push(entry);
      addFact(category, intelDefenseFactId(entry, { showValue }));
    }
    if (revealed.some((entry) => entry.empty)) addFact(category, NONE_FACT_ID);
    result[category] = merged;
  }
  result.intelLedger = normalizeIntelLedger(ledger);
  result.actor = { ...target.actor, intelLedger: result.intelLedger };
  return result;
}

// --- Writing: what the GM reveals to the party in Combater, revealed in Bestiary Tracking too (#24).
// Bestiary Tracking has no write API upstream, so its pages are written directly, in its 1.3.x
// shape: every fact has a `revealed` flag (data/modelHelpers.js getCreatureData). A missing page or
// field means nothing is written; this never stands in the way of Combater's own Intel.

function entriesOf(collection) {
  return Object.entries(collection && typeof collection === 'object' ? collection : {})
    .filter(([, entry]) => entry && typeof entry === 'object' && 'revealed' in entry);
}

function knows(ledger, category, id) {
  const value = ledger?.[category];
  return value === true || (Array.isArray(value) && value.includes(id));
}

// Every page field Intel has a fact for: { category, path, entry, ids }. `vague` names the
// Bestiary's vague-description switch for a number, `amount` marks a weakness or resistance.
function bestiaryFields(system) {
  const fields = [];
  const add = (category, path, entry, ids, extra = {}) => {
    if (entry && typeof entry === 'object') fields.push({ category, path, entry, ids, ...extra });
  };
  const each = (category, base, collection, ids, extra) => {
    for (const [key, entry] of entriesOf(collection)) {
      if (entry.empty) add(category, `${base}.${key}`, entry, [NONE_FACT_ID]);
      else add(category, `${base}.${key}`, entry, ids(key, entry), extra);
    }
  };
  add('identity', 'name', system?.name, ['identity']);
  add('level', 'level', system?.level, ['level'], { vague: 'level' });
  add('ac', 'ac', system?.ac, ['ac'], { vague: 'ac' });
  for (const save of ['fortitude', 'reflex', 'will']) {
    add('saves', `saves.${save}`, system?.saves?.[save], [save], { vague: 'saves' });
  }
  add('perception', 'senses.perception', system?.senses?.perception, ['perception'], { vague: 'perception' });
  each('traits', 'traits', system?.traits, (key, entry) => [intelTraitFactId(entry.value ?? key)]);
  each('senses', 'senses.senses', system?.senses?.senses, (key, entry) => [intelFactId(entry.type ?? key)]);
  each('skills', 'skills', system?.skills, (key, entry) => [intelFactId(key), intelFactId(entry.label ?? key)], { vague: 'skills' });
  each('languages', 'languages.values', system?.languages?.values, (key, entry) => [intelFactId(entry.value ?? key)]);
  for (const category of ['weaknesses', 'resistances', 'immunities']) {
    const showValue = category !== 'immunities';
    each(category, category, system?.[category], (key, entry) => [
      intelDefenseFactId(entry, { showValue }),
      intelDefenseFactId(entry, { showValue: false }),
    ], showValue ? { vague: category, amount: true } : {});
  }
  each('strikes', 'attacks', system?.attacks, (key, entry) => [intelAbilityFactId(entry.label ?? key)]);
  each('actions', 'actions', system?.actions, (key, entry) => [intelAbilityFactId(entry.label ?? key)]);
  each('passives', 'passives', system?.passives, (key, entry) => [intelAbilityFactId(entry.label ?? key)]);
  return fields;
}

// The Bestiary fields the ledger reveals and Bestiary Tracking doesn't show yet: { "system.x.revealed": true }.
export function bestiaryRevealChanges(system, ledger) {
  return Object.fromEntries(bestiaryFields(system)
    .filter(({ category, entry, ids }) => entry.revealed !== true && ids.some((id) => knows(ledger, category, id)))
    .map(({ path }) => [`system.${path}.revealed`, true]));
}

function bestiaryPages() {
  const game = globalThis.game;
  if (!game?.modules?.get?.(BESTIARY_ID)?.active) return [];
  const journalId = game.settings?.get?.(BESTIARY_ID, 'bestiary-tracking');
  const journal = journalId ? game.journal?.get?.(journalId) : null;
  return Array.from(journal?.pages?.contents ?? journal?.pages ?? [])
    .filter((page) => String(page?.type ?? '').startsWith(`${BESTIARY_ID}.`));
}

// A creature's own page before one that only shares its name.
function bestiaryPageFor(actor, pages = bestiaryPages()) {
  if (!actor) return null;
  return pages.find((page) => page.system?.uuid === actor.uuid)
    ?? pages.find((page) => typeof page.system?.actorBelongs === 'function' && page.system.actorBelongs(actor))
    ?? null;
}

// --- Importing: what is already revealed on the bestiary pages, into the party's Intel. Reads the
// pages directly, so it works without the read API above.

// What a page shows the players, as Intel facts; null for a page they can't see. A number shown
// only in the GM's own words or a vague description isn't known, so it is left out.
export function bestiaryRevealedLedger(system, { vague = {}, detailed = {} } = {}) {
  if (!system || system.hidden === true) return null;
  const ledger = {};
  for (const { category, entry, ids, vague: switchName, amount } of bestiaryFields(system)) {
    if (entry.revealed !== true || entry.custom) continue;
    if (switchName && vague?.[switchName] === true) continue;
    if (amount && detailed?.iwr === true && entry.valueRevealed !== true) continue;
    (ledger[category] ??= []).push(...ids);
  }
  return normalizeIntelLedger(Object.fromEntries(
    Object.entries(ledger).map(([category, ids]) => [category, [...new Set(ids)]]),
  ));
}

export function bestiaryImportAvailable() {
  return globalThis.game?.user?.isGM === true && bestiaryPages().length > 0;
}

// The facts its bestiary page reveals that the creature really has; null when it has no page.
export function bestiaryIntelFor(actor, pages = bestiaryPages()) {
  const base = intelActor(actor);
  const page = bestiaryPageFor(base, pages);
  if (!page) return null;
  const setting = (key) => globalThis.game?.settings?.get?.(BESTIARY_ID, key);
  const revealed = bestiaryRevealedLedger(page.system, {
    vague: setting('vague-descriptions')?.properties,
    detailed: setting('detailed-information-toggles'),
  });
  return revealed ? matchIntelFacts(base, revealed) : null;
}

// What importing the whole bestiary would add: one entry per world creature with something new.
export function planBestiaryImport() {
  if (!bestiaryImportAvailable()) return [];
  const pages = bestiaryPages();
  const actors = globalThis.game.actors?.contents ?? Array.from(globalThis.game.actors ?? []);
  return actors.filter((actor) => actor?.type === 'npc').flatMap((actor) => {
    const found = bestiaryIntelFor(actor, pages);
    if (!found) return [];
    const party = readIntelLedger(actor);
    const count = Object.values(subtractIntelLedger(found, party))
      .reduce((total, ids) => total + (Array.isArray(ids) ? ids.length : 0), 0);
    return count ? [{ actor, count, ledger: mergeIntelLedgers(party, found) }] : [];
  });
}

export async function applyBestiaryImport(plan) {
  for (const { actor, ledger } of plan) await writeIntelFlags(actor, { ledger });
}

// GM only, and only facts not shown there yet. Returns whether anything was written.
export async function revealIntelInBestiary(actor, ledger) {
  const game = globalThis.game;
  if (game?.user?.isGM !== true || !game?.modules?.get?.(BESTIARY_ID)?.active) return false;
  try {
    if (game.settings?.get?.(MODULE_ID, 'bestiaryReveal') === false) return false;
    const page = bestiaryPageFor(intelActor(actor));
    if (!page || typeof page.update !== 'function') return false;
    const changes = bestiaryRevealChanges(page.system, normalizeIntelLedger(ledger));
    if (!Object.keys(changes).length) return false;
    await page.update(changes);
    // Bestiary Tracking redraws on its own socket ping (other clients) and hook (this one).
    game.socket?.emit?.(`module.${BESTIARY_ID}`, { action: 'UpdateBestiary', data: {} });
    globalThis.Hooks?.callAll?.('UpdateBestiary', {});
    return true;
  } catch (error) {
    console.warn(`${MODULE_ID} | Revealing in PF2e Bestiary Tracking failed`, error);
    return false;
  }
}
