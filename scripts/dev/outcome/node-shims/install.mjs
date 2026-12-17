// Foundry/PF2e globals for one snapshot fixture: game, canvas (grid, walls, tokens), CONFIG, CONST,
// foundry.utils, Hooks, ui, fromUuid. installFixtureGlobals() puts them on globalThis and returns a
// restore() that puts the previous values back, so a replay in a shared process (the self-test) leaves
// nothing behind. Walls carry no checkCollision: the engine's own segment math decides collisions.
import { DEFAULT_GETTERS, ViewCollection, actorMemo, createMissCounter, hydrateActor, resolveActorView, viewForFidelity } from "./board.mjs";
import { wallSegmentsBlockLine, wallSegmentsBlockMovement } from "../../../rules/canvas-geometry.js";
import { GRID_DIAGONALS, createMeasurePath, footprintDistance } from "./geometry.mjs";
import { createI18n } from "./i18n.mjs";

export const GLOBAL_NAMES = ["game", "canvas", "CONFIG", "CONST", "foundry", "Hooks", "ui", "fromUuid", "fromUuidSync", "__combaterPlanScoring"];
export const REPLAY_USER_ID = "replay-user";

export const CONST_SHIM = Object.freeze({
  DOCUMENT_OWNERSHIP_LEVELS: Object.freeze({ INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 }),
  GRID_DIAGONALS,
  GRID_TYPES: Object.freeze({ GRIDLESS: 0, SQUARE: 1, HEXODDR: 2, HEXEVENR: 3, HEXODDQ: 4, HEXEVENQ: 5 }),
  TOKEN_DISPOSITIONS: Object.freeze({ SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 }),
});

function deepClone(value) {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

const getProperty = (object, path) => String(path).split(".").reduce((node, key) => node?.[key], object);
function setProperty(object, path, value) {
  const keys = String(path).split(".");
  const last = keys.pop();
  let node = object;
  for (const key of keys) node = node[key] ??= {};
  node[last] = value;
  return true;
}
function mergeObject(original, other = {}, { inplace = true } = {}) {
  const target = inplace ? original : deepClone(original);
  for (const [key, value] of Object.entries(other ?? {})) {
    if (value && typeof value === "object" && !Array.isArray(value) && target[key] && typeof target[key] === "object") mergeObject(target[key], value);
    else target[key] = value;
  }
  return target;
}
const escapeHTML = (text) => String(text ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

function settingsShim(values = {}) {
  return {
    get(scope, key) { return values[`${scope}.${key}`]; },
    set() { return Promise.resolve(); },
    register() {},
    registerMenu() {},
    settings: new Map(),
  };
}

function usersShim(list) {
  const users = new ViewCollection(list);
  return users;
}

// Placeholder canvas for importing engine modules before any fixture is installed (some read it at import).
// Returns a restore() that removes the placeholder again.
export function installImportGlobals() {
  if (globalThis.canvas !== undefined) return () => {};
  globalThis.canvas = { scene: { id: "scene", grid: { distance: 5, size: 100 } }, grid: { size: 100, distance: 5 }, tokens: { placeables: [] } };
  return () => { delete globalThis.canvas; };
}

// fixture: one snapshot fixture. snapshot: the whole snapshot (settings, i18n, config, items, getters).
// prepareActorView(view, token, itemsTable): optional hook given a copy of each token's ActorView (items as
// sha1 keys) before hydration; the runner applies FIDELITY's spent resources to the acting actor here.
// Captured getter names (meta.getters) unioned with the defaults; the capture may leave its lists empty.
export function snapshotGetters(snapshot) {
  const captured = snapshot.getters ?? snapshot.meta?.getters ?? {};
  return {
    actor: [...new Set([...DEFAULT_GETTERS.actor, ...(captured.actor ?? [])])],
    item: [...new Set([...DEFAULT_GETTERS.item, ...(captured.item ?? [])])],
  };
}

// useRecordedCollisions: answer collision queries the capture recorded from Foundry (see recordedCollisions).
export function buildBoard(snapshot, fixture, { strict = false, prepareActorView = null, useRecordedCollisions = true } = {}) {
  const misses = createMissCounter();
  const getters = snapshotGetters(snapshot);
  const table = snapshot.items ?? {};
  const gridSpec = { size: 100, distance: 5, diagonals: GRID_DIAGONALS.ALTERNATING_1, units: "ft", ...(fixture.grid ?? {}) };
  const size = Number(gridSpec.size) || 100;
  const measurePath = createMeasurePath({ size, distance: Number(gridSpec.distance) || 5, diagonals: gridSpec.diagonals });
  const sceneId = fixture.grid?.sceneId ?? fixture.scene?.id ?? "replay-scene";
  const scene = {
    id: sceneId,
    uuid: `Scene.${sceneId}`,
    name: fixture.scene?.name ?? "Replay",
    width: fixture.grid?.width ?? fixture.scene?.width,
    height: fixture.grid?.height ?? fixture.scene?.height,
    grid: { size, distance: Number(gridSpec.distance) || 5, units: gridSpec.units ?? "ft", type: 1, diagonals: gridSpec.diagonals },
    regions: new ViewCollection([]),
    flags: fixture.scene?.flags ?? {},
  };

  const placeables = [];
  const missingActors = [];
  const tokensFor = (actor) => placeables.filter((token) => token.actor === actor);
  for (const tokenView of fixture.tokens ?? []) {
    let actor = null;
    // The actor view is inline (first captures) or split into { __part: hash } keys of the shared snapshot.actors table.
    const actorView = resolveActorView(tokenView.actor, snapshot.actors);
    if (tokenView.actor && !actorView) missingActors.push(tokenView.name ?? tokenView.id);
    if (actorView) {
      // The hook gets a copy with spellcasting entries inline and items as hash keys; FIDELITY swaps the
      // items it changes for inline copies, so the hydrator takes both kinds of entry.
      let view = viewForFidelity(actorView, table);
      if (prepareActorView) view = prepareActorView(view, tokenView, table) ?? view;
      actor = hydrateActor(view, { table, getters, misses: strict ? misses : null, tokensFor });
    }
    const { actor: _actor, ...fields } = tokenView;
    const document = {
      ...fields,
      _id: tokenView.id,
      uuid: tokenView.uuid ?? `Scene.${sceneId}.Token.${tokenView.id}`,
      width: Number(tokenView.width ?? 1),
      height: Number(tokenView.height ?? 1),
      elevation: Number(tokenView.elevation ?? 0),
      hidden: tokenView.hidden === true,
      flags: tokenView.flags ?? {},
      actor,
      actorId: actor?.id ?? null,
      parent: scene,
    };
    document.getFlag = (scope, key) => document.flags?.[scope]?.[key];
    document.testUserPermission = (user, level) => actor?.testUserPermission?.(user, level) ?? Boolean(user?.isGM);
    const placeable = {
      id: tokenView.id,
      name: tokenView.name,
      document,
      actor,
      scene,
      get x() { return document.x; },
      get y() { return document.y; },
      get w() { return document.width * size; },
      get h() { return document.height * size; },
      get center() { return { x: document.x + (document.width * size) / 2, y: document.y + (document.height * size) / 2 }; },
      get bounds() { return { x: document.x, y: document.y, width: document.width * size, height: document.height * size }; },
      isVisible: tokenView.hidden !== true,
      controlled: false,
      distanceTo(other) { return footprintDistance(document, other?.document ?? other, { size, measurePath }); },
      setTarget() {},
    };
    document.object = placeable;
    placeables.push(placeable);
  }
  scene.tokens = new ViewCollection(placeables.map((token) => token.document));

  const byTokenId = new Map(placeables.map((token) => [token.id, token]));
  const combatSpec = fixture.combat ?? {};
  const combatants = (combatSpec.combatants ?? []).map((entry) => {
    const token = byTokenId.get(entry.tokenId) ?? null;
    return {
      ...entry,
      _id: entry.id,
      name: entry.name ?? token?.name,
      token: token?.document ?? null,
      tokenId: entry.tokenId,
      actor: token?.actor ?? null,
      actorId: token?.actor?.id ?? null,
      sceneId,
      hidden: entry.hidden === true,
      defeated: entry.defeated === true,
      flags: entry.flags ?? {},
    };
  });
  // The captured turn order (combat.turns: combatant ids) when there is one, else by initiative.
  const byCombatantId = new Map(combatants.map((entry) => [entry.id, entry]));
  const turns = Array.isArray(combatSpec.turns) && combatSpec.turns.every((id) => byCombatantId.has(id))
    ? combatSpec.turns.map((id) => byCombatantId.get(id))
    : combatants.map((entry, index) => ({ entry, index }))
      .toSorted((left, right) => (Number(right.entry.initiative) || 0) - (Number(left.entry.initiative) || 0) || left.index - right.index)
      .map(({ entry }) => entry);
  const turn = Number(combatSpec.turn) || 0;
  const combat = {
    id: combatSpec.id ?? "replay-combat",
    round: Number(combatSpec.round) || 1,
    turn,
    started: combatSpec.started !== false,
    combatants: new ViewCollection(combatants),
    turns,
    combatant: null,
    scene,
    flags: combatSpec.flags ?? {},
    _source: { scene: sceneId },
  };
  const acting = combatants.find((entry) => entry.tokenId === fixture.actingTokenId) ?? turns[turn] ?? null;
  combat.combatant = byCombatantId.get(combatSpec.combatantId) ?? turns[turn] ?? acting;
  for (const entry of combatants) entry.combat = entry.parent = combat;

  const collisions = recordedCollisions(useRecordedCollisions ? fixture.oracle?.collisions : null, useRecordedCollisions ? sceneCollisions(snapshot, fixture) : null);
  if (collisions.active) for (const token of placeables) token.checkCollision = (destination, options = {}) => collisions.answer(options.origin ?? token.center, destination, "move");
  return { misses, missingActors, scene, placeables, combat, combatants, acting, actingToken: byTokenId.get(fixture.actingTokenId) ?? acting?.token?.object ?? null, measurePath, grid: scene.grid, walls: fixture.walls ?? [], collisions };
}

const round2 = (value) => Math.round(Number(value) * 100) / 100;
export const collisionKey = (from, to, type) => `${round2(from?.x)},${round2(from?.y)}>${round2(to?.x)},${round2(to?.y)}|${type}`;

// Every fixture's recorded verdicts on the same scene and walls, unioned. reach.js caches movement collisions
// per scene across plans (keyed by token and segment, cleared only when the scene, walls or regions change), so
// in the browser a later fixture of a fight answers most queries from that cache and the capture records only
// its new ones. The fight's other fixtures hold the rest of the answers Foundry gave.
const sceneUnions = new WeakMap();
function sceneKeyOf(entry) {
  return `${entry?.grid?.sceneId ?? entry?.scene?.id ?? ""}|${JSON.stringify(entry?.walls ?? [])}`;
}
export function sceneCollisions(snapshot, fixture) {
  if (!snapshot || typeof snapshot !== "object") return null;
  let unions = sceneUnions.get(snapshot);
  if (!unions) {
    unions = new Map();
    for (const entry of snapshot.snapshots ?? []) {
      const recorded = entry?.oracle?.collisions;
      if (!recorded || typeof recorded !== "object") continue;
      const key = sceneKeyOf(entry);
      const union = unions.get(key) ?? {};
      for (const [query, verdict] of Object.entries(recorded)) if (!(query in union)) union[query] = verdict;
      unions.set(key, union);
    }
    sceneUnions.set(snapshot, unions);
  }
  return unions.get(sceneKeyOf(fixture)) ?? null;
}

// Foundry's recorded collision verdicts (capture keys "ax,ay>bx,by|move" for the token engine and
// "|wall:<type>" for the wall layer). A recorded query answers as Foundry did -- this fixture's record first,
// then the same scene's other fixtures (`fallback`, see sceneCollisions); the engine ORs that with its own
// segment math, as it does in the browser. An unrecorded query answers false, so the segment math alone
// decides. Each recorded answer the segment math disagrees with is counted.
export function recordedCollisions(sample, fallback = null) {
  const recorded = sample && typeof sample === "object" ? sample : {};
  const shared = fallback && typeof fallback === "object" ? fallback : {};
  const stats = { active: Object.keys(recorded).length > 0 || Object.keys(shared).length > 0, lookups: 0, hits: 0, sceneHits: 0, disagreements: 0, examples: [] };
  stats.answer = (from, to, type) => {
    stats.lookups += 1;
    const key = collisionKey(from, to, type);
    const own = key in recorded;
    if (!own && !(key in shared)) return false;
    stats.hits += 1;
    if (!own) stats.sceneHits += 1;
    const verdict = Boolean(own ? recorded[key] : shared[key]);
    const segments = type === "wall:sight" ? wallSegmentsBlockLine(from, to, {}) : wallSegmentsBlockMovement(from, to, {});
    if (segments !== verdict) {
      stats.disagreements += 1;
      if (stats.examples.length < 10) stats.examples.push(`${key}: foundry ${verdict}, segments ${segments}`);
    }
    return verdict;
  };
  return stats;
}

export function installFixtureGlobals(snapshot, fixture, board) {
  const previous = Object.fromEntries(GLOBAL_NAMES.map((name) => [name, Object.prototype.hasOwnProperty.call(globalThis, name) ? { value: globalThis[name] } : null]));
  const { scene, placeables, combat, measurePath, misses } = board;
  const size = scene.grid.size;
  const meta = (key) => snapshot.meta?.[key] ?? snapshot[key];
  // The capturing user's id, so actor ownership maps keyed by it still apply.
  const userId = fixture.user?.id ?? REPLAY_USER_ID;
  // No targets: replay.js restoreBoard releases the user's targets before readCombatContext, and the
  // snapshot's `targets` field is read after the oracle plan, so it is not the context's target set.
  const user = { id: userId, name: "Replay", isGM: fixture.user?.isGM === true, active: true, targets: new Set(), character: null };  const otherUsers = (meta("users") ?? []).filter((entry) => entry?.id !== userId).map((entry) => ({ ...entry }));
  class ElementalBlast {
    constructor(actor) {
      this.actor = actor;
      const configs = actorMemo(actor)?.elementalBlast;
      if (configs === undefined) misses.add("memo.elementalBlast");
      this.configs = structuredClone(configs ?? []);
    }
  }
  const actors = new ViewCollection([...new Set(placeables.map((token) => token.actor).filter(Boolean))]);

  globalThis.game = {
    ready: true,
    version: meta("foundryVersion") ?? "13",
    system: { id: meta("systemId") ?? "pf2e", version: meta("pf2eVersion") ?? null },
    user,
    users: usersShim([user, ...otherUsers]),
    combat,
    combats: new ViewCollection([combat]),
    actors,
    scenes: new ViewCollection([scene]),
    settings: settingsShim(meta("settings") ?? {}),
    modules: { get: (id) => (meta("modules")?.[id] ? { id, ...meta("modules")[id] } : undefined) },
    i18n: createI18n(meta("i18n") ?? {}),
    pf2e: { ...(meta("pf2e") ?? {}), ...(meta("pf2eSettings") ? { settings: meta("pf2eSettings") } : {}), ElementalBlast },
    packs: { get: () => undefined },
    messages: new ViewCollection([]),
  };
  globalThis.canvas = {
    ready: true,
    scene,
    grid: { size, sizeX: size, sizeY: size, distance: scene.grid.distance, units: scene.grid.units, type: 1, isSquare: true, isGridless: false, isHexagonal: false, diagonals: scene.grid.diagonals, measurePath },
    dimensions: {
      size,
      distance: scene.grid.distance,
      distancePixels: size / scene.grid.distance,
      ...(fixture.scene?.sceneRect ? { sceneRect: fixture.scene.sceneRect } : {}),
    },
    walls: {
      placeables: (fixture.walls ?? []).map((wall, index) => ({ id: wall.id ?? `w${index}`, document: { ...wall } })),
      ...(board.collisions?.active ? { checkCollision: (ray, options = {}) => board.collisions.answer(ray?.A, ray?.B, `wall:${options.type ?? "move"}`) } : {}),
    },
    tokens: {
      placeables,
      controlled: [],
      get: (id) => placeables.find((token) => token.id === id) ?? null,
      releaseAll() {},
      setTargets() {},
    },
    regions: { placeables: [] },
  };
  const config = meta("config") ?? {};
  globalThis.CONFIG = { ...config, PF2E: config.PF2E ?? {} };
  globalThis.CONST = CONST_SHIM;
  globalThis.foundry = { utils: { deepClone, escapeHTML, getProperty, setProperty, mergeObject, duplicate: deepClone } };
  globalThis.Hooks = { on: () => 0, once: () => 0, off() {}, call: () => true, callAll: () => true };
  globalThis.ui = { notifications: { info() {}, warn() {}, error() {}, notify() {} } };
  globalThis.fromUuid = async (uuid) => { throw new Error(`fromUuid is not available in the Node replay (${uuid})`); };
  globalThis.fromUuidSync = () => null;

  return function restore() {
    for (const [name, saved] of Object.entries(previous)) {
      if (saved) globalThis[name] = saved.value;
      else delete globalThis[name];
    }
  };
}
