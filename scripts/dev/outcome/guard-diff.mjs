// Guard judge packets: every guard whose first step moved off the guard baseline, with the old and new
// plans in full, the board and the expert's original turn, for a judge to rate better | equal | worse.
// Brief: docs/superpowers/specs/fair-measure-brief.md (A). Judge brief: C:/tmp/player-pilot/fixtures/guard-judge-brief.md.
//
// Run from node-replay:  node-replay.mjs ... --baseline <b.json> --compare <old result> --guard-diff <dir>
// Or from saved reports: node guard-diff.mjs --result new.json --compare old.json --baseline b.json --out <dir>
//                        [--fixtures fixtures.json] [--runs C:/tmp/player-pilot] [--size 25]
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNS_ROOT, compactBoard, loadJudgedTurns } from "./judged-turns.mjs";

export const PACKET_SIZE = 25;
export const PACKET_NAME = /^guard-diff-\d+\.json$/;
export const VERDICT_NAME = /^guard-verdicts-\d+\.json$/;

const rowsOf = (report) => report?.results ?? (Array.isArray(report) ? report : []);

export function baselineMapOf(data) {
  if (data?.baseline && typeof data.baseline === "object") return data.baseline;
  return Object.fromEntries(rowsOf(data).map((row) => [row.id, row.first]));
}

// Guards replayed on a restorable board whose first step differs from the baseline's.
export function changedGuards(results, baseline) {
  return rowsOf(results).filter((row) => row.kind === "guard" && !row.unrestorable && row.id in (baseline ?? {}) && baseline[row.id] !== row.first);
}

function planOf(row, first) {
  if (!row) return { first, steps: null, note: "not in the --compare report" };
  if (row.first !== first) return { first, steps: null, note: `the --compare report planned ${row.first || "nothing"}, not the baseline's first step` };
  if (!Array.isArray(row.steps)) return { first, steps: null, note: "the --compare report predates compact steps: first step only" };
  return { first, steps: row.steps, endSquare: row.board?.actor?.endSquare ?? null, provoked: row.provoked ?? 0 };
}

// judged: Map "<run>:<id>" -> loadJudgedTurns entry.
export function buildGuardDiff({ results, compare, baseline, fixtures, judged = new Map() }) {
  const before = new Map(rowsOf(compare).map((row) => [row.id, row]));
  const fixtureById = new Map((fixtures ?? []).map((fixture) => [fixture.id, fixture]));
  return changedGuards(results, baseline).map((row) => {
    const fixture = fixtureById.get(row.id) ?? {};
    const turn = judged.get(row.id) ?? null;
    return {
      id: row.id,
      run: fixture.run ?? row.id.split(":")[0],
      side: fixture.side ?? row.side ?? null,
      actor: fixture.actor ?? row.board?.actor?.name ?? null,
      round: fixture.round ?? null,
      board: compactBoard(fixture.state ?? {}, row.board ?? null),
      oldPlan: planOf(before.get(row.id), baseline[row.id]),
      newPlan: { first: row.first, steps: row.steps ?? [], endSquare: row.board?.actor?.endSquare ?? null, provoked: row.provoked ?? 0 },
      expert: turn?.expert ?? null,
      originalJudging: turn ? { combaterPlan: turn.combater?.plan ?? null, verdict: turn.verdict?.verdict ?? null, why: turn.verdict?.why ?? null } : null,
    };
  });
}

export function chunk(list, size = PACKET_SIZE) {
  const out = [];
  for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size));
  return out;
}

export const packetName = (index) => `guard-diff-${String(index + 1).padStart(2, "0")}.json`;

// Writes guard-diff-NN.json under dir (old packets there are replaced). Refuses a dir that already holds
// guard verdicts: they would be matched against the new packets.
export function writeGuardDiff({ results, compare, baseline, fixtures, runsRoot = RUNS_ROOT, dir, size = PACKET_SIZE }) {
  mkdirSync(dir, { recursive: true });
  const present = readdirSync(dir);
  const stale = present.filter((name) => VERDICT_NAME.test(name));
  if (stale.length) throw new Error(`${dir} already holds guard verdicts (${stale.join(", ")}): use a fresh --guard-diff dir`);
  for (const name of present.filter((entry) => PACKET_NAME.test(entry))) rmSync(join(dir, name));
  const runs = (fixtures ?? []).map((fixture) => fixture.run);
  const { turns } = loadJudgedTurns(runs, { root: runsRoot ?? RUNS_ROOT });
  const items = buildGuardDiff({ results, compare, baseline, fixtures, judged: turns });
  const files = chunk(items, size).map((part, index) => {
    const path = join(dir, packetName(index));
    // One item per line: compact for the judge, still easy to scan.
    writeFileSync(path, `[\n${part.map((item) => JSON.stringify(item)).join(",\n")}\n]\n`);
    return path;
  });
  return { items: items.length, files, oldStepsMissing: items.filter((item) => item.oldPlan.steps === null).length };
}

// ---- CLI ----
function parseArgs(argv) {
  const args = { fixtures: "C:/tmp/fvtt-aura/Data/outcome-fixtures/fixtures.json", runs: RUNS_ROOT, size: PACKET_SIZE };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = () => argv[(index += 1)];
    if (flag === "--result") args.result = next();
    else if (flag === "--compare") args.compare = next();
    else if (flag === "--baseline") args.baseline = next();
    else if (flag === "--out") args.out = next();
    else if (flag === "--fixtures") args.fixtures = next();
    else if (flag === "--runs") args.runs = next();
    else if (flag === "--size") args.size = Math.max(1, Number(next()) || PACKET_SIZE);
    else throw new Error(`unknown flag ${flag}`);
  }
  for (const key of ["result", "compare", "baseline", "out"]) if (!args[key]) throw new Error(`--${key} is required`);
  return args;
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

if (process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!existsSync(args.fixtures)) throw new Error(`no fixtures file ${args.fixtures}`);
    const written = writeGuardDiff({
      results: readJson(args.result),
      compare: readJson(args.compare),
      baseline: baselineMapOf(readJson(args.baseline)),
      fixtures: readJson(args.fixtures),
      runsRoot: args.runs,
      dir: args.out,
      size: args.size,
    });
    console.log(`guard diff: ${written.items} changed guard(s) in ${written.files.length} packet(s) under ${args.out}${written.oldStepsMissing ? `; ${written.oldStepsMissing} without old steps` : ""}`);
  } catch (error) {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  }
}
