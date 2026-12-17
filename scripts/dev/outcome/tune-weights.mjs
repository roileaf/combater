// Planner weight tuner: searches engine/planner/weights.js against the Node replay of the judged
// fixtures and proposes the best settings for guard judging.
//
//   node scripts/dev/outcome/tune-weights.mjs --out <dir> [--trials 300] [--minutes M] [--jobs 6]
//        [--seed 1] [--split-seed 20261216] [--holdout 0.3] [--random-share 0.2] [--keys a,b,...]
//        [--snapshot "C:\tmp\player-pilot\fixtures\snap\*-0*.snapshot.json"] [--fixtures fixtures.json]
//        [--base base-tune1.json] [--baseline baseline-tune1.json] [--check-skip] [--no-guard-diff]
//        [--guard-cost 2] [--finalists 5] [--no-suite]
//
// Objective (train only): fixedTrain - brokeTrain - guardCost x guardsChanged, against --base. Holdout fixed/
// broke is reported for every trial and never used to pick. After the search the top --finalists are
// pruned (each changed weight is dropped again when dropping it costs no objective) and gated on the
// self-test suite (run with the pruned weights written into weights.js, restored after); the best
// finalist that passes is the result. Every trial is one line of
// <out>/trials.jsonl; a rerun with the same --out resumes from it (the search is deterministic, so it
// walks the logged trials again without replaying them).
//
// Speed: one pool of worker threads loads the snapshots once and replays trial after trial. Each worker
// records which weights every fixture read; a trial replays only the fixtures that read a weight it
// changes (the rest can't differ: same inputs, same code path), and copies the others' rows.
// --check-skip replays the first trial in full as well and stops if any row differs.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { DEFAULTS, loadSnapshots, readJson, resolveSnapshotPaths, resultFor } from "./node-replay.mjs";
import { DEFAULT_WEIGHTS, NONZERO_WEIGHTS, setWeights, weightDiff } from "../../engine/planner/weights.js";
import { FACTORS, applyDefaultsText, candidateValues, diffKey, holdoutNet, objective, scaledValue, scoreTrial, seededRandom, splitWorse } from "./tune-math.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SNAP_DIR = "C:/tmp/player-pilot/fixtures/snap";
export const TUNE_DEFAULTS = Object.freeze({
  snapshot: `${SNAP_DIR}/*-0*.snapshot.json`,
  fixtures: DEFAULTS.fixtures,
  base: `${SNAP_DIR}/base-tune1.json`,
  baseline: `${SNAP_DIR}/baseline-tune1.json`,
  guardCost: 2,
  finalists: 5,
  trials: 300,
  minutes: Infinity,
  jobs: 6,
  seed: 1,
  splitSeed: 20261216,
  holdout: 0.3,
  randomShare: 0.2,
});

export function parseTuneArgs(argv) {
  const args = { ...TUNE_DEFAULTS, keys: null, checkSkip: false, guardDiff: true, suite: true };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = () => argv[(index += 1)];
    if (flag === "--out") args.out = next();
    else if (flag === "--trials") args.trials = Math.max(1, Number(next()) || TUNE_DEFAULTS.trials);
    else if (flag === "--minutes") args.minutes = Math.max(0, Number(next()) || 0);
    else if (flag === "--jobs") args.jobs = Math.max(1, Number(next()) || 1);
    else if (flag === "--seed") args.seed = next();
    else if (flag === "--split-seed") args.splitSeed = next();
    else if (flag === "--holdout") args.holdout = Number(next());
    else if (flag === "--random-share") args.randomShare = Math.min(1, Math.max(0, Number(next()) || 0));
    else if (flag === "--keys") args.keys = next().split(",").map((key) => key.trim()).filter(Boolean);
    else if (flag === "--snapshot") args.snapshot = next();
    else if (flag === "--fixtures") args.fixtures = next();
    else if (flag === "--base") args.base = next();
    else if (flag === "--baseline") args.baseline = next();
    else if (flag === "--check-skip") args.checkSkip = true;
    else if (flag === "--no-guard-diff") args.guardDiff = false;
    else if (flag === "--guard-cost") args.guardCost = Math.max(0, Number(next()) || 0);
    else if (flag === "--finalists") args.finalists = Math.max(0, Math.floor(Number(next()) || 0));
    else if (flag === "--no-suite") args.suite = false;
    else throw new Error(`unknown flag ${flag}`);
  }
  if (!args.out) throw new Error("--out <dir> is required");
  for (const key of args.keys ?? []) if (!(key in DEFAULT_WEIGHTS)) throw new Error(`unknown weight ${key}`);
  return args;
}

// ---- worker pool ----
function shard(list, count) {
  const shards = Array.from({ length: count }, () => []);
  list.forEach((entry, index) => shards[index % count].push(entry));
  return shards.filter((entry) => entry.length);
}

// Workers keep the same shards (fixture index mod jobs) as node-replay, and replay a fixture subset in
// shard order. Each row carries the weight keys the fixture read.
async function startPool(fixtures, snapshotPaths, jobs) {
  const workers = await Promise.all(shard(fixtures, jobs).map((part) => new Promise((resolveWorker, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { tune: { snapshotPaths, fixtures: part } } });
    const pending = new Map();
    worker.on("message", (message) => {
      if (message?.ready) resolveWorker({ worker, pending, ids: new Set(part.map((fixture) => fixture.id)) });
      else if (message?.job !== undefined) {
        pending.get(message.job)?.(message.rows);
        pending.delete(message.job);
      }
    });
    worker.on("error", reject);
  })));
  let jobCounter = 0;
  return {
    async run(weights, ids = null) {
      const wanted = ids ? new Set(ids) : null;
      const parts = await Promise.all(workers.map((entry) => {
        const mine = wanted ? [...entry.ids].filter((id) => wanted.has(id)) : null;
        if (mine && !mine.length) return [];
        const job = (jobCounter += 1);
        return new Promise((resolveJob) => {
          entry.pending.set(job, resolveJob);
          entry.worker.postMessage({ job, weights, ids: mine });
        });
      }));
      return parts.flat();
    },
    async close() {
      await Promise.all(workers.map((entry) => entry.worker.terminate()));
    },
  };
}

if (!isMainThread && workerData?.tune) {
  const { snapshotPaths, fixtures } = workerData.tune;
  const snapshot = loadSnapshots(snapshotPaths);
  const byId = new Map(snapshot.snapshots.map((entry) => [entry.id, entry]));
  parentPort.on("message", async ({ job, weights, ids }) => {
    const wanted = ids ? new Set(ids) : null;
    const rows = [];
    for (const fixture of fixtures) {
      if (wanted && !wanted.has(fixture.id)) continue;
      const keys = new Set();
      setWeights(weights, { onRead: (key) => keys.add(key) });
      const row = await resultFor(byId.get(fixture.id) ?? null, fixture, { snapshot, scoring: "legacy", baseline: null, strict: false, spent: true, recordedCollisions: true });
      rows.push({ id: row.id, kind: row.kind, pass: row.pass, first: row.first, keys: [...keys] });
    }
    setWeights(null);
    parentPort.postMessage({ job, rows });
  });
  parentPort.postMessage({ ready: true });
}

// ---- search ----
const round1 = (value) => Math.round(value * 10) / 10;

function fullWeights(diff) {
  return { ...DEFAULT_WEIGHTS, ...(diff ?? {}) };
}

function rowsSame(left, right) {
  const other = new Map(right.map((row) => [row.id, row]));
  return left.filter((row) => {
    const peer = other.get(row.id);
    return !peer || peer.first !== row.first || peer.pass !== row.pass;
  }).map((row) => row.id);
}

export async function tune(args, { log = (line) => console.log(line) } = {}) {
  const out = resolvePath(args.out);
  mkdirSync(out, { recursive: true });
  const trialsPath = join(out, "trials.jsonl");
  const base = readJson(args.base);
  const baseRows = new Map((base.results ?? []).map((row) => [row.id, row]));
  const fixtures = readJson(args.fixtures).filter((fixture) => baseRows.has(fixture.id));
  const split = splitWorse(fixtures, { seed: args.splitSeed, holdoutShare: args.holdout });
  const tunable = (args.keys ?? Object.keys(DEFAULT_WEIGHTS));
  const allowZero = (key) => !NONZERO_WEIGHTS.includes(key);

  // Resume: every logged trial, by its weights.
  const logged = existsSync(trialsPath)
    ? readFileSync(trialsPath, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
    : [];
  const cache = new Map(logged.map((record) => [diffKey(record.diff), record]));
  // Trials this walk has consumed, logged ones included: a resumed walk counts them exactly as the
  // first run did, so it takes the same path through them.
  let trialCount = 0;
  const walked = new Set();
  const started = Date.now();
  const timeLeft = () => (Date.now() - started) / 60000 < args.minutes;
  const budgetLeft = () => trialCount < args.trials && timeLeft();
  log(`tune: ${fixtures.length} fixtures (${split.train.size} train, ${split.holdout.size} holdout worse), ${tunable.length} weights, budget ${args.trials} trials${Number.isFinite(args.minutes) ? ` / ${args.minutes} min` : ""}, ${logged.length} logged`);

  let pool = null;
  const poolStarted = async () => {
    if (pool) return pool;
    const t0 = Date.now();
    pool = await startPool(fixtures, resolveSnapshotPaths(args.snapshot), args.jobs);
    log(`workers ready in ${round1((Date.now() - t0) / 1000)}s`);
    return pool;
  };

  // ref: the rows (with weight keys read) of one fully known weight setting.
  let ref = null;
  const fullRun = async (weights) => {
    const rows = await (await poolStarted()).run(weights);
    return { weights, rows: new Map(rows.map((row) => [row.id, row])) };
  };

  let best = null;
  const finalists = [];
  const evaluate = async (diff, meta) => {
    const key = diffKey(diff);
    const known = cache.get(key);
    if (known) {
      if (!walked.has(key)) trialCount += 1;
      walked.add(key);
      return { record: known, rows: null };
    }
    const weights = fullWeights(diff);
    const t0 = Date.now();
    if (!ref) ref = await fullRun(fullWeights(best?.record.diff ?? {}));
    const changed = Object.keys(DEFAULT_WEIGHTS).filter((name) => weights[name] !== ref.weights[name]);
    const affected = [...ref.rows.values()].filter((row) => row.keys.some((name) => changed.includes(name))).map((row) => row.id);
    const fresh = affected.length ? await pool.run(weights, affected) : [];
    const rows = new Map(ref.rows);
    for (const row of fresh) rows.set(row.id, row);
    if (args.checkSkip && !args.checkedSkip && affected.length) {
      args.checkedSkip = true;
      const full = await pool.run(weights);
      const differ = rowsSame(full, [...rows.values()]);
      log(`check-skip: ${affected.length} replayed vs a full replay of ${full.length}: ${differ.length} rows differ${differ.length ? ` (${differ.slice(0, 5).join(", ")})` : ""}`);
      if (differ.length) throw new Error("skip replay is not exact: rows differ from a full replay");
    }
    const score = scoreTrial([...rows.values()], baseRows, split);
    const record = {
      n: trialCount,
      ...meta,
      diff: weightDiff(weights),
      objective: objective(score, args.guardCost),
      train: score.train,
      holdout: score.holdout,
      holdoutNet: holdoutNet(score),
      guardsChanged: score.guardsChanged,
      changedGuards: score.changedGuards.slice(0, 50),
      replayed: affected.length,
      seconds: round1((Date.now() - t0) / 1000),
    };
    appendFileSync(trialsPath, `${JSON.stringify(record)}\n`);
    cache.set(key, record);
    walked.add(key);
    trialCount += 1;
    log(`#${record.n} ${meta.phase}${meta.key ? ` ${meta.key}=${meta.value}` : ""}: obj ${record.objective} (train +${score.train.fixed}/-${score.train.broke}, holdout +${score.holdout.fixed}/-${score.holdout.broke}, guards ${score.guardsChanged}) replayed ${affected.length} in ${record.seconds}s`);
    return { record, rows };
  };
  const accept = (result) => {
    best = result;
    ref = result.rows ? { weights: fullWeights(result.record.diff), rows: result.rows } : null;
  };

  try {
    // The defaults first: the reference every later trial is compared with (objective 0 when the
    // replay still reproduces --base).
    const start = await evaluate({}, { phase: "start" });
    accept(start);
    if (start.record.objective !== 0 || start.record.guardsChanged) log(`warning: the defaults do not reproduce ${args.base} (objective ${start.record.objective}, guards ${start.record.guardsChanged})`);
    if (!ref) ref = await fullRun(fullWeights({}));
    const unread = tunable.filter((name) => ![...ref.rows.values()].some((row) => row.keys.includes(name)));
    if (unread.length) log(`never read on this fixture set (skipped): ${unread.join(", ")}`);
    const searched = tunable.filter((name) => !unread.includes(name));

    // Coordinate descent: per weight, every factor from the current best; keep the best if it beats it.
    const coordinateBudget = Math.max(1, Math.floor(args.trials * (1 - args.randomShare)));
    let improved = true;
    for (let pass = 1; improved && trialCount < coordinateBudget && budgetLeft(); pass += 1) {
      improved = false;
      for (const name of searched) {
        if (!(trialCount < coordinateBudget && budgetLeft())) break;
        const current = fullWeights(best.record.diff)[name];
        let bestHere = null;
        for (const value of candidateValues(current, DEFAULT_WEIGHTS[name], { allowZero: allowZero(name) })) {
          if (!budgetLeft()) break;
          const result = await evaluate({ ...best.record.diff, [name]: value }, { phase: "coord", pass, key: name, value });
          if (!bestHere || result.record.objective > bestHere.record.objective) bestHere = result;
        }
        if (bestHere && bestHere.record.objective > best.record.objective) {
          accept(bestHere);
          improved = true;
        }
      }
    }

    // Seeded random multi-weight perturbations of the best so far.
    for (let index = 0; budgetLeft(); index += 1) {
      const random = seededRandom(`${args.seed}:random:${index}`);
      const count = Math.min(searched.length, 2 + Math.floor(random() * 3));
      const picked = new Set();
      while (picked.size < count) picked.add(searched[Math.floor(random() * searched.length)]);
      const diff = { ...best.record.diff };
      for (const name of [...picked].sort()) {
        const factors = FACTORS.filter((factor) => factor !== 0);
        const factor = factors[Math.floor(random() * factors.length)];
        const current = fullWeights(diff)[name];
        diff[name] = scaledValue(current === 0 ? DEFAULT_WEIGHTS[name] : current, factor, DEFAULT_WEIGHTS[name]);
      }
      const clean = weightDiff(diff);
      if (cache.has(diffKey(clean)) && index > args.trials * 4) break;
      const result = await evaluate(clean, { phase: "random", index, keys: [...picked].sort() });
      if (result.record.objective > best.record.objective) accept(result);
    }

    // Finalists: the top distinct candidates, each pruned of passengers (a changed weight is dropped
    // again when dropping it costs no objective). Pruning trials are logged like any other.
    const seenFinal = new Set();
    for (const record of topCandidates([...cache.values()], Math.max(1, args.finalists) * 4)) {
      if (finalists.length >= args.finalists) break;
      if (!Object.keys(record.diff).length || record.objective <= 0) continue;
      let current = record;
      for (const name of Object.keys(record.diff).sort()) {
        if (!(name in current.diff)) continue;
        const rest = { ...current.diff };
        delete rest[name];
        const result = await evaluate(rest, { phase: "prune", from: record.n, key: name });
        if (result.record.objective >= current.objective) current = result.record;
      }
      const key = diffKey(current.diff);
      if (!Object.keys(current.diff).length || current.objective <= 0 || seenFinal.has(key)) continue;
      seenFinal.add(key);
      finalists.push({ from: record.n, record: current });
      log(`finalist from trial ${record.n}: pruned to ${Object.keys(current.diff).length} weight(s), obj ${current.objective}: ${describeDiff(current.diff)}`);
    }
  } finally {
    await pool?.close();
  }

  // Suite gate: the best finalist whose weights keep the self-test suite green is the result.
  let chosen;
  const gate = [];
  if (args.finalists > 0) {
    chosen = null;
    const ordered = finalists.toSorted((left, right) => right.record.objective - left.record.objective || left.record.guardsChanged - right.record.guardsChanged);
    for (const finalist of ordered) {
      const suite = args.suite ? runSuiteWith(finalist.record.diff, out, finalist.record.n) : { pass: true, note: "suite not run" };
      gate.push({ ...finalist, suite: suite.pass ? "pass" : `fail: ${suite.note}` });
      log(`suite gate, trial ${finalist.record.n}: ${suite.pass ? "pass" : `FAIL ${suite.note}`}`);
      if (suite.pass) {
        chosen = finalist.record;
        break;
      }
    }
  }

  const records = [...cache.values()];
  return finish(args, out, records, { trialCount, elapsed: (Date.now() - started) / 1000, log, chosen, gate });
}

// ---- suite gate ----
const REPO = join(HERE, "../../..");
const WEIGHTS_JS = join(REPO, "scripts/engine/planner/weights.js");
const SELF_TEST = join(REPO, "scripts/engine/self-test.js");

// Run the self-test suite with these weights as the defaults, then put weights.js back.
export function runSuiteWith(diff, out, n) {
  const original = readFileSync(WEIGHTS_JS, "utf8");
  writeFileSync(join(out, "weights.js.bak"), original);
  try {
    writeFileSync(WEIGHTS_JS, applyDefaultsText(original, diff));
    const result = spawnSync(process.execPath, [SELF_TEST], { cwd: REPO, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    writeFileSync(join(out, `suite-${n}.log`), text);
    const note = (text.match(/AssertionError[^\n]*/)?.[0] ?? `exit ${result.status}`).slice(0, 240);
    return { pass: result.status === 0, note };
  } finally {
    writeFileSync(WEIGHTS_JS, original);
  }
}

// ---- output ----
function describeDiff(diff) {
  const entries = Object.entries(diff ?? {});
  return entries.length ? entries.map(([key, value]) => `${key} ${DEFAULT_WEIGHTS[key]} -> ${value}`).join(", ") : "(defaults)";
}

export function topCandidates(records, count = 10) {
  return [...records]
    .toSorted((left, right) => right.objective - left.objective || left.guardsChanged - right.guardsChanged || left.n - right.n)
    .slice(0, count);
}

function finish(args, out, records, { trialCount, elapsed, log, chosen, gate = [] }) {
  const top = topCandidates(records);
  // With finalists, the result is the gated finalist (null: none passed); without, the top trial.
  const best = chosen !== undefined ? chosen : top[0];
  const measured = records.filter((record) => record.phase !== "start" && record.replayed > 0);
  const secondsPerTrial = measured.length ? round1(measured.reduce((sum, record) => sum + record.seconds, 0) / measured.length) : null;
  writeFileSync(join(out, "best.json"), `${JSON.stringify({
    weights: best?.diff ?? {},
    trial: best?.n ?? null,
    objective: best?.objective ?? 0,
    train: best?.train,
    holdout: best?.holdout,
    guardsChanged: best?.guardsChanged ?? 0,
    likelyOverfit: best ? best.holdoutNet <= 0 && Object.keys(best.diff).length > 0 : false,
  }, null, 2)}\n`);

  let guardLine = "";
  if (args.guardDiff && best && Object.keys(best.diff).length) {
    const replay = join(HERE, "node-replay.mjs");
    const result = spawnSync(process.execPath, [replay, "--snapshot", args.snapshot, "--fixtures", args.fixtures, "--set", "all", "--jobs", String(args.jobs), "--quiet",
      "--baseline", args.baseline, "--compare", args.base, "--weights", join(out, "best.json"), "--out", join(out, "best-result.json"), "--guard-diff", join(out, "guard-diff")], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    writeFileSync(join(out, "best-replay.log"), `${result.stdout ?? ""}\n${result.stderr ?? ""}`);
    guardLine = result.status === 0
      ? `Guard-diff packets for the best candidate: ${join(out, "guard-diff")} (full replay ${join(out, "best-result.json")}, log best-replay.log).`
      : `The guard-diff replay of the best candidate failed (exit ${result.status}); see best-replay.log.`;
    if (result.status === 0) {
      // The independent replay must agree with the tuner's own count.
      const base = readJson(args.base);
      const ids = new Set((base.results ?? []).map((row) => row.id));
      const split = splitWorse(readJson(args.fixtures).filter((fixture) => ids.has(fixture.id)), { seed: args.splitSeed, holdoutShare: args.holdout });
      const check = scoreTrial(readJson(join(out, "best-result.json")).results ?? [], base.results ?? [], split);
      const agrees = check.train.fixed === best.train.fixed && check.train.broke === best.train.broke && check.holdout.fixed === best.holdout.fixed
        && check.holdout.broke === best.holdout.broke && check.guardsChanged === best.guardsChanged;
      guardLine += agrees ? " The full replay agrees with the tuner's count." : ` **The full replay disagrees with the tuner**: train +${check.train.fixed}/-${check.train.broke}, holdout +${check.holdout.fixed}/-${check.holdout.broke}, guards ${check.guardsChanged}.`;
    }
    log(guardLine);
  }

  const overfit = (record) => (record.holdoutNet <= 0 && Object.keys(record.diff).length ? " **likely overfit**" : "");
  const lines = [
    "# Planner weight tuning",
    "",
    `${trialCount} trials logged (${records.length} distinct), ${round1(elapsed / 60)} min this session, ${secondsPerTrial ?? "?"} s per replaying trial.`,
    `Objective (train): fixed - broke - ${args.guardCost ?? 0.5} x guards changed, against \`${args.base}\`. Holdout is reported, never used to pick.`,
    "A candidate whose holdout net (fixed - broke) is 0 or less is flagged as likely overfit.",
    "",
    "| # | trial | objective | train fixed/broke | holdout fixed/broke (net) | guards changed | weights changed |",
    "|---|---|---|---|---|---|---|",
    ...top.map((record, index) => `| ${index + 1} | ${record.n} | ${record.objective} | ${record.train.fixed}/${record.train.broke} | ${record.holdout.fixed}/${record.holdout.broke} (${record.holdoutNet})${overfit(record)} | ${record.guardsChanged} | ${describeDiff(record.diff)} |`),
    "",
    ...(gate.length ? [
      "Finalists (pruned, suite-gated, best objective first):",
      "",
      ...gate.map((entry) => `- trial ${entry.record.n} (from ${entry.from}): obj ${entry.record.objective}, holdout net ${entry.record.holdoutNet}, guards ${entry.record.guardsChanged}, suite ${entry.suite}: ${describeDiff(entry.record.diff)}`),
      "",
    ] : []),
    best ? `Best: trial ${best.n}, ${describeDiff(best.diff)}.${overfit(best)}` : (chosen === null ? "No finalist passed the suite gate." : "No trials."),
    guardLine,
    "",
    "Next: judge the changed guards (fix-loop-brief.md, Guard rule v2), confirm the holdout net is positive, and only then KEEP the weights by editing DEFAULT_WEIGHTS.",
  ];
  writeFileSync(join(out, "report.md"), `${lines.join("\n")}\n`);
  log(`best: ${best ? `trial ${best.n} objective ${best.objective} holdout net ${best.holdoutNet} guards ${best.guardsChanged}: ${describeDiff(best.diff)}` : "none"}`);
  log(`wrote ${join(out, "best.json")}, ${join(out, "report.md")}, ${join(out, "trials.jsonl")}`);
  return { best, top, secondsPerTrial };
}

if (isMainThread && process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  tune(parseTuneArgs(process.argv.slice(2))).catch((error) => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}
