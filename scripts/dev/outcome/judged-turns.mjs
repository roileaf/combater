// The judged pilot turns behind the fixtures: per run directory (C:/tmp/player-pilot/<run>), the
// compare-NN.json entries (expert turn + Combater's plan) and the verdicts-NN.json judge rulings.
// Fixture ids are "<run>:<turn id>". Also a compact board for judge packets.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const RUNS_ROOT = "C:/tmp/player-pilot";

function readList(path) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  return Array.isArray(data) ? data : [];
}

// Map "<run>:<id>" -> { expert, combater: { plan, steps, alternatives }, verdict, files }. `missing` lists
// the runs with no compare or verdict files.
export function loadJudgedTurns(runs, { root = RUNS_ROOT } = {}) {
  const turns = new Map();
  const missing = [];
  for (const run of [...new Set(runs)].filter(Boolean)) {
    const dir = join(root, run);
    const names = existsSync(dir) ? readdirSync(dir) : [];
    const compares = names.filter((name) => /^compare-\d+\.json$/.test(name)).sort();
    const verdicts = names.filter((name) => /^verdicts?-\d+\.json$/.test(name)).sort();
    if (!compares.length || !verdicts.length) missing.push({ run, compare: compares.length, verdicts: verdicts.length });
    const entryFor = (id) => {
      const key = `${run}:${id}`;
      if (!turns.has(key)) turns.set(key, { expert: null, combater: null, verdict: null, files: {} });
      return turns.get(key);
    };
    for (const name of compares) {
      for (const entry of readList(join(dir, name))) {
        if (!entry?.id) continue;
        const turn = entryFor(entry.id);
        const { id: _id, ...expert } = entry.player ?? {};
        turn.expert = entry.player ? expert : null;
        turn.combater = { plan: entry.plan ?? null, steps: entry.steps ?? [], alternatives: entry.alternatives ?? [] };
        turn.files.compare = `${run}/${name}`;
      }
    }
    for (const name of verdicts) {
      for (const entry of readList(join(dir, name))) {
        if (!entry?.id) continue;
        const turn = entryFor(entry.id);
        turn.verdict = { verdict: entry.verdict ?? null, category: entry.category ?? null, rules_error: entry.rules_error ?? null, why: entry.why ?? null };
        turn.files.verdicts = `${run}/${name}`;
      }
    }
  }
  return { turns, missing };
}

// The expert's own alternatives, whatever the run called the field.
export function expertAlternatives(expert) {
  const value = expert?.alternatives_ok ?? expert?.alternatives ?? null;
  if (value === null || value === undefined) return null;
  const text = Array.isArray(value) ? value.join("; ") : String(value);
  return text.trim() && !/^(none|n\/a|-)\.?$/i.test(text.trim()) ? value : null;
}

function dropText(value) {
  if (Array.isArray(value)) return value.map(dropText);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "text").map(([key, inner]) => [key, dropText(inner)]));
}

// Compact board from a fixture's `state` (what the actor was shown), with reach from the replay's board
// summary when given. Enemy AC and saves are left out: the actor may not know them.
export function compactBoard(state = {}, replayBoard = null) {
  const reachOf = new Map((replayBoard?.creatures ?? []).map((creature) => [creature.name, creature.reach]));
  const creature = (entry, { enemy }) => {
    const { ac: _ac, saves: _saves, note: _note, ...rest } = entry ?? {};
    const out = enemy ? rest : { ...rest, ...(entry?.ac !== undefined ? { ac: entry.ac } : {}) };
    if (out.reach === undefined && out.reachSeen === undefined && reachOf.has(entry?.name)) out.reach = reachOf.get(entry.name);
    return dropText(out);
  };
  return {
    round: state.round ?? null,
    grid: state.grid ?? "5-ft squares, [column, row]",
    walls: state.walls ?? [],
    me: dropText(state.me ?? {}),
    allies: (state.allies ?? []).map((entry) => creature(entry, { enemy: false })),
    enemies: (state.enemies ?? []).map((entry) => creature(entry, { enemy: true })),
  };
}
