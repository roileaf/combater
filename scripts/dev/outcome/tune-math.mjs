// Pure parts of the planner weight tuner (tune-weights.mjs): the seeded train/holdout split, the
// trial score against the base report, the objective and the candidate values a weight is tried at.

// mulberry32: a small seeded PRNG (same seed, same sequence on every machine).
export function seededRandom(seed) {
  let state = hashSeed(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// FNV-1a over the seed's text, so "run5" and 7 both seed.
export function hashSeed(seed) {
  let hash = 0x811c9dc5;
  for (const char of String(seed)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function shuffled(list, random) {
  const out = [...list];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [out[index], out[swap]] = [out[swap], out[index]];
  }
  return out;
}

// The worse fixtures split into train and holdout, stratified by `run`: within each run the ids are
// sorted, shuffled with a PRNG seeded by (seed, run), and the first round(n * (1 - holdoutShare)) train.
// Depends only on the ids, runs and seed, never on fixture order.
export function splitWorse(fixtures, { seed = 20261216, holdoutShare = 0.3 } = {}) {
  const byRun = new Map();
  for (const fixture of fixtures) {
    if (fixture?.kind !== "worse") continue;
    const run = String(fixture.run ?? "?");
    if (!byRun.has(run)) byRun.set(run, []);
    byRun.get(run).push(String(fixture.id));
  }
  const train = new Set();
  const holdout = new Set();
  for (const run of [...byRun.keys()].sort()) {
    const ids = shuffled([...byRun.get(run)].sort(), seededRandom(`${seed}:${run}`));
    const trainCount = Math.round(ids.length * (1 - holdoutShare));
    ids.forEach((id, index) => (index < trainCount ? train : holdout).add(id));
  }
  return { train, holdout };
}

// One trial's rows ({ id, kind, pass, first }) against the base report's rows: fixed/broke per split
// (worse fixtures), and guards whose first step changed (every guard counts).
export function scoreTrial(rows, baseRows, split) {
  const base = baseRows instanceof Map ? baseRows : new Map(baseRows.map((row) => [row.id, row]));
  const out = { train: { fixed: 0, broke: 0 }, holdout: { fixed: 0, broke: 0 }, guardsChanged: 0, changedGuards: [], fixedIds: [], brokeIds: [] };
  for (const row of rows) {
    const old = base.get(row.id);
    if (!old) continue;
    if (row.kind === "guard") {
      if (row.first !== old.first) {
        out.guardsChanged += 1;
        out.changedGuards.push(row.id);
      }
      continue;
    }
    if (row.kind !== "worse") continue;
    const side = split.train.has(row.id) ? out.train : split.holdout.has(row.id) ? out.holdout : null;
    if (!side) continue;
    if (row.pass && !old.pass) {
      side.fixed += 1;
      out.fixedIds.push(row.id);
    } else if (!row.pass && old.pass) {
      side.broke += 1;
      out.brokeIds.push(row.id);
    }
  }
  return out;
}

export const GUARD_COST = 0.5;

// What the tuner maximises: train fixed minus train broke, each changed guard costing guardCost
// fixtures (default half a fixture; the tuner passes --guard-cost). Holdout never enters it.
export function objective({ train, guardsChanged }, guardCost = GUARD_COST) {
  return train.fixed - train.broke - guardCost * guardsChanged;
}

export function holdoutNet({ holdout }) {
  return holdout.fixed - holdout.broke;
}

export const FACTORS = Object.freeze([0.5, 0.75, 1.25, 1.5, 2, 0]);

// A weight's value scaled: integer defaults stay integers, others keep three decimals.
export function scaledValue(value, factor, defaultValue) {
  const raw = Number(value) * factor;
  return Number.isInteger(defaultValue) ? Math.round(raw) : Math.round(raw * 1000) / 1000;
}

// The values coordinate descent tries for one weight from its current value: each factor, 0 last
// and only when allowed, without repeats or the current value itself. A weight currently at 0 is
// tried at its default instead (multiplying 0 gets nowhere).
export function candidateValues(current, defaultValue, { allowZero = true } = {}) {
  if (Number(current) === 0) return Number(defaultValue) === 0 ? [] : [Number(defaultValue)];
  const seen = new Set([Number(current)]);
  const out = [];
  for (const factor of FACTORS) {
    if (factor === 0 && !allowZero) continue;
    const value = factor === 0 ? 0 : scaledValue(current, factor, defaultValue);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

// weights.js source with these values written into DEFAULT_WEIGHTS (one `  key: value,` line each).
// Only the first line for a key changes; an unknown key throws.
export function applyDefaultsText(source, diff) {
  let text = source;
  for (const [key, value] of Object.entries(diff ?? {})) {
    const pattern = new RegExp(`^(\\s*${key}:\\s*)[-0-9.e]+(,.*)$`, "m");
    if (!pattern.test(text)) throw new Error(`weights.js has no default line for ${key}`);
    text = text.replace(pattern, (_, head, tail) => `${head}${value}${tail}`);
  }
  return text;
}

// A stable key for a weights diff (sorted keys), to dedupe and resume trials.
export function diffKey(diff) {
  return JSON.stringify(Object.keys(diff ?? {}).sort().map((key) => [key, diff[key]]));
}
