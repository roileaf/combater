// Fixture replay: put a judged pilot turn's board back on the throwaway server, plan it with the
// current code, and check the fixture's expectations. Run in the browser on port 30111:
//   const r = await import(".../scripts/dev/outcome/replay.js"); await r.runFixtureSet(fixtures, { scoring: "legacy" })
import { setupFight } from "../class-sweep/sweep.js";
import { placeWalls } from "../live-autofill/battle.js";
import { FOLDER_NAME, clearScene, engine, placeCase, startCombat, suiteScene } from "../live-autofill/suite.js";
import { checkExpectations } from "./expect.js";
import { canonicalPartyNames, parkingSquare } from "./parking.js";
import { parseHp } from "./hp-text.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let current = null;

function partyNames(fixture) {
  const state = fixture.state ?? {};
  return fixture.side === "npc"
    ? (state.enemies ?? []).map((entry) => entry.name)
    : [state.me?.name, ...(state.allies ?? []).map((entry) => entry.name)].filter(Boolean);
}

function partyActor(name) {
  const matches = game.actors.filter((actor) => actor.name === name && actor.type === "character");
  return matches.find((actor) => actor.folder?.name?.includes("(guides)")) ?? matches.find((actor) => actor.folder?.name?.includes("(feats)")) ?? matches[0] ?? null;
}

function fightKey(fixture, names) {
  return [fixture.level, fixture.group, fixture.seed, ...names.toSorted()].join("|");
}

// One scene per fight: every fixture from the same fight reuses it and only restores the board.
async function prepareFight(fixture) {
  const names = canonicalPartyNames(partyNames(fixture));
  const key = fightKey(fixture, names);
  if (current?.key === key) return current;
  const party = names.map(partyActor);
  if (party.some((actor) => !actor)) return { key, missing: names.filter((_name, index) => !party[index]) };
  const { spec } = await setupFight(party, fixture.group, fixture.level, fixture.seed);
  const api = await engine();
  const scene = await suiteScene();
  await clearScene(scene);
  await placeWalls(scene, spec.walls);
  const folder = game.folders.find((entry) => entry.name === FOLDER_NAME && entry.type === "Actor");
  const tokens = await placeCase(scene, spec, folder, { inOrder: true });
  const combat = await startCombat(scene, tokens, spec);
  for (let i = 0; i < 60 && !tokens.every((token) => canvas.tokens.get(token.id)); i += 1) await wait(100);
  current = { key, api, scene, combat, party, items: new Map(party.map((actor) => [actor.id, actor.toObject().items])) };
  return current;
}

// Old snapshots name effects ("Spell Effect: Bless"): find them in the PF2e effect compendiums.
const EFFECT_PACKS = ["pf2e.spell-effects", "pf2e.equipment-effects", "pf2e.feat-effects", "pf2e.other-effects"];
const effectByName = new Map();
async function effectSource(effect) {
  const text = String(effect);
  if (text.startsWith("Compendium.")) return fromUuid(text).catch(() => null);
  const name = text.replace(/^name:/, "");
  if (!effectByName.has(name)) {
    let found = null;
    for (const id of EFFECT_PACKS) {
      const pack = game.packs.get(id);
      const entry = pack ? (await pack.getIndex()).find((item) => item.name === name) : null;
      if (entry) {
        found = await pack.getDocument(entry._id);
        break;
      }
    }
    effectByName.set(name, found);
  }
  return effectByName.get(name);
}

function snapshotCreatures(state) {
  const me = state?.me ? [{ ...state.me }] : [];
  return [...me, ...(state?.allies ?? []), ...(state?.enemies ?? [])];
}

async function resetActor(actor, items) {
  const stale = [...actor.itemTypes.condition, ...actor.itemTypes.effect].map((item) => item.id);
  if (stale.length) await actor.deleteEmbeddedDocuments("Item", stale).catch(() => null);
  if (!items) return;
  const kept = items.filter((item) => item.type !== "condition" && item.type !== "effect");
  const present = kept.filter((item) => actor.items.has(item._id));
  if (present.length) await actor.updateEmbeddedDocuments("Item", present.map((item) => ({ _id: item._id, system: item.system })), { render: false }).catch(() => null);
}

// An effect with a choice (Elemental Form's element) would wait on a dialog: take the first
// listed choice, or skip the effect when the choices come from a query.
function unpromptedEffect(data) {
  for (const rule of data.system?.rules ?? []) {
    if (rule?.key !== "ChoiceSet" || rule.selection !== undefined) continue;
    const first = Array.isArray(rule.choices) ? rule.choices[0] : null;
    if (!first) return null;
    rule.selection = typeof first === "object" ? first.value : first;
  }
  return data;
}

async function applyConditions(actor, list, gaps, name) {
  for (const entry of list ?? []) {
    const [slug, value] = typeof entry === "string" ? [entry.split(" ")[0], Number(entry.split(" ")[1]) || null] : [entry.slug, entry.value];
    // Persistent damage opens a dialog for its formula, which the snapshot doesn't keep.
    if (slug === "persistent-damage") {
      gaps.push(`${name}: condition ${slug} (formula unknown)`);
      continue;
    }
    try {
      await actor.increaseCondition(slug, value ? { value } : {});
    } catch {
      gaps.push(`${name}: condition ${slug}`);
    }
  }
}

export async function restoreBoard(fixture) {
  const fight = await prepareFight(fixture);
  if (fight.missing) return { context: null, restoredFully: false, gaps: [`party actor missing: ${fight.missing.join(", ")}`] };
  const gaps = [];
  const size = canvas.grid.size;
  const restore = fixture.state?.restore ?? null;
  const known = new Map((restore?.tokens ?? snapshotCreatures(fixture.state)).map((entry) => [entry.name, entry]));
  const sceneSquares = { columns: Math.floor(fight.scene.width / size), rows: Math.floor(fight.scene.height / size) };
  let fallen = 0;
  for (const doc of fight.scene.tokens.contents) {
    const actor = doc.actor;
    if (!actor) continue;
    // Only the acting creature's spent resources matter to its plan.
    await resetActor(actor, doc.name === fixture.actor ? fight.items.get(actor.id) : null);
    const entry = known.get(doc.name);
    const max = Number(actor.system.attributes.hp.max) || 1;
    if (!entry) {
      // Not on the board in the snapshot: it had fallen. Park it on a fixed square, or it lies
      // wherever the previous fixture left it and the plan depends on run order.
      if (actor.system.attributes.hp.value !== 0) await actor.update({ "system.attributes.hp.value": 0 });
      const [px, py] = parkingSquare(fallen++, sceneSquares);
      if (doc.x !== px * size || doc.y !== py * size) await doc.update({ x: px * size, y: py * size }, { animate: false, teleport: true });
      continue;
    }
    const [x, y] = restore ? [entry.x, entry.y] : entry.position ?? [];
    // A tiny token (half a square) sits in the middle of its square, not its corner: at the corner a
    // wall on that square's edge blocks shots the pilot could take.
    const inset = !restore && Number(doc.width) < 1 ? ((1 - Number(doc.width)) * size) / 2 : 0;
    const [tx, ty] = [x * size + inset, y * size + inset];
    if (Number.isFinite(x) && Number.isFinite(y) && (doc.x !== tx || doc.y !== ty)) await doc.update({ x: tx, y: ty }, { animate: false, teleport: true });
    const hpValue = restore ? { value: entry.hp, estimated: false } : parseHp(entry.hp ?? entry.health, max);
    if (hpValue?.estimated) gaps.push(`${doc.name}: HP estimated from health`);
    const hpTarget = hpValue ? Math.min(max, hpValue.value) : max;
    const tempTarget = restore ? entry.tempHp : 0;
    if (actor.system.attributes.hp.value !== hpTarget || (Number(actor.system.attributes.hp.temp) || 0) !== tempTarget) {
      await actor.update({ "system.attributes.hp.value": hpTarget, "system.attributes.hp.temp": tempTarget });
    }
    await applyConditions(actor, entry.conditions, gaps, doc.name);
    for (const effect of entry.effects ?? []) {
      const source = await effectSource(effect);
      const data = source ? unpromptedEffect(source.toObject()) : null;
      if (data) await actor.createEmbeddedDocuments("Item", [data]).catch(() => gaps.push(`${doc.name}: effect ${effect}`));
      else if (source) gaps.push(`${doc.name}: effect ${source.name} (needs a choice)`);
      else gaps.push(`${doc.name}: effect ${String(effect).replace(/^name:/, "")}`);
    }
  }
  const self = fight.scene.tokens.contents.find((doc) => doc.name === fixture.actor);
  if (!self) return { context: null, restoredFully: false, gaps: [...gaps, `actor token missing: ${fixture.actor}`] };
  if (restore?.actor?.items?.length) {
    await self.actor.updateEmbeddedDocuments("Item", restore.actor.items.filter((item) => self.actor.items.has(item._id)), { render: false }).catch(() => gaps.push("actor resources"));
  } else if (Number(fixture.round) > 1) {
    gaps.push("spent resources before this round unknown");
  }
  const combatant = fight.combat.combatants.find((entry) => entry.tokenId === self.id);
  const turn = fight.combat.turns.findIndex((entry) => entry.id === combatant?.id);
  await fight.combat.update({ round: Number(fixture.round) || 1, turn: Math.max(0, turn) });
  await wait(50);
  canvas.tokens.releaseAll();
  for (const target of [...game.user.targets]) target.setTarget(false, { releaseOthers: false });
  const base = await fight.api.ctx.readCombatContext("manual", { combat: fight.combat, combatant });
  const context = self.actor.type === "character" ? { ...base, isGM: false } : base;
  return { context, restoredFully: gaps.length === 0, gaps, fight, self };
}

function boardSummary(context, self, plan) {
  const size = canvas.grid.size;
  const square = (doc) => [Math.round(doc.x / size), Math.round(doc.y / size)];
  const move = plan?.steps?.findLast?.((step) => step?.destination && Number.isFinite(step.destination.x));
  const endSquare = move
    ? [Math.round((move.destination.x - (self.width * size) / 2) / size), Math.round((move.destination.y - (self.height * size) / 2) / size)]
    : square(self);
  const entities = [...(context.battlefield?.enemies ?? context.enemies ?? []), ...(context.battlefield?.allies ?? [])];
  const creatures = canvas.scene.tokens.contents.filter((doc) => doc.id !== self.id && doc.actor).map((doc) => {
    const entity = entities.find((entry) => entry?.id === doc.id);
    return { id: doc.id, actorId: doc.actor?.id ?? null, name: doc.name, position: square(doc), size: Math.max(1, Math.round(doc.width)), reach: Number(entity?.meleeReach ?? entity?.reach ?? 5) || 5, side: doc.disposition === self.disposition ? "ally" : "enemy" };
  });
  return { actor: { name: self.name, endSquare }, creatures };
}

export async function replayFixture(fixture, { scoring = "legacy" } = {}) {
  const restored = await restoreBoard(fixture);
  if (!restored.context) return { plan: null, board: null, planMs: null, statesExpanded: null, gaps: restored.gaps };
  globalThis.__combaterPlanScoring = scoring;
  const api = restored.fight.api;
  const started = performance.now();
  const built = api.candidates.buildCandidates(restored.context);
  const plans = api.planner.buildTurnPlans(restored.context, built.candidates, { includeCoverage: false, approachCandidates: built.approachable });
  const planMs = Math.round(performance.now() - started);
  globalThis.__combaterPlanScoring = undefined;
  const plan = plans[0] ?? null;
  return { plan, board: boardSummary(restored.context, restored.self, plan), planMs, statesExpanded: plan?.searchDiagnostics?.statesExpanded ?? null, gaps: restored.gaps };
}

function firstStep(plan) {
  const step = plan?.steps?.[0];
  return step ? `${step.name}→${step.suggestedTarget?.name ?? step.preferredTarget?.name ?? ""}` : "";
}

function tally(results, keyOf) {
  const out = {};
  for (const result of results) {
    const key = keyOf(result);
    out[key] ??= { pass: 0, total: 0 };
    out[key].total += 1;
    if (result.pass) out[key].pass += 1;
  }
  return out;
}

// baseline: { [fixture id]: first step text } from a legacy run; guards must keep their first step.
export async function runFixtureSet(fixtures, { scoring = "legacy", baseline = null, onProgress = null } = {}) {
  const ordered = fixtures.toSorted((a, b) => fightKey(a, partyNames(a)).localeCompare(fightKey(b, partyNames(b))));
  const results = [];
  const started = Date.now();
  for (const [index, fixture] of ordered.entries()) {
    let replay;
    try {
      replay = await replayFixture(fixture, { scoring });
    } catch (error) {
      replay = { plan: null, gaps: [`error: ${String(error?.message ?? error)}`] };
    }
    const first = firstStep(replay.plan);
    const unrestorable = !replay.plan;
    const check = fixture.kind === "guard"
      ? { pass: baseline ? baseline[fixture.id] === first : true, failures: baseline && baseline[fixture.id] !== first ? [`first step ${first} was ${baseline[fixture.id]}`] : [] }
      : replay.plan ? checkExpectations(replay.plan, replay.board, fixture.expectations) : { pass: false, failures: ["no plan"] };
    results.push({ id: fixture.id, kind: fixture.kind, side: fixture.side, bucket: fixture.bucket ?? "other", pass: !unrestorable && check.pass, failures: check.failures, gaps: replay.gaps, unrestorable, first, planMs: replay.planMs, statesExpanded: replay.statesExpanded });
    onProgress?.(index + 1, ordered.length);
    globalThis.__fixtureProgress = { done: index + 1, total: ordered.length };
  }
  const worse = results.filter((result) => result.kind === "worse" && !result.unrestorable);
  const report = {
    scoring,
    seconds: Math.round((Date.now() - started) / 1000),
    passRate: worse.length ? worse.filter((result) => result.pass).length / worse.length : 0,
    byBucket: tally(worse, (result) => result.bucket),
    bySide: tally(worse, (result) => result.side),
    guardRegressions: results.filter((result) => result.kind === "guard" && !result.pass && !result.unrestorable).map((result) => `${result.id}: ${result.failures[0] ?? ""}`),
    unrestorable: results.filter((result) => result.unrestorable).map((result) => `${result.id}: ${result.gaps.at(-1) ?? ""}`),
    partialRestores: results.filter((result) => !result.unrestorable && result.gaps.length).length,
    baseline: Object.fromEntries(results.map((result) => [result.id, result.first])),
    results,
  };
  globalThis.__fixtureReport = report;
  return report;
}
