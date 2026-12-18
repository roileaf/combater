// Snapshot capture for the Node fixture replay (design: docs/superpowers/specs/2026-12-16-node-fixture-replay-design.md).
// Browser module. Run on the throwaway Foundry server (port 30111) through the page helper
// `outcome-fixtures/capture-run.js` (or call `globalThis.__captureSnapshots` directly):
//
//   await import("/outcome-fixtures/capture-run.js");   // defines globalThis.__captureRun
//   await __captureRun({ subset: "worse", offset: 0, limit: 60, key: "__cap0" });   // returns the fixture count at once
//   // poll: globalThis.__captureProgress ({ done, total, id }); done when globalThis.__cap0 is non-null
//
// For every fixture it (1) picks the party actor that matches what the pilot had (fidelity.js),
// (2) restores the board with replay.js's restoreBoard, (3) serializes every token's *prepared* actor
// and items to plain data, plus walls, grid, combat, settings and the i18n strings, (4) freezes the
// PF2e method results the readers call, and (5) plans the turn live with collision recording on and
// stores that as the oracle.
//
// Result, written to globalThis[key] (null while running; { error } if the run itself died):
//   { version: 1, meta, snapshots: [FixtureSnapshot], items: { <hash>: ItemView }, summary }
//   meta      = { version, capturedAt, codeRev, pf2eVersion, foundryVersion, settings, pf2eSettings, i18n, config,
//                 modules, getters: { actor, item, token, other }, chunk: { offset, limit, total, returned, ids } }
//   snapshot  = the design's fixture entry: { id, fidelity: { status, notes, applied, gaps }, grid, walls, user, targets,
//                 combat, tokens: [{ ..., actor: ActorView }], actingTokenId, oracle } (see "Contract notes" in the report)
//   oracle    = { scoring, contextDigest, digestHash, first, pass, failures, steps, endSquare, planMs, statesExpanded,
//                 collisions: { "ax,ay>bx,by|<type>": bool }, collisionStats, byScoring: { <scoring>: { first, pass, failures, ... } },
//                 legacyEnd?: { endSquare, pass, failures } }
// Merge several chunks by concatenating `snapshots` and unioning `items` (keys are content hashes).
// Save with Playwright browser_evaluate: `() => JSON.stringify(globalThis.__cap0)` and its `filename` argument.
import { restoreBoard } from "./replay.js";
import { FOLDER_NAME } from "../live-autofill/suite.js";
import { checkExpectations } from "./expect.js";
import { canonicalPartyNames } from "./parking.js";
import { applySpentResources, fidelityStatus, pickPartyActor } from "./fidelity.js";
import { digestContext } from "./digest.js";

export const SNAPSHOT_VERSION = 1;
const SETTINGS_NAMESPACES = ["pf2e-combater", "pf2e"];
const CONFIG_MAPS = ["actionTraits", "weaponTraits", "spellTraits", "featTraits", "npcAttackTraits", "saves", "conditionTypes",
  "areaTypes", "attackEffects", "skills", "languages", "senses", "damageTypes", "weaponCategories", "weaponGroups"];
const I18N_SUBTREES = ["PF2E.Actions", "PF2E.SpecificRule.Kineticist", "PF2E_COMBATER", "COMBATANT"];
// Accessors never worth reading (back references, UI, bulk collections that are captured another way).
const SKIP_KEYS = new Set(["parent", "collection", "sheet", "apps", "pack", "compendium", "schema", "prototypeToken", "token", "tokens",
  "folder", "synthetics", "overrides", "constructor", "items", "itemTypes", "effects", "inventory", "system", "flags", "spellcasting",
  "sourceId", "ownership", "actor", "item", "document", "object", "texture", "stats", "ui"]);
const ITEM_DROP = ["description.gm", "publication", "source"];
const ACTOR_LONG_TEXT = new Set(["biography", "publicNotes", "privateNotes", "blurb", "description", "appearance", "backstory"]);
const MAX_UNIQUE_COLLISIONS = 2000;

// ---------------------------------------------------------------- hashing

// Two cyrb53 passes: a 28-hex content id, synchronous (crypto.subtle is async and secure-context only).
function cyrb53(text, seed) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
export function contentHash(text) {
  return cyrb53(text, 0).toString(16).padStart(14, "0") + cyrb53(text, 7).toString(16).padStart(14, "0");
}

// ---------------------------------------------------------------- plain serializer

const NO_STOP = {};
const protoGetterCache = new WeakMap();

// Names of the accessor properties defined by `object`'s class chain, stopping before `stop`.
function getterNames(object, stop) {
  const start = Object.getPrototypeOf(object);
  if (!start) return [];
  const stopKey = stop ?? NO_STOP;
  let perStop = protoGetterCache.get(stopKey);
  if (!perStop) {
    perStop = new WeakMap();
    protoGetterCache.set(stopKey, perStop);
  }
  if (perStop.has(start)) return perStop.get(start);
  const names = [];
  const seen = new Set();
  for (let proto = start; proto && proto !== Object.prototype && proto !== stop; proto = Object.getPrototypeOf(proto)) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (seen.has(name) || name === "constructor") continue;
      seen.add(name);
      if (Object.getOwnPropertyDescriptor(proto, name)?.get) names.push(name);
    }
  }
  perStop.set(start, names);
  return names;
}

function isDocument(value) {
  const Doc = globalThis.foundry?.abstract?.Document;
  return Boolean(Doc && value instanceof Doc);
}

function isDataModel(value) {
  const Model = globalThis.foundry?.abstract?.DataModel;
  return Boolean(Model && value instanceof Model);
}

function isPlainObject(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function safeGet(object, key) {
  try {
    return object[key];
  } catch (_error) {
    return undefined;
  }
}

// A serialization context: one per fixture (or per candidate actor). It owns the item table and the
// budget, so a runaway getter chain cannot hang the capture.
export function createContext({ items = {}, budget = 3000000 } = {}) {
  return { items, budget, nodes: 0, truncated: [], shaCache: new WeakMap(), inProgress: new Set(), getters: { actor: new Set(), item: new Set(), token: new Set(), other: new Set() } };
}

// JSON-safe walk. Sets -> arrays; Maps and Collections -> { __collection, __keys }; embedded Items ->
// { __item: hash } (and into ctx.items); other documents -> { __ref: id }. Throwing getters are skipped.
export function plain(value, depth, ctx, { getters = true, path = "" } = {}) {
  return walk(value, depth, ctx, new Set(), getters, path);
}

function walk(value, depth, ctx, ancestors, getters, path) {
  if (value === null) return null;
  const type = typeof value;
  if (type === "string") return value.length > 40000 ? value.slice(0, 40000) : value;
  if (type === "number") return Number.isFinite(value) ? value : null;
  if (type === "boolean") return value;
  if (type === "bigint") return String(value);
  if (type !== "object") return undefined;
  if (typeof Node !== "undefined" && value instanceof Node) return undefined;
  if (isDocument(value)) return documentRef(value, ctx);
  if (ctx.nodes >= ctx.budget) {
    if (ctx.truncated.length < 20) ctx.truncated.push(`${path || "?"}: node budget`);
    return undefined;
  }
  ctx.nodes += 1;
  if (depth <= 0) return undefined;
  if (ancestors.has(value)) return { __cycle: true };
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return value.map((entry, index) => walk(entry, depth - 1, ctx, ancestors, getters, `${path}[${index}]`) ?? null);
    if (value instanceof Set) return Array.from(value, (entry) => walk(entry, depth - 1, ctx, ancestors, getters, path) ?? null);
    if (value instanceof Map) {
      const keys = [];
      const values = [];
      // Foundry's Collection iterates values, so read the real Map entries.
      for (const [key, entry] of Map.prototype.entries.call(value)) {
        keys.push(typeof key === "object" ? String(key?.id ?? key) : key);
        values.push(walk(entry, depth - 1, ctx, ancestors, getters, `${path}{${key}}`) ?? null);
      }
      return { __collection: values, __keys: keys };
    }
    const out = {};
    for (const key of Object.keys(value)) {
      if (key.startsWith("_") && key !== "_id") continue;
      const result = walk(safeGet(value, key), depth - 1, ctx, ancestors, getters, path ? `${path}.${key}` : key);
      if (result !== undefined) out[key] = result;
    }
    if (getters && depth > 1 && !isPlainObject(value) && !isDataModel(value)) {
      for (const name of getterNames(value, Object.prototype)) {
        if (name in out || name.startsWith("_") || SKIP_KEYS.has(name)) continue;
        ctx.getters.other.add(name);
        const result = walk(safeGet(value, name), depth - 1, ctx, ancestors, getters, path ? `${path}.${name}` : name);
        if (result !== undefined) out[name] = result;
      }
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

function documentRef(doc, ctx) {
  if (doc.documentName === "Item") {
    if (ctx.inProgress.has(doc)) return { __ref: doc.id, documentName: "Item" };
    return { __item: itemSha(doc, ctx) };
  }
  return { __ref: doc.id ?? null, uuid: doc.uuid ?? null, documentName: doc.documentName ?? null };
}

function dropPath(object, dotted) {
  const parts = dotted.split(".");
  let node = object;
  for (let i = 0; i < parts.length - 1; i += 1) {
    node = node?.[parts[i]];
    if (!node || typeof node !== "object") return;
  }
  delete node[parts.at(-1)];
}

// Prototype getters of the PF2e class chain above Foundry's own base document class.
function documentGetters(doc, baseName) {
  const Base = globalThis.foundry?.documents?.[baseName] ?? globalThis[baseName];
  return getterNames(doc, Base?.prototype ?? null);
}

function readGetters(doc, baseName, bucket, ctx, depth, exclude) {
  const out = {};
  for (const name of documentGetters(doc, baseName)) {
    if (name.startsWith("_") || SKIP_KEYS.has(name) || exclude.has(name)) continue;
    bucket.add(name);
    const result = walk(safeGet(doc, name), depth, ctx, new Set(), true, name);
    if (result !== undefined) out[name] = result;
  }
  return out;
}

const NO_EXCLUDE = new Set();

// An item as a plain view. Embedded items are deduplicated by content hash into ctx.items.
export function itemView(item, ctx) {
  ctx.inProgress.add(item);
  try {
    const view = {
      ...readGetters(item, "Item", ctx.getters.item, ctx, 5, NO_EXCLUDE),
      id: item.id,
      uuid: item.uuid ?? null,
      name: item.name,
      type: item.type,
      img: item.img ?? null,
      slug: item.slug ?? item.system?.slug ?? null,
      flags: walk(item.flags, 8, ctx, new Set(), false, "flags") ?? {},
      system: walk(item.system, 16, ctx, new Set(), false, "system") ?? {},
      actorId: item.parent?.id ?? null,
    };
    for (const dotted of ITEM_DROP) dropPath(view.system, dotted);
    return view;
  } finally {
    ctx.inProgress.delete(item);
  }
}

export function itemSha(item, ctx) {
  const cached = ctx.shaCache.get(item);
  if (cached) return cached;
  const view = itemView(item, ctx);
  const sha = contentHash(JSON.stringify(view));
  if (!ctx.items[sha]) ctx.items[sha] = view;
  ctx.shaCache.set(item, sha);
  return sha;
}

function trimLongNotes(node, depth = 0) {
  if (!node || typeof node !== "object" || depth > 6) return;
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === "string" && value.length > 400 && ACTOR_LONG_TEXT.has(key)) node[key] = value.slice(0, 400);
    else if (value && typeof value === "object") trimLongNotes(value, depth + 1);
  }
}

// ---------------------------------------------------------------- frozen PF2e method results

const BASE_STATISTICS = ["perception", "fortitude", "reflex", "will", "class", "class-dc"];

function collectionList(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (Array.isArray(collection.contents)) return collection.contents;
  if (typeof collection.values === "function") return Array.from(collection.values());
  return [];
}

function strikeItems(actor) {
  const found = new Map();
  for (const strike of collectionList(actor.system?.actions)) {
    for (const usage of [strike, ...(Array.isArray(strike?.altUsages) ? strike.altUsages : [])]) {
      if (usage?.item?.id) found.set(usage.item.id, usage.item);
    }
  }
  return [...found.values()];
}

function statisticSlugs(actor, entries) {
  const slugs = new Set(BASE_STATISTICS);
  const add = (list) => { for (const slug of list) if (slug) slugs.add(String(slug)); };
  add(Object.keys(actor.skills ?? {}));
  add(Object.keys(actor.saves ?? {}));
  add(Object.keys(globalThis.CONFIG?.PF2E?.skills ?? {}));
  add(Object.keys(actor.system?.proficiencies?.attacks ?? {}));
  add(Object.keys(actor.system?.proficiencies?.classDCs ?? {}));
  for (const entry of entries) add([entry.slug, entry.system?.slug]);
  return slugs;
}

function attempt(fn, fallback = undefined) {
  try {
    return fn();
  } catch (_error) {
    return fallback;
  }
}

// A Statistic reduced to what the readers use: its scalars, dc.value and check.mod, and the modifier list's essentials.
function statView(statistic, ctx) {
  const out = plain(statistic, 2, ctx, { path: "statistic" }) ?? {};
  const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : undefined);
  const dc = attempt(() => statistic.dc);
  const check = attempt(() => statistic.check);
  if (dc && typeof dc === "object") out.dc = { value: num(attempt(() => dc.value)), breakdown: attempt(() => dc.breakdown) };
  if (check && typeof check === "object") out.check = { mod: num(attempt(() => check.mod)), label: attempt(() => check.label), type: attempt(() => check.type) };
  const modifiers = attempt(() => statistic.modifiers ?? check?.modifiers);
  if (Array.isArray(modifiers)) out.modifiers = modifiers.map((entry) => ({ slug: entry?.slug, label: entry?.label, modifier: num(entry?.modifier), type: entry?.type, enabled: entry?.enabled }));
  return out;
}

function statMap(map, ctx) {
  const out = {};
  for (const [slug, statistic] of Object.entries(map ?? {})) out[slug] = statistic && typeof statistic === "object" ? statView(statistic, ctx) : statistic ?? null;
  return out;
}

// What PF2e''s methods answer for this prepared actor, memoized by argument.
export function captureMemo(actor, ctx) {
  const entries = collectionList(actor.spellcasting ?? actor.itemTypes?.spellcastingEntry).filter((entry) => entry && entry.documentName === "Item");
  const memo = { getStatistic: {}, entryStatistic: {}, getReach: {}, rollOptions: [], rollOptionsByDomains: {}, canCast: {}, elementalBlast: [], tokenMarks: null, toggles: null };
  // A spellcasting entry's Statistic is an instance property (not a getter), so the item view lacks it;
  // the roll preflight reads it through spell.spellcasting.statistic.
  for (const entry of entries) {
    const statistic = attempt(() => entry.statistic, null);
    if (statistic && typeof statistic === "object") memo.entryStatistic[entry.id] = statView(statistic, ctx);
  }
  if (typeof actor.getStatistic === "function") {
    for (const slug of statisticSlugs(actor, entries)) {
      const statistic = attempt(() => actor.getStatistic(slug), undefined);
      if (statistic === undefined) continue;
      memo.getStatistic[slug] = statistic === null ? null : statView(statistic, ctx);
    }
  }
  if (typeof actor.getReach === "function") {
    memo.getReach.attack = attempt(() => Number(actor.getReach({ action: "attack" })), null);
    memo.getReach.interact = attempt(() => Number(actor.getReach({ action: "interact" })), null);
    memo.getReach.byWeapon = {};
    for (const weapon of strikeItems(actor)) memo.getReach.byWeapon[weapon.id] = attempt(() => Number(actor.getReach({ action: "attack", weapon })), null);
  }
  if (typeof actor.getRollOptions === "function") {
    memo.rollOptions = attempt(() => [...actor.getRollOptions()], []);
    memo.rollOptionsByDomains["all,attack-roll"] = attempt(() => [...actor.getRollOptions(["all", "attack-roll"])], []);
  }
  const consumables = collectionList(actor.itemTypes?.consumable);
  for (const consumable of consumables) {
    const spell = attempt(() => consumable.embeddedSpell, null);
    if (!spell) continue;
    for (const entry of entries) {
      if (typeof entry.canCast !== "function") continue;
      memo.canCast[`${entry.id}|${consumable.id}`] = attempt(() => Boolean(entry.canCast(spell, { origin: consumable })), false);
    }
  }
  const ElementalBlast = globalThis.game?.pf2e?.ElementalBlast;
  const hasBlast = collectionList(actor.itemTypes?.action).some((item) => (item.slug ?? item.system?.slug) === "elemental-blast");
  if (typeof ElementalBlast === "function" && hasBlast) {
    const configs = attempt(() => new ElementalBlast(actor).configs, null);
    if (Array.isArray(configs)) memo.elementalBlast = plain(configs, 5, ctx, { path: "elementalBlast" }) ?? [];
  }
  memo.tokenMarks = plain(actor.synthetics?.tokenMarks ?? null, 4, ctx, { getters: false, path: "tokenMarks" }) ?? null;
  memo.toggles = plain(actor.synthetics?.toggles ?? null, 5, ctx, { getters: false, path: "toggles" }) ?? null;
  return memo;
}

// ---------------------------------------------------------------- actor view

const ACTOR_EXCLUDE = new Set(["skills", "saves"]); // plain-walked below so they land as full statistics

export function actorView(actor, ctx) {
  const entries = collectionList(actor.spellcasting ?? actor.itemTypes?.spellcastingEntry).filter((entry) => entry && entry.documentName === "Item");
  const getters = readGetters(actor, "Actor", ctx.getters.actor, ctx, 5, ACTOR_EXCLUDE);
  const system = walk(actor.system, 18, ctx, new Set(), false, "system") ?? {};
  const strikes = system.actions ?? [];
  delete system.actions;
  trimLongNotes(system);
  const view = {
    ...getters,
    id: actor.id,
    uuid: actor.uuid ?? null,
    name: actor.name,
    type: actor.type,
    img: actor.img ?? null,
    folder: actor.folder?.name ?? null,
    level: Number(actor.level ?? actor.system?.details?.level?.value) || 0,
    isOwner: Boolean(actor.isOwner),
    ownership: walk(actor.ownership, 3, ctx, new Set(), false, "ownership") ?? {},
    flags: walk(actor.flags, 8, ctx, new Set(), false, "flags") ?? {},
    class: actor.class ? { __item: itemSha(actor.class, ctx), name: actor.class.name, slug: actor.class.slug ?? actor.class.system?.slug ?? null } : null,
    system,
    items: collectionList(actor.items).map((item) => itemSha(item, ctx)),
    // ActorPF2e#conditions: owned condition items plus the in-memory ones rules grant (prone -> off-guard,
    // quickened from an aura), which are not in `items`. The runner falls back to the roll options without it.
    conditions: collectionList(actor.conditions).map((condition) => itemSha(condition, ctx)),
    strikes,
    spellcasting: entries.map((entry) => itemSha(entry, ctx)),
    skills: statMap(actor.skills, ctx),
    saves: statMap(actor.saves, ctx),
  };
  view.memo = captureMemo(actor, ctx);
  return view;
}

// The view with its items resolved inline (objects, not hashes): what fidelity.js scores and edits.
export function resolvedView(view, items) {
  const resolve = (sha) => items[sha] ?? { id: sha, missing: true };
  return { ...view, items: view.items.map(resolve), spellcasting: view.spellcasting.map(resolve) };
}

// ---------------------------------------------------------------- board

function wallViews() {
  return (globalThis.canvas?.walls?.placeables ?? []).map((wall) => {
    const doc = wall.document ?? wall;
    return { id: doc.id ?? null, c: [...(doc.c ?? [])], move: doc.move, sight: doc.sight, door: doc.door, ds: doc.ds, dir: doc.dir ?? 0, threshold: doc.threshold ?? null };
  });
}

function gridView() {
  const scene = globalThis.canvas?.scene;
  const grid = globalThis.canvas?.grid;
  return {
    size: grid?.size ?? scene?.grid?.size,
    distance: scene?.grid?.distance ?? grid?.distance,
    units: scene?.grid?.units ?? null,
    diagonals: grid?.diagonals ?? scene?.grid?.diagonals ?? null,
    type: scene?.grid?.type ?? grid?.type ?? null,
    isSquare: grid?.isSquare ?? null,
    distancePixels: globalThis.canvas?.dimensions?.distancePixels ?? null,
    sceneId: scene?.id ?? null,
    width: scene?.width ?? null,
    height: scene?.height ?? null,
    regions: collectionList(scene?.regions).length,
  };
}

// The scene rectangle area scoring reads (canvas.dimensions.sceneRect), plus the grid size and region count.
function sceneView() {
  const rect = globalThis.canvas?.dimensions?.sceneRect ?? null;
  const scene = globalThis.canvas?.scene;
  return {
    sceneRect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
    gridSize: globalThis.canvas?.grid?.size ?? null,
    padding: scene?.padding ?? null,
    regions: collectionList(scene?.regions).length,
  };
}

const PART_MIN_BYTES = 1024;
const PART_MAX_DEPTH = 4;

// An actor view with its big subtrees moved into the shared table as { __part: hash }, children first, so a
// subtree shared between fixtures is stored once even when a sibling field changed (the encounter:turn roll
// options differ in every fixture; system, skills, memo statistics and strikes mostly do not).
export function splitActorParts(value, table, depth = 0) {
  if (!value || typeof value !== "object" || depth > PART_MAX_DEPTH) return value;
  const node = Array.isArray(value) ? value.map((entry) => splitActorParts(entry, table, depth + 1)) : Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, splitActorParts(entry, table, depth + 1)]));
  if (depth === 0) return node;
  const json = JSON.stringify(node);
  if (json.length < PART_MIN_BYTES) return node;
  const hash = contentHash(json);
  table[hash] ??= node;
  return { __part: hash };
}

// actorTable: the run's shared part table. With one, a token's actor is its view split into parts; without
// one (dedupeActors: false) the whole view is inline. node-replay reads both.
function tokenViews(fight, ctx, actorViews, actorTable = null) {
  const placeables = globalThis.canvas?.tokens?.placeables ?? [];
  const docs = placeables.length ? placeables.map((placeable) => placeable.document).filter(Boolean) : fight.scene.tokens.contents;
  const split = new Map();
  return docs.filter((doc) => doc.actor).map((doc) => {
    const actor = doc.actor;
    let view = actorViews.get(actor);
    if (!view) {
      view = actorView(actor, ctx);
      actorViews.set(actor, view);
    }
    let ref = view;
    if (actorTable) {
      ref = split.get(view);
      if (!ref) {
        ref = splitActorParts(view, actorTable);
        split.set(view, ref);
      }
    }
    return {
      ...readGetters(doc, "TokenDocument", ctx.getters.token, ctx, 3, new Set(["actor", "baseActor", "combatant", "object", "regions", "detectionModes", "light", "sight", "movementHistory"])),
      id: doc.id,
      uuid: doc.uuid ?? null,
      name: doc.name,
      x: doc.x,
      y: doc.y,
      width: doc.width,
      height: doc.height,
      elevation: doc.elevation ?? 0,
      disposition: doc.disposition,
      hidden: Boolean(doc.hidden),
      actorId: doc.actorId ?? actor.id,
      actorLink: Boolean(doc.actorLink),
      isOwner: Boolean(doc.isOwner),
      hasPlayerOwner: Boolean(doc.hasPlayerOwner),
      flags: walk(doc.flags, 8, ctx, new Set(), false, "tokenFlags") ?? {},
      actor: ref,
    };
  });
}

function combatView(combat) {
  return {
    id: combat.id,
    round: combat.round,
    turn: combat.turn,
    started: Boolean(combat.started),
    combatantId: combat.combatant?.id ?? null,
    turns: collectionList(combat.turns).map((entry) => entry.id),
    combatants: collectionList(combat.combatants).map((entry) => ({
      id: entry.id, tokenId: entry.tokenId, actorId: entry.actorId, sceneId: entry.sceneId ?? null,
      initiative: entry.initiative ?? null, hidden: Boolean(entry.hidden), defeated: Boolean(entry.defeated), name: entry.name,
    })),
  };
}

// ---------------------------------------------------------------- collision + i18n recording

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function pointKey(point) {
  return `${round2(point?.x)},${round2(point?.y)}`;
}

// Wraps Foundry's collision engine for the span of one fixture and keeps a bounded sample of the verdicts.
export function createCollisionRecorder() {
  const sample = new Map();
  const seen = new Set();
  const stats = { queries: 0, unique: 0, blocked: 0 };
  const undo = [];
  const record = (from, to, type, result) => {
    if (typeof result !== "boolean") return;
    stats.queries += 1;
    const key = `${pointKey(from)}>${pointKey(to)}|${type}`;
    if (seen.has(key)) return;
    seen.add(key);
    stats.unique += 1;
    if (result) stats.blocked += 1;
    if (sample.size >= MAX_UNIQUE_COLLISIONS) return;
    // The first 1000 uniques are kept whole; later ones thinned so the sample spans the whole plan.
    if (sample.size >= MAX_UNIQUE_COLLISIONS / 2 && contentHash(key).charCodeAt(0) % 4 !== 0) return;
    sample.set(key, result);
  };
  const wrap = (owner, name, make) => {
    if (!owner || typeof owner[name] !== "function") return;
    const original = owner[name];
    const own = Object.hasOwn(owner, name);
    owner[name] = make(original);
    undo.push(() => {
      if (own) owner[name] = original;
      else delete owner[name];
    });
  };
  const walls = globalThis.canvas?.walls;
  wrap(walls, "checkCollision", (original) => function wrappedWallCollision(ray, options) {
    const result = original.call(this, ray, options);
    attempt(() => record(ray?.A, ray?.B, `wall:${options?.type ?? "move"}`, typeof result === "boolean" ? result : (options?.mode === "any" ? Boolean(result) : undefined)));
    return result;
  });
  const tokenProto = globalThis.CONFIG?.Token?.objectClass?.prototype;
  wrap(tokenProto, "checkCollision", (original) => function wrappedTokenCollision(destination, options) {
    const result = original.call(this, destination, options);
    attempt(() => record(options?.origin ?? this.center, destination, "move", typeof result === "boolean" ? result : (options?.mode === "any" ? Boolean(result) : undefined)));
    return result;
  });
  return {
    stop() {
      for (const restore of undo.splice(0).reverse()) attempt(restore);
    },
    result() {
      return { collisions: Object.fromEntries(sample), collisionStats: { ...stats, sampled: sample.size } };
    },
  };
}

function installI18nRecorder(keys) {
  const i18n = globalThis.game?.i18n;
  const undo = [];
  if (!i18n) return () => {};
  for (const name of ["localize", "format", "has"]) {
    const original = i18n[name];
    if (typeof original !== "function") continue;
    const recorded = function recordedI18n(key, ...rest) {
      if (typeof key === "string") keys.add(key);
      return original.call(this, key, ...rest);
    };
    // Foundry's Localization methods are read-only on the prototype: shadow them with an own property.
    const hadOwn = Object.prototype.hasOwnProperty.call(i18n, name);
    try {
      Object.defineProperty(i18n, name, { value: recorded, configurable: true, writable: true });
    } catch {
      continue;
    }
    undo.push(() => {
      if (hadOwn) Object.defineProperty(i18n, name, { value: original, configurable: true, writable: true });
      else delete i18n[name];
    });
  }
  return () => { for (const restore of undo) attempt(restore); };
}

function flattenStrings(tree, prefix, out, depth = 0) {
  if (!tree || depth > 12) return;
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[full] = value;
    else if (value && typeof value === "object") flattenStrings(value, full, out, depth + 1);
  }
}

function buildI18n(keys, config) {
  const i18n = globalThis.game?.i18n;
  const out = {};
  for (const subtree of I18N_SUBTREES) {
    let node = i18n?.translations;
    for (const part of subtree.split(".")) node = node?.[part];
    flattenStrings(node, subtree, out);
  }
  const wanted = new Set(keys);
  for (const map of Object.values(config.PF2E ?? {})) {
    for (const entry of Object.values(map ?? {})) {
      if (typeof entry === "string") wanted.add(entry);
      else if (typeof entry?.label === "string") wanted.add(entry.label);
    }
  }
  for (const key of wanted) {
    if (key in out) continue;
    if (attempt(() => i18n?.has?.(key), false)) out[key] = attempt(() => i18n.localize(key), undefined) ?? key;
  }
  return out;
}

// ---------------------------------------------------------------- set-level meta

function captureSettings() {
  const settings = {};
  const registry = globalThis.game?.settings?.settings;
  if (!registry) return settings;
  for (const [fullKey, def] of registry) {
    const [namespace] = fullKey.split(".");
    if (!SETTINGS_NAMESPACES.includes(namespace)) continue;
    const value = attempt(() => globalThis.game.settings.get(def.namespace ?? namespace, def.key ?? fullKey.slice(namespace.length + 1)), undefined);
    const clean = plain(value, 6, createContext({ budget: 5000 }), { getters: false });
    if (clean !== undefined) settings[fullKey] = clean;
  }
  return settings;
}

function captureConfig() {
  const ctx = createContext({ budget: 100000 });
  const PF2E = {};
  for (const name of CONFIG_MAPS) {
    const map = globalThis.CONFIG?.PF2E?.[name];
    if (map) PF2E[name] = plain(map, 3, ctx, { getters: false }) ?? {};
  }
  return { PF2E };
}

function captureModules() {
  const out = {};
  for (const mod of collectionList(globalThis.game?.modules)) out[mod.id] = { active: Boolean(mod.active), version: mod.version ?? null };
  return out;
}

// ---------------------------------------------------------------- fixture helpers (same keys as replay.js)

function partyNames(fixture) {
  const state = fixture.state ?? {};
  return fixture.side === "npc"
    ? (state.enemies ?? []).map((entry) => entry.name)
    : [state.me?.name, ...(state.allies ?? []).map((entry) => entry.name)].filter(Boolean);
}

function fightKey(fixture, names) {
  return [fixture.level, fixture.group, fixture.seed, ...names.toSorted()].join("|");
}

function snapshotCreatures(state) {
  const me = state?.me ? [{ ...state.me }] : [];
  return [...me, ...(state?.allies ?? []), ...(state?.enemies ?? [])];
}

function firstStep(plan) {
  const step = plan?.steps?.[0];
  return step ? `${step.name}→${step.suggestedTarget?.name ?? step.preferredTarget?.name ?? ""}` : "";
}

// ---------------------------------------------------------------- party actor choice

// Every character with this name outside the suite's own clone folder is a candidate.
// The actor replay.js's partyActor() takes for a name (it cannot be told otherwise): a "(guides)" folder,
// then a "(feats)" folder, then the first match. Recorded per fixture so a compare can tell a first-step
// change caused by the capture picking the pilot's real build ("build-corrected") from a planner change.
function replayDefaultActor(name) {
  const matches = game.actors.filter((actor) => actor.name === name && actor.type === "character");
  return matches.find((actor) => actor.folder?.name?.includes("(guides)")) ?? matches.find((actor) => actor.folder?.name?.includes("(feats)")) ?? matches[0] ?? null;
}

function partyRecord(chosen) {
  return Object.fromEntries([...chosen].map(([name, actor]) => [name, { chosen: actor?.id ?? null, replayDefault: replayDefaultActor(name)?.id ?? null }]));
}

function candidateActors(name) {
  return game.actors.filter((actor) => actor.name === name && actor.type === "character" && actor.folder?.name !== FOLDER_NAME);
}

// Hide the candidates that were not chosen from replay.js's name lookup for the span of the restore:
// restoreBoard's partyActor() cannot be told which actor to use, so only the chosen one keeps the name.
async function withActorSelection(chosen, fn) {
  const hidden = [];
  const problems = [];
  for (const [name, actor] of chosen) {
    for (const other of game.actors.filter((entry) => entry.name === name && entry.type === "character" && entry !== actor)) {
      try {
        hidden.push([other, other.name]);
        other.name = `\u0001${other.name}`;
      } catch (error) {
        problems.push(`actor selection override failed for ${name}: ${error?.message ?? error}`);
      }
    }
  }
  try {
    return { value: await fn(), problems };
  } finally {
    for (const [actor, name] of hidden) attempt(() => { actor.name = name; });
  }
}

// ---------------------------------------------------------------- oracle

function boardSummary(context, self, plan, planState, endMode) {
  const size = canvas.grid.size;
  const square = (doc) => [Math.round(doc.x / size), Math.round(doc.y / size)];
  const toSquare = (point) => [Math.round((point.x - (self.width * size) / 2) / size), Math.round((point.y - (self.height * size) / 2) / size)];
  let endSquare = square(self);
  if (endMode === "legacy") {
    const move = plan?.steps?.findLast?.((step) => step?.destination && Number.isFinite(step.destination.x));
    if (move) endSquare = toSquare(move.destination);
  } else if (plan?.steps?.length) {
    const folded = attempt(() => planState.createPlanState(context, { steps: plan.steps }), null);
    const position = folded?.positionChanged ? folded.position : null;
    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) endSquare = toSquare(position);
  }
  const entities = [...(context.battlefield?.enemies ?? context.enemies ?? []), ...(context.battlefield?.allies ?? [])];
  const creatures = canvas.scene.tokens.contents.filter((doc) => doc.id !== self.id && doc.actor).map((doc) => {
    const entity = entities.find((entry) => entry?.id === doc.id);
    return { id: doc.id, actorId: doc.actor?.id ?? null, name: doc.name, position: square(doc), size: Math.max(1, Math.round(doc.width)), reach: Number(entity?.meleeReach ?? entity?.reach ?? 5) || 5, side: doc.disposition === self.disposition ? "ally" : "enemy" };
  });
  return { actor: { name: self.name, endSquare }, creatures };
}

const round1 = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value) * 10) / 10 : null);

// What the live readers produced from this board: the diagnostic to diff when Node disagrees (digest.js).
export { digestContext };

function planSteps(plan) {
  return (plan?.steps ?? []).map((step) => ({
    name: step.name, slug: step.slug ?? null, cost: step.actionCost ?? null, source: step.source ?? null,
    target: step.suggestedTarget?.name ?? step.preferredTarget?.name ?? null,
    destination: step.destination && Number.isFinite(step.destination.x) ? [round1(step.destination.x), round1(step.destination.y)] : null,
  }));
}

function judge(fixture, plan, board, first, baseline) {
  if (fixture.kind === "guard") {
    const changed = baseline && baseline[fixture.id] !== first;
    return { pass: !changed, failures: changed ? [`first step ${first} was ${baseline[fixture.id]}`] : [] };
  }
  return plan ? checkExpectations(plan, board, fixture.expectations) : { pass: false, failures: ["no plan"] };
}

function runPlan(restored, fixture, scoring, baseline) {
  const api = restored.fight.api;
  globalThis.__combaterPlanScoring = scoring;
  const started = performance.now();
  let built;
  let plans;
  try {
    built = api.candidates.buildCandidates(restored.context);
    plans = api.planner.buildTurnPlans(restored.context, built.candidates, { includeCoverage: false, approachCandidates: built.approachable });
  } finally {
    globalThis.__combaterPlanScoring = undefined;
  }
  const planMs = Math.round(performance.now() - started);
  const plan = plans[0] ?? null;
  const first = firstStep(plan);
  const board = boardSummary(restored.context, restored.self, plan, api.planState, "planState");
  const verdict = judge(fixture, plan, board, first, baseline);
  const out = { scoring, first, pass: Boolean(plan) && verdict.pass, failures: verdict.failures, steps: planSteps(plan), endSquare: board.actor.endSquare, planMs, statesExpanded: plan?.searchDiagnostics?.statesExpanded ?? null };
  // r12 measured the end square from the last destination only: keep that verdict for the r12 comparison.
  const legacyBoard = boardSummary(restored.context, restored.self, plan, api.planState, "legacy");
  if (legacyBoard.actor.endSquare.join() !== board.actor.endSquare.join()) {
    const legacy = judge(fixture, plan, legacyBoard, first, baseline);
    out.legacyEnd = { endSquare: legacyBoard.actor.endSquare, pass: Boolean(plan) && legacy.pass, failures: legacy.failures };
  }
  return { out, built };
}

// ---------------------------------------------------------------- one fixture

function errorSnapshot(fixture, message) {
  return { id: fixture.id, error: message, fidelity: { status: "unrestorable", notes: [`capture error: ${message}`], applied: [], gaps: [] } };
}

function cached0Items(actors, cache) {
  return Object.assign({}, ...actors.map((actor) => cache.get(actor.id)?.items ?? {}));
}

async function pickParty(fixture, candidateCache, refEntries, run0) {
  const names = canonicalPartyNames(partyNames(fixture));
  const entries = new Map(snapshotCreatures(fixture.state).map((entry) => [entry.name, entry]));
  const chosen = new Map();
  const notes = [];
  const mismatches = [];
  const missing = [];
  for (const name of names) {
    const actors = candidateActors(name);
    if (!actors.length) {
      missing.push(name);
      continue;
    }
    if (actors.length === 1 && name !== fixture.actor) {
      chosen.set(name, actors[0]);
      continue;
    }
    const views = actors.map((actor) => {
      let cached = candidateCache.get(actor.id);
      if (!cached) {
        const ctx = createContext({ budget: 250000 });
        run0.push(ctx);
        cached = { actor, view: resolvedView(actorView(actor, ctx), ctx.items), items: ctx.items, truncated: ctx.truncated };
        candidateCache.set(actor.id, cached);
      }
      return cached.view;
    });
    const pick = pickPartyActor((name !== fixture.actor ? refEntries.get(name) : null) ?? entries.get(name) ?? { name }, views, { items: cached0Items(actors, candidateCache) });
    const picked = pick?.view ? actors.find((actor) => actor.id === pick.view.id) : null;
    if (picked) chosen.set(name, picked);
    // Only the acting character's build decides the fixture; others note it.
    const list = (pick?.mismatches ?? []).map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry)));
    if (name === fixture.actor) mismatches.push(...list);
    else if (list.length) notes.push(`${name}: ${list.join("; ")}`);
    if (!picked) {
      if (name === fixture.actor) mismatches.push(`no party actor named ${name} matches the pilot's build`);
      else missing.push(name);
    }
  }
  return { chosen, mismatches, notes, missing, names };
}

async function captureFixture(fixture, run) {
  const gaps = [];
  const pick = await pickParty(fixture, run.candidateCache, run.refEntries, run.contexts);
  const actingMissing = pick.missing.includes(fixture.actor) || (fixture.side !== "npc" && !pick.chosen.has(fixture.actor));
  if (pick.missing.length) gaps.push(`party actor missing: ${pick.missing.join(", ")}`);
  if (actingMissing || fidelityStatus({ mismatches: pick.mismatches, gaps: [] }) === "unrestorable") {
    if (!run.keepUnrestorable) {
      const status = fidelityStatus({ mismatches: pick.mismatches, gaps: [...gaps, ...(actingMissing ? ["acting actor unrestorable"] : [])] });
      return { id: fixture.id, fidelity: { status: status === "restorable" ? "unrestorable" : status, notes: [...pick.mismatches, ...gaps, ...pick.notes], applied: [], gaps }, skipped: true };
    }
  }

  const party = partyRecord(pick.chosen); // before withActorSelection renames the others
  const collisions = createCollisionRecorder();
  let restored;
  let selectionProblems = [];
  try {
    const selection = pick.chosen.size ? await withActorSelection(pick.chosen, () => restoreBoard(fixture)) : { value: await restoreBoard(fixture), problems: [] };
    restored = selection.value;
    selectionProblems = selection.problems;
    if (!restored.context) {
      collisions.stop();
      return { id: fixture.id, fidelity: { status: "unrestorable", notes: [...restored.gaps, ...pick.mismatches], applied: [], gaps: restored.gaps }, skipped: true };
    }
    const used = new Set((restored.fight?.party ?? []).map((actor) => actor?.id));
    for (const [name, actor] of pick.chosen) {
      if (used.has(actor.id)) continue;
      const message = `party actor for ${name} differs from the pick (scene reused or override failed)`;
      if (name === fixture.actor) gaps.push(message);
      else pick.notes.push(message);
    }
    gaps.push(...restored.gaps, ...selectionProblems);

    const ctx = createContext({ items: run.items });
    run.contexts.push(ctx);
    const actorViews = new Map();
    const tokens = tokenViews(restored.fight, ctx, actorViews, run.actors);
    const self = restored.self;
    const actingActor = actorViews.get(self.actor);

    // Fidelity: the spent resources this fixture needs, computed on a resolved copy. The snapshot keeps the
    // prepared (unspent) view; the Node runner applies them again so they stay testable.
    let applied = [];
    if (actingActor) {
      const copy = structuredClone(resolvedView(actingActor, run.items));
      const spent = applySpentResources(copy, fixture.state, Number(fixture.round) || 1, { items: run.items }) ?? {};
      applied = spent.applied ?? [];
      gaps.push(...(spent.gaps ?? []));
    }
    const grid = gridView();
    if (grid.regions > 0) gaps.push(`scene has ${grid.regions} region(s): not captured`);
    for (const note of ctx.truncated) gaps.push(`serialization truncated at ${note}`);
    const status = fidelityStatus({ mismatches: pick.mismatches, gaps });

    // Oracle: the live plan for each scoring mode, with collision recording on.
    const byScoring = {};
    let digest = null;
    for (const scoring of run.scorings) {
      const { out, built } = runPlan(restored, fixture, scoring, run.baseline);
      byScoring[scoring] = out;
      if (!digest) digest = digestContext(restored.context, built);
    }
    collisions.stop();
    const primary = byScoring[run.scorings[0]];
    const sampled = collisions.result();
    const user = { id: game.user?.id ?? null, isGM: Boolean(game.user?.isGM), contextIsGM: restored.context.isGM ?? null };
    return {
      id: fixture.id,
      fidelity: { status, notes: [...pick.mismatches, ...pick.notes, ...gaps], applied, gaps, spentApplied: false },
      grid,
      scene: sceneView(),
      walls: wallViews(),
      user,
      targets: Array.from(game.user?.targets ?? [], (target) => target.id),
      combat: combatView(restored.fight.combat),
      tokens,
      party,
      actingTokenId: self.id,
      oracle: {
        ...primary,
        contextDigest: digest,
        digestHash: contentHash(JSON.stringify(digest)),
        ...sampled,
        byScoring,
      },
    };
  } finally {
    collisions.stop();
    globalThis.__combaterPlanScoring = undefined;
  }
}

// ---------------------------------------------------------------- the set

// options: { scorings = ["outcome", "legacy"], baseline (guard first-step map), codeRev, keepUnrestorable,
//            offset, limit, ids, onProgress, progressKey }
export async function captureFixtureSet(fixtures, options = {}) {
  const { scorings = ["outcome", "legacy"], baseline = null, codeRev = null, keepUnrestorable = false, offset = 0, limit = Infinity, ids = null, onProgress = null, dedupeActors = true } = options;
  const wanted = ids ? new Set(typeof ids === "string" ? ids.split(",") : ids) : null;
  const filtered = wanted ? fixtures.filter((fixture) => wanted.has(fixture.id)) : fixtures;
  // Same order as replay.js's runFixtureSet, so a fight's fixtures are neighbours and its scene is reused.
  const ordered = filtered.toSorted((a, b) => fightKey(a, partyNames(a)).localeCompare(fightKey(b, partyNames(b))));
  const chunk = ordered.slice(Math.max(0, offset), Math.max(0, offset) + (Number.isFinite(limit) ? limit : ordered.length));
  const started = Date.now();
  const items = {};
  // A party member is scored against its own pilot entry (state.me of a fixture where it acts), so every fixture of a
  // fight picks the same actor and a reused scene stays consistent.
  const refEntries = new Map();
  for (const fixture of fixtures) if (fixture.side !== "npc" && fixture.state?.me?.name && !refEntries.has(fixture.state.me.name)) refEntries.set(fixture.state.me.name, fixture.state.me);
  // Actor view subtrees by content hash: the same fight's fixtures repeat every unchanged part (node-replay reads both layouts).
  const actors = dedupeActors ? {} : null;
  const run = { items, actors, scorings, baseline, keepUnrestorable, candidateCache: new Map(), refEntries, contexts: [] };
  const i18nKeys = new Set();
  const stopI18n = installI18nRecorder(i18nKeys);
  const snapshots = [];
  const errors = [];
  const sizes = [];
  try {
    for (const [index, fixture] of chunk.entries()) {
      let snapshot;
      try {
        snapshot = await captureFixture(fixture, run);
      } catch (error) {
        snapshot = errorSnapshot(fixture, String(error?.stack ?? error).slice(0, 600));
        errors.push(`${fixture.id}: ${snapshot.error.split("\n")[0]}`);
      }
      snapshots.push(snapshot);
      sizes.push([fixture.id, attempt(() => JSON.stringify(snapshot).length, 0)]);
      onProgress?.(index + 1, chunk.length, fixture.id);
      globalThis.__captureProgress = { done: index + 1, total: chunk.length, id: fixture.id };
    }
  } finally {
    stopI18n();
  }
  const config = captureConfig();
  const meta = {
    version: SNAPSHOT_VERSION,
    capturedAt: new Date().toISOString(),
    codeRev: codeRev ?? game.modules.get("pf2e-combater")?.version ?? null,
    pf2eVersion: game.system?.version ?? null,
    foundryVersion: game.version ?? game.data?.version ?? null,
    settings: captureSettings(),
    pf2eSettings: plain(game.pf2e?.settings ?? null, 4, createContext({ budget: 20000 }), { getters: false }) ?? null,
    i18n: buildI18n(i18nKeys, config),
    config,
    modules: captureModules(),
    getters: Object.fromEntries(["actor", "item", "token", "other"].map((kind) => [kind, [...new Set(run.contexts.flatMap((entry) => [...entry.getters[kind]]))].toSorted()])),
    chunk: { offset, limit: Number.isFinite(limit) ? limit : null, total: ordered.length, returned: chunk.length, ids: chunk.map((fixture) => fixture.id) },
  };
  const byStatus = {};
  for (const snapshot of snapshots) byStatus[snapshot.fidelity.status] = (byStatus[snapshot.fidelity.status] ?? 0) + 1;
  const agree = snapshots.filter((snapshot) => snapshot.oracle).length;
  const summary = {
    requested: chunk.length,
    captured: agree,
    skipped: snapshots.filter((snapshot) => snapshot.skipped).length,
    errors,
    byStatus,
    seconds: Math.round((Date.now() - started) / 1000),
    itemsUnique: Object.keys(items).length,
    itemsBytes: attempt(() => JSON.stringify(items).length, 0),
    actorsUnique: actors ? Object.keys(actors).length : null,
    actorsBytes: actors ? attempt(() => JSON.stringify(actors).length, 0) : null,
    snapshotBytes: sizes.reduce((total, [, bytes]) => total + bytes, 0),
    biggest: sizes.toSorted((a, b) => b[1] - a[1]).slice(0, 5),
    collisions: snapshots.reduce((total, snapshot) => ({ queries: total.queries + (snapshot.oracle?.collisionStats?.queries ?? 0), sampled: total.sampled + (snapshot.oracle?.collisionStats?.sampled ?? 0) }), { queries: 0, sampled: 0 }),
  };
  return { version: SNAPSHOT_VERSION, meta, snapshots, items, ...(actors ? { actors } : {}), summary };
}

// ---------------------------------------------------------------- page entry

async function loadFixtures(origin) {
  const fixtures = await (await fetch(`${origin}/outcome-fixtures/fixtures.json`)).json();
  return Array.isArray(fixtures) ? fixtures : [...fixtures.worse, ...fixtures.guards];
}

// globalThis.__captureSnapshots({ subset: "worse"|"guards"|"all", ids, offset, limit, key, scorings, baseline, fixtures })
// Returns the number of fixtures in the chunk at once; the result lands in globalThis[key].
globalThis.__captureSnapshots = async ({ subset = "all", ids = null, offset = 0, limit = Infinity, key = "__capture", fixtures = null, baseline = null, scorings, codeRev = null, keepUnrestorable = false } = {}) => {
  const list = fixtures ?? await loadFixtures(location.origin);
  let noise = baseline;
  if (!noise) noise = await attempt(async () => (await (await fetch(`${location.origin}/outcome-fixtures/report-legacy-guards.json`)).json()).baseline, null);
  const pick = subset === "guards" ? list.filter((fixture) => fixture.kind !== "worse") : subset === "worse" ? list.filter((fixture) => fixture.kind === "worse") : list;
  globalThis[key] = null;
  globalThis[`${key}Progress`] = null;
  const options = { baseline: noise, codeRev, keepUnrestorable, offset, limit, ids, ...(scorings ? { scorings } : {}), onProgress: (done, total, id) => { globalThis[`${key}Progress`] = { done, total, id }; } };
  captureFixtureSet(pick, options).then((result) => { globalThis[key] = result; }, (error) => { globalThis[key] = { error: String(error?.stack ?? error) }; });
  const wanted = ids ? new Set(typeof ids === "string" ? ids.split(",") : ids) : null;
  const counted = wanted ? pick.filter((fixture) => wanted.has(fixture.id)).length : pick.length;
  return Math.max(0, Math.min(counted - Math.max(0, offset), Number.isFinite(limit) ? limit : Infinity));
};
