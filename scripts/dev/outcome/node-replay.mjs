// Node fixture replay: plan captured pilot boards with the live readers, candidates, scoring and planner,
// with no Foundry server. Design: docs/superpowers/specs/2026-12-16-node-fixture-replay-design.md.
//
//   node scripts/dev/outcome/node-replay.mjs --set worse|guard|all [--snapshot path] [--fixtures path]
//        [--id <id>,...] [--class cleric] [--cluster <name>] [--clusters path] [--scoring legacy|outcome]
//        [--baseline r12-legacy.json] [--out r.json] [--strict] [--jobs 4] [--compare old.json] [--quiet]
//        [--guard-diff <dir> [--runs C:/tmp/player-pilot]]   (needs --compare; judge packets, see guard-diff.mjs)
//        [--weights w.json]   (planner weight overrides, engine/planner/weights.js keys; tune-weights.mjs's best.json)
//   node scripts/dev/outcome/node-replay.mjs --compare-only new.json old.json [--filter <regex>]
//
// Per fixture: install the shims, hydrate the views, apply FIDELITY's spent resources to the acting actor,
// run readCombatContext -> buildCandidates -> buildTurnPlans, fold the plan through plan-state for the
// end square, and check the fixture's expectations. The report keeps replay.js's shape, plus `fidelity`,
// `snapshotMisses` and the capture-time `oracle` comparison.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { buildBoard, installFixtureGlobals, installImportGlobals } from "./node-shims/install.mjs";
import { setWeights, weightDiff } from "../../engine/planner/weights.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULTS = Object.freeze({
  fixtures: "C:/tmp/fvtt-aura/Data/outcome-fixtures/fixtures.json",
  clusters: "C:/tmp/player-pilot/fixtures/clusters.json",
});

// ---- engine (imported once per isolate; the shims are swapped per fixture) ----
let engine = null;
export async function loadEngine() {
  if (engine) return engine;
  const restoreImportGlobals = installImportGlobals();
  const [context, candidates, planner, planState, expect, reach, geometry, settings, digest] = await Promise.all([
    import("../../state/combat-context.js"),
    import("../../engine/candidates.js"),
    import("../../engine/planner.js"),
    import("../../engine/plan-state.js"),
    import("./expect.js"),
    import("../../readers/action/reach.js"),
    import("../../rules/canvas-geometry.js"),
    import("../../settings.js"),
    import("./digest.js"),
  ]).finally(restoreImportGlobals);
  let fidelity = null;
  const fidelityPath = join(HERE, "fidelity.js");
  if (existsSync(fidelityPath)) {
    try {
      fidelity = await import(pathToFileURL(fidelityPath).href);
    } catch (error) {
      fidelity = { loadError: String(error?.message ?? error) };
    }
  }
  engine = {
    readCombatContext: context.readCombatContext,
    buildCandidates: candidates.buildCandidates,
    buildTurnPlans: planner.buildTurnPlans,
    createPlanState: planState.createPlanState,
    checkExpectations: expect.checkExpectations,
    flattenExpectations: expect.flattenExpectations,
    clearMovementCollisionCache: reach.clearMovementCollisionCache,
    invalidatePreparedWalls: geometry.invalidatePreparedWalls,
    wallSegmentsBlockMovement: geometry.wallSegmentsBlockMovement,
    wallSegmentsBlockLine: geometry.wallSegmentsBlockLine,
    clearSettingCache: settings.clearSettingCache,
    digestContext: digest.digestContext,
    diffDigests: digest.diffDigests,
    fidelity,
  };
  return engine;
}

// ---- inputs ----
export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

// One capture file: { version, meta, snapshots, items, actors, summary } (capture.js). Older or hand-built files
// may name the list `fixtures`, keep settings/i18n/config at the top level, and inline each token's actor view
// (no `actors` table): all read the same.
export function loadSnapshot(path) {
  const raw = readJson(path);
  if (raw?.error) throw new Error(`${path} holds a failed capture: ${String(raw.error).slice(0, 200)}`);
  const { snapshots, fixtures, items, actors, meta, ...top } = raw;
  return { ...top, meta: { ...top, ...(meta ?? {}) }, snapshots: snapshots ?? fixtures ?? [], items: items ?? {}, actors: actors ?? {} };
}

// Several capture chunks as one: snapshots concatenated, items and actors unioned (content-hash keys), meta
// from the first chunk with i18n strings and getter lists unioned.
export function mergeSnapshots(parts) {
  if (parts.length === 1) return parts[0];
  const [first, ...rest] = parts;
  const merged = { ...first, meta: { ...first.meta, i18n: { ...(first.meta.i18n ?? {}) } }, items: { ...first.items }, actors: { ...(first.actors ?? {}) }, snapshots: [...first.snapshots] };
  const getters = {};
  for (const part of parts) {
    for (const [kind, names] of Object.entries(part.meta.getters ?? {})) getters[kind] = [...new Set([...(getters[kind] ?? []), ...(names ?? [])])];
  }
  merged.meta.getters = getters;
  for (const part of rest) {
    Object.assign(merged.items, part.items);
    Object.assign(merged.actors, part.actors ?? {});
    Object.assign(merged.meta.i18n, part.meta.i18n ?? {});
    merged.snapshots.push(...part.snapshots);
  }
  return merged;
}

// A comma list of paths; a `*` in a file name globs that directory.
export function resolveSnapshotPaths(spec) {
  const out = [];
  for (const entry of String(spec).split(",").map((part) => part.trim()).filter(Boolean)) {
    if (!entry.includes("*")) {
      out.push(resolvePath(entry));
      continue;
    }
    const full = resolvePath(entry);
    const dir = dirname(full);
    const pattern = new RegExp(`^${basename(full).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");
    if (existsSync(dir)) out.push(...readdirSync(dir).filter((name) => pattern.test(name)).sort().map((name) => join(dir, name)));
  }
  return [...new Set(out)];
}

export function loadSnapshots(paths) {
  if (!paths.length) throw new Error("no snapshot files");
  return mergeSnapshots(paths.map(loadSnapshot));
}

// Default snapshot files for a set: <fixtures dir>/<set>*.snapshot.json (every chunk), or all of them for "all".
export function defaultSnapshotSpec(set, fixturesPath) {
  return join(dirname(fixturesPath), set && set !== "all" ? `${set}*.snapshot.json` : "*.snapshot.json");
}

export function fixtureClass(fixture) {
  if (fixture.side === "npc") return "npc";
  return String(fixture.state?.me?.class ?? "unknown").toLowerCase();
}

// set: worse|guard|all; ids: list; className: player class, or a clusters.json key; cluster: clusters.json key.
export function filterFixtures(fixtures, { set = "all", ids = null, className = null, cluster = null, clusters = null } = {}) {
  let out = fixtures;
  if (set && set !== "all") out = out.filter((fixture) => fixture.kind === set);
  if (ids?.length) {
    const wanted = new Set(ids);
    out = out.filter((fixture) => wanted.has(fixture.id));
  }
  const clusterIds = (name) => {
    const list = clusters?.[name];
    if (!Array.isArray(list)) throw new Error(`no cluster ${name} in clusters.json (have ${Object.keys(clusters ?? {}).join(", ")})`);
    return new Set(list);
  };
  if (className) {
    const wanted = String(className).toLowerCase();
    const inCluster = Array.isArray(clusters?.[wanted]) ? new Set(clusters[wanted]) : null;
    out = out.filter((fixture) => fixtureClass(fixture) === wanted || inCluster?.has(fixture.id));
  }
  if (cluster) {
    const members = clusterIds(cluster);
    out = out.filter((fixture) => members.has(fixture.id));
  }
  return out;
}

// ---- one fixture ----
export function firstStep(plan) {
  const step = plan?.steps?.[0];
  return step ? `${step.name}→${step.suggestedTarget?.name ?? step.preferredTarget?.name ?? ""}` : "";
}

const RANK = { restorable: 0, partial: 1, unrestorable: 2 };
function worstStatus(...statuses) {
  return statuses.filter((status) => status in RANK).reduce((worst, status) => (RANK[status] > RANK[worst] ? status : worst), "restorable");
}

function squareOf(document, size) {
  return [Math.round(Number(document.x) / size), Math.round(Number(document.y) / size)];
}

// The end square the planner's way: fold the steps through plan-state (destination, then the
// activity's attackCenter; a retreat to origin stays put).
export function planEndSquare(api, context, plan, selfDocument, size) {
  const state = api.createPlanState(context, { steps: plan?.steps ?? [] });
  if (!state?.positionChanged || !state.position) return squareOf(selfDocument, size);
  return [
    Math.round((state.position.x - (Number(selfDocument.width ?? 1) * size) / 2) / size),
    Math.round((state.position.y - (Number(selfDocument.height ?? 1) * size) / 2) / size),
  ];
}

// The plan's steps, small enough to keep in every report row: a later --guard-diff reads the old plan
// from the --compare report. `to`: the step's destination square (top-left, [column, row]).
export function compactSteps(plan, size, selfDocument = {}) {
  const half = (Number(selfDocument.width ?? 1) * size) / 2;
  return (plan?.steps ?? []).map((step) => {
    const out = { name: String(step?.name ?? step?.slug ?? "?") };
    const target = step?.suggestedTarget?.name ?? step?.preferredTarget?.name ?? null;
    if (target) out.target = target;
    // Chain Lightning, Weird, Electric Arc: the further creatures the same cast targets.
    const also = (Array.isArray(step?.extraTargets) ? step.extraTargets : []).map((entry) => entry?.name ?? entry?.id).filter(Boolean);
    if (also.length) out.alsoTargets = also;
    if (Number.isFinite(Number(step?.actionCost))) out.actions = Number(step.actionCost);
    const destination = step?.destination;
    if (size && Number.isFinite(Number(destination?.x)) && Number.isFinite(Number(destination?.y))) {
      out.to = [Math.round((Number(destination.x) - half) / size), Math.round((Number(destination.y) - half) / size)];
    }
    const caught = step?.placement?.enemies?.length ?? (Number(step?.activityProfile?.areaHitCount) || 0);
    if (caught) out.catches = caught;
    const friendly = step?.placement?.allies?.length ?? 0;
    if (friendly) out.catchesAllies = friendly;    return out;
  });
}

function boardSummary(api, context, board, plan) {
  const size = board.scene.grid.size;
  const self = board.actingToken.document;
  const entities = [...(context.battlefield?.enemies ?? []), ...(context.battlefield?.allies ?? [])];
  const creatures = board.placeables.filter((token) => token.document !== self && token.actor).map((token) => {
    const entity = entities.find((entry) => entry?.id === token.id);
    return {
      id: token.id,
      actorId: token.actor?.id ?? null,
      name: token.document.name,
      position: squareOf(token.document, size),
      size: Math.max(1, Math.round(Number(token.document.width) || 1)),
      reach: Number(entity?.meleeReach ?? entity?.reach ?? 5) || 5,
      side: token.document.disposition === self.disposition ? "ally" : "enemy",
    };
  });
  return { actor: { name: self.name, endSquare: planEndSquare(api, context, plan, self, size) }, creatures };
}

// fixture-expect.js's endsLoaded sees only `source: "strike"` shots. Flag a verdict whose last shot came
// from a composite or class action that fires a reload weapon, until the shared checker learns them.
function endsLoadedHole(plan, expectations, flatten = (list) => list ?? []) {
  if (!flatten(expectations).some((entry) => entry?.kind === "endsLoaded")) return null;
  const steps = plan?.steps ?? [];
  const firesGun = (step) => {
    const profile = step?.activityProfile ?? {};
    if (step?.source === "strike" || !(profile.includesStrike === true || step?.role === "mobility-attack")) return false;
    const item = step?.weapon ?? step?.item ?? step?.strike?.item ?? null;
    const traits = [...(item?.system?.traits?.value ?? []), ...(step?.traits ?? [])].map((trait) => String(trait?.name ?? trait).toLowerCase());
    return traits.includes("firearm") || Number(item?.system?.reload?.value ?? step?.reload) > 0 || profile.firearm === true;
  };
  const lastHidden = steps.findLastIndex(firesGun);
  const lastReload = steps.findLastIndex((step) => /reload/.test(String(step?.slug ?? "").toLowerCase()) || step?.isReload === true);
  return lastHidden >= 0 && lastHidden > lastReload ? `endsLoaded: last shot is ${steps[lastHidden].name} (not a strike step; checker blind)` : null;
}

function parsePoint(text) {
  const [x, y] = String(text).split(",").map(Number);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

// oracle.collisions ({ "ax,ay>bx,by|move" | "...|wall:<type>": Foundry's verdict }) rechecked with the
// segment math alone: how often the two engines agree on the whole recorded sample.
function collisionAgreement(api, collisions) {
  const entries = Object.entries(collisions ?? {});
  if (!entries.length) return null;
  let agree = 0;
  const disagreements = [];
  for (const [key, recorded] of entries) {
    const [path, type = "move"] = key.split("|");
    const [from, to] = path.split(">").map(parsePoint);
    if (!from || !to) continue;
    const ours = type === "wall:sight" ? api.wallSegmentsBlockLine(from, to, {}) : api.wallSegmentsBlockMovement(from, to, {});
    if (ours === Boolean(recorded)) agree += 1;
    else disagreements.push(`${key}: foundry ${Boolean(recorded)}, segments ${ours}`);
  }
  return { checked: agree + disagreements.length, agree, disagreements: disagreements.slice(0, 20) };
}

// The browser's plan for this scoring mode (capture keeps one per mode under byScoring).
export function oracleFor(snapFixture, scoring) {
  const oracle = snapFixture?.oracle;
  if (!oracle) return null;
  return oracle.byScoring?.[scoring] ?? (oracle.scoring === undefined || oracle.scoring === scoring ? oracle : null);
}

// snapFixture: the snapshot's fixture; fixture: the fixtures.json record (expectations, state, kind).
// spent: false skips FIDELITY's applySpentResources (stage-1 parity: the oracle was planned unspent).
// recordedCollisions: false leaves every collision to the segment math.
export async function replayFixture(snapFixture, fixture, { snapshot = {}, scoring = "legacy", strict = false, spent = true, recordedCollisions = true, keepBuilt = false, inspect = null } = {}) {
  const options = { keepBuilt, inspect };
  const api = await loadEngine();
  const notes = [...(snapFixture?.fidelity?.notes ?? [])];
  const out = { plan: null, board: null, planMs: null, statesExpanded: null, gaps: [], fidelity: { status: snapFixture?.fidelity?.status ?? "restorable", notes, applied: [], gaps: [], spentApplied: false }, snapshotMisses: {}, context: null, digest: null };
  if (!snapFixture) {
    out.fidelity.status = "unrestorable";
    out.gaps.push("no snapshot for this fixture");
    return out;
  }
  if (snapFixture.skipped || snapFixture.error || !Array.isArray(snapFixture.tokens) || out.fidelity.status === "unrestorable") {
    out.fidelity.status = "unrestorable";
    out.gaps.push(...(notes.length ? notes : [snapFixture.error ?? "skipped by the capture"]));
    return out;
  }

  const fidelity = api.fidelity;
  const prepareActorView = (view, token, items) => {
    if (!spent || token.id !== snapFixture.actingTokenId) return view;
    if (typeof fidelity?.applySpentResources !== "function") {
      out.fidelity.gaps.push(fidelity?.loadError ? `fidelity.js failed to load: ${fidelity.loadError}` : "fidelity.js unavailable: spent resources not applied");
      return view;
    }
    const result = fidelity.applySpentResources(view, fixture?.state ?? {}, Number(fixture?.round ?? snapFixture.combat?.round) || 1, { items });
    out.fidelity.applied.push(...(result?.applied ?? []));
    out.fidelity.gaps.push(...(result?.gaps ?? []));
    out.fidelity.spentApplied = true;
    return result?.view ?? view;
  };

  const board = buildBoard(snapshot, snapFixture, { strict, prepareActorView, useRecordedCollisions: recordedCollisions });
  const restore = installFixtureGlobals(snapshot, snapFixture, board);
  try {
    api.clearMovementCollisionCache();
    api.invalidatePreparedWalls();
    api.clearSettingCache?.();
    if (board.missingActors?.length) {
      out.gaps.push(`actor view parts missing from the snapshot's actors table: ${board.missingActors.join(", ")}`);
      out.fidelity.status = "unrestorable";
      return out;
    }
    if (!board.acting || !board.actingToken) {
      out.gaps.push(`acting token missing: ${snapFixture.actingTokenId}`);
      out.fidelity.status = "unrestorable";
      return out;
    }
    const base = api.readCombatContext("manual", { combat: board.combat, combatant: board.acting });
    if (!base) {
      out.gaps.push("readCombatContext returned null");
      return out;
    }
    const context = board.actingToken.actor?.type === "character" ? { ...base, isGM: false } : base;
    globalThis.__combaterPlanScoring = scoring;
    let built;
    let plans;
    const started = performance.now();
    try {
      built = api.buildCandidates(context);
      plans = api.buildTurnPlans(context, built.candidates, { includeCoverage: false, approachCandidates: built.approachable });
    } finally {
      globalThis.__combaterPlanScoring = undefined;
    }
    out.planMs = Math.round(performance.now() - started);
    out.plan = plans[0] ?? null;
    out.statesExpanded = out.plan?.searchDiagnostics?.statesExpanded ?? null;
    out.board = boardSummary(api, context, board, out.plan);
    out.steps = compactSteps(out.plan, board.scene.grid.size, board.actingToken.document);
    out.digest = api.digestContext(context, built);
    if (options.keepBuilt) out.built = built;
    // Debug hook: runs with the fixture's globals still installed.
    if (typeof options.inspect === "function") out.inspected = await options.inspect({ context, built, plans, board, api });
    out.context = {
      enemies: (context.battlefield?.enemies ?? []).map((entry) => `${entry.name}@${entry.distance}`),
      candidates: built.candidates.map((candidate) => candidate.name),
      approachable: (built.approachable ?? []).map((candidate) => candidate.name),
    };
    out.collisions = collisionAgreement(api, snapFixture.oracle?.collisions);
    if (board.collisions?.active) {
      const { lookups, hits, disagreements, examples } = board.collisions;
      out.collisionAnswers = { lookups, recorded: hits, disagreements, examples };
    }
  } finally {
    out.snapshotMisses = { ...board.misses.counts };
    if (options.keepBuilt) out.snapshotMissExamples = structuredClone(board.misses.examples ?? {});
    restore();
  }
  const runtimeStatus = typeof fidelity?.fidelityStatus === "function"
    ? fidelity.fidelityStatus({ mismatches: [], gaps: out.fidelity.gaps })
    : (out.fidelity.gaps.length ? "partial" : "restorable");
  // Capture's "spent resources before this round unknown" (replay.js cannot restore them in the browser) is
  // superseded once spent mode applied them from state.me: re-derive the capture status without it.
  // Under --no-spent the board is the unspent one, so the gap stands.
  if (out.fidelity.spentApplied && out.fidelity.status === "partial" && typeof fidelity?.fidelityStatus === "function") {
    out.fidelity.status = fidelity.fidelityStatus({ mismatches: [], gaps: (snapFixture.fidelity?.gaps ?? notes).filter((gap) => !SPENT_UNKNOWN.test(String(gap))) });
  }
  out.fidelity.captureStatus = out.fidelity.status;
  out.fidelity.status = worstStatus(out.fidelity.status, runtimeStatus);
  out.gaps.push(...out.fidelity.gaps);
  return out;
}

const SPENT_UNKNOWN = /^spent resources before this round unknown$/;

// Replay + check one fixture into a report row (replay.js's row shape plus fidelity, misses and oracle).
export async function resultFor(snapFixture, fixture, options = {}) {
  let replay;
  try {
    replay = await replayFixture(snapFixture, fixture, options);
  } catch (error) {
    replay = { plan: null, gaps: [`error: ${String(error?.stack ?? error).split("\n").slice(0, 3).join(" | ")}`], fidelity: { status: "partial", notes: [], applied: [], gaps: [] }, snapshotMisses: {} };
  }
  const api = await loadEngine();
  const first = firstStep(replay.plan);
  const unrestorable = replay.fidelity?.status === "unrestorable" || !replay.plan;
  // A guard passes when it keeps the guard baseline's first step (replay.js; the baseline is the guard-noise
  // run report-legacy-guards.json that capture and r12 both used). Without a baseline entry it passes unchecked.
  const baseline = options.baseline && fixture.id in options.baseline ? options.baseline : null;
  const check = fixture.kind === "guard"
    ? { pass: baseline ? baseline[fixture.id] === first : true, failures: baseline && baseline[fixture.id] !== first ? [`first step ${first} was ${baseline[fixture.id]}`] : [] }
    : replay.plan ? api.checkExpectations(replay.plan, replay.board, fixture.expectations) : { pass: false, failures: ["no plan"] };
  const pass = !unrestorable && check.pass;
  const browser = oracleFor(snapFixture, options.scoring ?? "legacy");
  const digestOracle = snapFixture?.oracle?.contextDigest ?? null;
  const oracle = snapFixture?.oracle
    ? {
      scoring: browser ? (options.scoring ?? "legacy") : null,
      first: browser?.first ?? null,
      pass: browser?.pass ?? null,
      sameFirst: browser?.first === undefined ? null : browser.first === first,
      // An unchecked guard: capture failed it for the missing baseline id, so its pass says nothing.
      samePass: browser?.pass === undefined || (fixture.kind === "guard" && !baseline) ? null : browser.pass === pass,
      endSquare: browser?.endSquare ?? null,
      sameEnd: Array.isArray(browser?.endSquare) && replay.board ? browser.endSquare.join() === replay.board.actor.endSquare.join() : null,
      digestDiff: digestOracle && replay.digest ? api.diffDigests(replay.digest, digestOracle) : null,
      collisions: replay.collisions ?? null,
      collisionAnswers: replay.collisionAnswers ?? null,
    }
    : null;
  const hole = replay.plan ? endsLoadedHole(replay.plan, fixture.expectations, api.flattenExpectations) : null;
  // Captures from 2026-12-16 record, per party name, the actor they chose and the one replay.js would take.
  const partyEntry = snapFixture?.party?.[fixture.actor] ?? null;
  const buildCorrected = partyEntry ? Boolean(partyEntry.chosen && partyEntry.replayDefault && partyEntry.chosen !== partyEntry.replayDefault) : null;
  return {
    id: fixture.id,
    kind: fixture.kind,
    side: fixture.side,
    bucket: fixture.bucket ?? "other",
    class: fixtureClass(fixture),
    pass,
    failures: check.failures,
    gaps: replay.gaps ?? [],
    unrestorable,
    first,
    // Compact plan and board for --guard-diff packets (the full plan stays behind keepPlan).
    steps: replay.steps ?? [],
    provoked: Number(replay.plan?.danger?.provoked ?? 0) || 0,
    board: replay.board ?? null,
    planMs: replay.planMs ?? null,
    statesExpanded: replay.statesExpanded ?? null,
    fidelity: replay.fidelity,
    snapshotMisses: replay.snapshotMisses ?? {},
    oracle,
    buildCorrected,
    ...(fixture.kind === "guard" && !baseline ? { guardUnchecked: true } : {}),
    ...(hole ? { checkerHole: hole } : {}),
    ...(options.keepPlan ? { plan: replay.plan, board: replay.board, context: replay.context, digest: replay.digest } : {}),
  };
}

// ---- a set ----
function tally(results, keyOf) {
  const out = {};
  for (const result of results) {
    const key = keyOf(result);
    out[key] ??= { pass: 0, total: 0, partial: 0 };
    out[key].total += 1;
    if (result.pass) out[key].pass += 1;
    if (result.fidelity?.status === "partial") out[key].partial += 1;
  }
  return out;
}

export function summarize(results, { scoring = "legacy", seconds = null, guardBaseline = null } = {}) {
  const scored = results.filter((result) => result.kind === "worse" && !result.unrestorable);
  const guards = results.filter((result) => result.kind === "guard" && !result.unrestorable);
  const withOracle = results.filter((result) => result.oracle && result.oracle.sameFirst !== null);
  const collisions = results.map((result) => result.oracle?.collisions).filter(Boolean);
  const missTotals = {};
  for (const result of results) for (const [key, count] of Object.entries(result.snapshotMisses ?? {})) missTotals[key] = (missTotals[key] ?? 0) + count;
  return {
    scoring,
    seconds,
    passRate: scored.length ? scored.filter((result) => result.pass).length / scored.length : 0,
    byBucket: tally(scored, (result) => result.bucket),
    bySide: tally(scored, (result) => result.side),
    byClass: tally(scored, (result) => result.class),
    // Guards are scored apart: pass = kept the guard baseline's first step.
    guards: {
      baseline: guardBaseline,
      total: guards.length,
      kept: guards.filter((result) => result.pass && !result.guardUnchecked).length,
      unchecked: guards.filter((result) => result.guardUnchecked).length,
      bySide: tally(guards, (result) => result.side),
      byClass: tally(guards, (result) => result.class),
    },
    guardRegressions: results.filter((result) => result.kind === "guard" && !result.pass && !result.unrestorable).map((result) => `${result.id}: ${result.failures[0] ?? ""}`),
    unrestorable: results.filter((result) => result.unrestorable).map((result) => `${result.id}: ${result.gaps.at(-1) ?? ""}`),
    partialRestores: results.filter((result) => !result.unrestorable && (result.fidelity?.status === "partial" || result.gaps.length)).length,
    fidelity: tally(results, (result) => result.fidelity?.status ?? "restorable"),
    oracle: withOracle.length
      ? {
        fixtures: withOracle.length,
        sameFirst: withOracle.filter((result) => result.oracle.sameFirst).length,
        samePass: withOracle.filter((result) => result.oracle.samePass).length,
        passComparable: withOracle.filter((result) => result.oracle.samePass !== null).length,
        sameEnd: withOracle.filter((result) => result.oracle.sameEnd).length,
        digestDiffers: withOracle.filter((result) => result.oracle.digestDiff?.length).length,
        collisionsChecked: collisions.reduce((sum, entry) => sum + entry.checked, 0),
        collisionsAgree: collisions.reduce((sum, entry) => sum + entry.agree, 0),
        recordedAnswers: results.reduce((sum, result) => sum + (result.oracle?.collisionAnswers?.recorded ?? 0), 0),
        answerDisagreements: results.reduce((sum, result) => sum + (result.oracle?.collisionAnswers?.disagreements ?? 0), 0),
      }
      : null,
    snapshotMisses: missTotals,
    checkerHoles: results.filter((result) => result.checkerHole).map((result) => `${result.id}: ${result.checkerHole}`),
    baseline: Object.fromEntries(results.map((result) => [result.id, result.first])),
    results,
  };
}

function shard(list, count) {
  const shards = Array.from({ length: count }, () => []);
  list.forEach((entry, index) => shards[index % count].push(entry));
  return shards.filter((entry) => entry.length);
}

// fixtures: fixtures.json records. Either `snapshot` (loaded, in-process) or `snapshotPaths` (needed for --jobs > 1:
// each worker loads and merges the files itself). Options pass through to replayFixture.
// weights: planner weight overrides (planner/weights.js keys), on for this run in every worker.
export async function runFixtureSet(fixtures, { snapshot = null, snapshotPaths = null, scoring = "legacy", baseline = null, baselineSource = null, strict = false, spent = true, recordedCollisions = true, jobs = 1, onProgress = null, weights = null } = {}) {
  const started = Date.now();
  const options = { scoring, baseline, strict, spent, recordedCollisions };
  let results;
  if (jobs > 1 && fixtures.length > 1) {
    if (!snapshotPaths?.length) throw new Error("--jobs > 1 needs snapshot file paths");
    const parts = await Promise.all(shard(fixtures, jobs).map((part) => new Promise((resolveShard, reject) => {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { snapshotPaths, fixtures: part, options, weights } });
      const rows = [];
      worker.on("message", (message) => {
        if (message?.row) {
          rows.push(message.row);
          onProgress?.(message.row);
        }
      });
      worker.on("error", reject);
      worker.on("exit", (code) => (code === 0 ? resolveShard(rows) : reject(new Error(`replay worker exited ${code}`))));
    })));
    const byId = new Map(parts.flat().map((row) => [row.id, row]));
    results = fixtures.map((fixture) => byId.get(fixture.id)).filter(Boolean);
  } else {
    const snap = snapshot ?? loadSnapshots(snapshotPaths ?? []);
    const byId = new Map(snap.snapshots.map((entry) => [entry.id, entry]));
    results = [];
    setWeights(weights);
    try {
      for (const fixture of fixtures) {
        const row = await resultFor(byId.get(fixture.id) ?? null, fixture, { snapshot: snap, ...options });
        results.push(row);
        onProgress?.(row);
      }
    } finally {
      setWeights(null);
    }
  }
  return summarize(results, { scoring, seconds: Math.round((Date.now() - started) / 100) / 10, guardBaseline: baseline ? (baselineSource ?? "given") : null });
}

// ---- compare (port of scratchpad cmp.cjs, plus guard first-step changes) ----
export function compareReports(next, previous, { filter = null } = {}) {
  const rows = (report) => report?.results ?? report ?? [];
  const before = new Map(rows(previous).map((row) => [row.id, row]));
  const pattern = new RegExp(filter ?? ".");
  const out = { newPass: 0, oldPass: 0, byKind: {}, fixed: [], broke: [], guardFirstChanges: [], failures: {} };
  for (const row of rows(next)) {
    if (!pattern.test(row.id)) continue;
    const old = before.get(row.id);
    const kind = (out.byKind[row.kind ?? "other"] ??= { total: 0, newPass: 0, oldPass: 0, fixed: 0, broke: 0 });
    kind.total += 1;
    if (row.pass) {
      out.newPass += 1;
      kind.newPass += 1;
    }
    if (old?.pass) {
      out.oldPass += 1;
      kind.oldPass += 1;
    }
    if (row.pass && old && !old.pass) {
      out.fixed.push(row.id);
      kind.fixed += 1;
    }
    if (!row.pass && old?.pass) {
      out.broke.push(`${row.id} :: ${(row.failures ?? []).join("; ")}`);
      kind.broke += 1;
    }
    if (row.kind === "guard" && old && old.first !== row.first) {
      // build-corrected: the capture chose another actor than replay.js's name lookup (r12) used. oracle agrees:
      // Foundry planned the same first step on the captured board, so the change is the board's, not Node's.
      const tag = row.buildCorrected === true ? " [build-corrected]" : row.oracle?.sameFirst === true ? " [oracle agrees]" : "";
      out.guardFirstChanges.push(`${row.id}: ${old.first} -> ${row.first}${tag}`);
    }
    if (!row.pass) for (const failure of row.failures ?? []) out.failures[failure] = (out.failures[failure] ?? 0) + 1;
  }
  return out;
}

export function formatComparison(comparison) {
  const topFailures = Object.entries(comparison.failures).sort((left, right) => right[1] - left[1]).slice(0, 25);
  const kinds = Object.entries(comparison.byKind ?? {}).map(([kind, value]) => `${kind}: new ${value.newPass}/${value.total} old ${value.oldPass}, fixed ${value.fixed}, broke ${value.broke}`);
  return [
    `new ${comparison.newPass} old ${comparison.oldPass}`,
    ...kinds,
    `fixed ${comparison.fixed.length}${comparison.fixed.length ? `\n  ${comparison.fixed.slice(0, 20).join("\n  ")}` : ""}`,
    `broke ${comparison.broke.length}${comparison.broke.length ? `\n  ${comparison.broke.join("\n  ")}` : ""}`,
    `guard first-step changes ${comparison.guardFirstChanges.length}${comparison.guardFirstChanges.length ? `\n  ${comparison.guardFirstChanges.join("\n  ")}` : ""}`,
    ...topFailures.map(([failure, count]) => `${count} ${failure}`),
  ].join("\n");
}

const rate = ({ pass, total, partial }) => `${pass}/${total}${partial ? ` (${partial} partial)` : ""}`;
export function formatSummary(report) {
  const tallyLine = (label, table) => `${label}: ${Object.entries(table).map(([key, value]) => `${key} ${rate(value)}`).join(", ")}`;
  const worseCount = report.results.filter((row) => row.kind === "worse").length;
  const guards = report.guards ?? { total: 0 };
  const lines = [`scoring ${report.scoring}, ${report.results.length} fixtures in ${report.seconds}s`];
  if (worseCount) {
    lines.push(`worse: pass rate ${(report.passRate * 100).toFixed(1)}% of ${Object.values(report.bySide).reduce((sum, value) => sum + value.total, 0)} scored`);
    lines.push(`  ${tallyLine("by side", report.bySide)}`, `  ${tallyLine("by class", report.byClass)}`);
  }
  if (guards.total) {
    lines.push(guards.baseline
      ? `guards: kept first step ${guards.kept}/${guards.total - (guards.unchecked ?? 0)} (baseline ${guards.baseline})${guards.unchecked ? `, ${guards.unchecked} unchecked (not in the baseline)` : ""}`
      : `guards: ${guards.total} unchecked (no guard baseline: pass --baseline report-legacy-guards.json)`);
    if (guards.baseline) lines.push(`  ${tallyLine("by side", guards.bySide)}`, `  ${tallyLine("by class", guards.byClass)}`);
  }
  lines.push(
    `fidelity: ${Object.entries(report.fidelity).map(([key, value]) => `${key} ${value.total}`).join(", ")}`,
    `guard regressions ${report.guardRegressions.length}, unrestorable ${report.unrestorable.length}, partial ${report.partialRestores}`,
  );
  const oracle = report.oracle;
  if (oracle) {
    lines.push(`oracle (${oracle.fixtures}): same first ${oracle.sameFirst}, same pass ${oracle.samePass}/${oracle.passComparable ?? oracle.fixtures}, same end ${oracle.sameEnd}, digest differs ${oracle.digestDiffers}`);
    lines.push(`collisions: segment math agrees on ${oracle.collisionsAgree}/${oracle.collisionsChecked} recorded; ${oracle.recordedAnswers} answered from the record, ${oracle.answerDisagreements} of them overriding the segment math`);
  }
  const misses = Object.entries(report.snapshotMisses);
  if (misses.length) lines.push(`snapshot misses: ${misses.sort((left, right) => right[1] - left[1]).map(([key, count]) => `${key}×${count}`).join(", ")}`);
  if (report.checkerHoles.length) lines.push(`endsLoaded checker holes ${report.checkerHoles.length}`);
  return lines.join("\n");
}

// ---- CLI ----
export function parseArgs(argv) {
  const args = { set: "all", jobs: 1, scoring: "legacy", strict: false, quiet: false, spent: true, recordedCollisions: true, onlyCaptured: true };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = () => argv[(index += 1)];
    if (flag === "--set") args.set = next();
    else if (flag === "--snapshot") args.snapshot = next();
    else if (flag === "--fixtures") args.fixtures = next();
    else if (flag === "--id") args.ids = next().split(",").map((id) => id.trim()).filter(Boolean);
    else if (flag === "--class") args.className = next();
    else if (flag === "--cluster") args.cluster = next();
    else if (flag === "--clusters") args.clusters = next();
    else if (flag === "--scoring") args.scoring = next();
    else if (flag === "--baseline") args.baseline = next();
    else if (flag === "--out") args.out = next();
    else if (flag === "--strict") args.strict = true;
    else if (flag === "--jobs") args.jobs = Math.max(1, Number(next()) || 1);
    else if (flag === "--compare") args.compare = next();
    else if (flag === "--compare-only") args.compareOnly = [next(), next()];
    else if (flag === "--filter") args.filter = next();
    else if (flag === "--no-spent") args.spent = false;
    else if (flag === "--segments-only") args.recordedCollisions = false;
    else if (flag === "--include-uncaptured") args.onlyCaptured = false;
    else if (flag === "--guard-diff") args.guardDiff = next();
    else if (flag === "--runs") args.runs = next();
    else if (flag === "--weights") args.weights = next();
    else if (flag === "--quiet") args.quiet = true;
    else throw new Error(`unknown flag ${flag}`);
  }
  return args;
}

// A --weights file: { "weights": { key: value } } (tune-weights.mjs's best.json) or the bare map.
// setWeights refuses unknown keys, so a typo fails the run instead of tuning nothing.
export function readWeightsFile(path) {
  const raw = readJson(path);
  const weights = raw && typeof raw.weights === "object" && !Array.isArray(raw.weights) ? raw.weights : raw;
  setWeights(weights);
  setWeights(null);
  return weights;
}

function baselineMap(path) {
  const report = readJson(path);
  if (report.baseline) return report.baseline;
  return Object.fromEntries((report.results ?? report).map((row) => [row.id, row.first]));
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.compareOnly) {
    console.log(formatComparison(compareReports(readJson(args.compareOnly[0]), readJson(args.compareOnly[1]), { filter: args.filter })));
    return;
  }
  // The old plans' steps come from the --compare report (the baseline map keeps first steps only).
  if (args.guardDiff && !args.compare) throw new Error("--guard-diff needs --compare <old result>: the old plans' steps come from it");
  const fixturesPath = resolvePath(args.fixtures ?? DEFAULTS.fixtures);
  const clustersPath = args.clusters ?? DEFAULTS.clusters;
  const clusters = (args.className || args.cluster) && existsSync(clustersPath) ? readJson(clustersPath) : null;
  let fixtures = filterFixtures(readJson(fixturesPath), { set: args.set, ids: args.ids, className: args.className, cluster: args.cluster, clusters });
  const snapshotPaths = resolveSnapshotPaths(args.snapshot ?? defaultSnapshotSpec(args.set, fixturesPath));
  if (!snapshotPaths.length) throw new Error(`no snapshot files match ${args.snapshot ?? defaultSnapshotSpec(args.set, fixturesPath)}`);
  const snapshot = loadSnapshots(snapshotPaths);
  if (args.onlyCaptured) {
    const captured = new Set(snapshot.snapshots.map((entry) => entry.id));
    const before = fixtures.length;
    fixtures = fixtures.filter((fixture) => captured.has(fixture.id));
    if (fixtures.length < before) process.stderr.write(`${before - fixtures.length} matching fixtures have no snapshot in ${snapshotPaths.length} file(s): left out (--include-uncaptured keeps them as unrestorable)\n`);
  }
  if (!fixtures.length) throw new Error("no fixtures match the filters");
  // Guards pass by keeping the guard-noise baseline's first step, as in capture's oracle and r12. Default to
  // report-legacy-guards.json next to fixtures.json when guards are in the run and no --baseline is given.
  let baselinePath = args.baseline ?? null;
  if (!baselinePath && fixtures.some((fixture) => fixture.kind === "guard")) {
    const fallback = join(dirname(fixturesPath), "report-legacy-guards.json");
    if (existsSync(fallback)) baselinePath = fallback;
    else process.stderr.write(`guards in the run but no --baseline and no ${fallback}: guards pass unchecked\n`);
  }
  const weights = args.weights ? readWeightsFile(args.weights) : null;
  if (weights) process.stderr.write(`planner weights from ${args.weights}: ${JSON.stringify(weightDiff(weights))}\n`);
  let done = 0;
  const report = await runFixtureSet(fixtures, {
    weights,
    snapshot: args.jobs > 1 ? null : snapshot,
    snapshotPaths,
    scoring: args.scoring,
    baseline: baselinePath ? baselineMap(baselinePath) : null,
    baselineSource: baselinePath ? basename(baselinePath) : null,
    strict: args.strict,
    spent: args.spent,
    recordedCollisions: args.recordedCollisions,
    jobs: args.jobs,
    onProgress: args.quiet ? null : (row) => {
      done += 1;
      process.stderr.write(`\r${done}/${fixtures.length} ${row.pass ? "pass" : "FAIL"} ${row.id}`.padEnd(100).slice(0, 100));
    },
  });
  report.snapshotFiles = snapshotPaths;
  report.options = { set: args.set, spent: args.spent, recordedCollisions: args.recordedCollisions, strict: args.strict, ...(weights ? { weights: weightDiff(weights) } : {}) };
  if (!args.quiet) process.stderr.write("\n");
  if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1));
  console.log(formatSummary(report));
  const previous = args.compare ? readJson(args.compare) : null;
  if (previous) console.log(`\ncompare with ${args.compare}:\n${formatComparison(compareReports(report, previous, { filter: args.filter }))}`);
  if (args.guardDiff) {
    const { writeGuardDiff } = await import("./guard-diff.mjs");
    const written = writeGuardDiff({
      results: report.results,
      compare: previous,
      baseline: baselinePath ? baselineMap(baselinePath) : {},
      fixtures: readJson(fixturesPath),
      runsRoot: args.runs,
      dir: args.guardDiff,
    });
    console.log(`\nguard diff: ${written.items} changed guard(s) in ${written.files.length} packet(s) under ${args.guardDiff}${written.oldStepsMissing ? `; ${written.oldStepsMissing} without old steps, first step only (oldPlan.note says why)` : ""}`);
  }
}

// Worker: replay one shard and stream rows back.
if (!isMainThread && workerData?.snapshotPaths) {
  setWeights(workerData.weights ?? null);
  const snapshot = loadSnapshots(workerData.snapshotPaths);
  const byId = new Map(snapshot.snapshots.map((entry) => [entry.id, entry]));
  for (const fixture of workerData.fixtures) {
    const row = await resultFor(byId.get(fixture.id) ?? null, fixture, { snapshot, ...workerData.options });
    parentPort.postMessage({ row });
  }
} else if (isMainThread && process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}