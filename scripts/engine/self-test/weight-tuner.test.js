import assert from "node:assert/strict";
import { DEFAULT_WEIGHTS, W, setWeights, weightDiff, weightsWith, withWeightOverrides } from "../planner/weights.js";
import { mapScoreCost } from "../scoring/weights.js";
import { emptyGunAtEnd } from "../planner/lookahead.js";
import { readFileSync } from "node:fs";
import { applyDefaultsText, candidateValues, diffKey, holdoutNet, objective, scoreTrial, splitWorse } from "../../dev/outcome/tune-math.mjs";

// ---- split determinism ----
const runs = { run5: 20, run6: 13, npc1: 7 };
const fixtures = Object.entries(runs).flatMap(([run, count]) => Array.from({ length: count }, (_, index) => ({ id: `${run}:f${index}`, run, kind: "worse" })))
  .concat([{ id: "g1", run: "run5", kind: "guard" }, { id: "g2", run: "run6", kind: "guard" }]);
const first = splitWorse(fixtures, { seed: 7, holdoutShare: 0.3 });
const again = splitWorse([...fixtures].reverse(), { seed: 7, holdoutShare: 0.3 });
assert.deepEqual([...first.train].sort(), [...again.train].sort(), "the split ignores fixture order");
assert.deepEqual([...first.holdout].sort(), [...again.holdout].sort());
assert.equal(first.train.size + first.holdout.size, 40, "every worse fixture lands in exactly one side");
assert.ok(![...first.train].some((id) => first.holdout.has(id)), "train and holdout are disjoint");
assert.ok(!first.train.has("g1") && !first.holdout.has("g1"), "guards are never split");
for (const [run, count] of Object.entries(runs)) {
  const train = [...first.train].filter((id) => id.startsWith(`${run}:`)).length;
  assert.equal(train, Math.round(count * 0.7), `stratified: ${run} keeps 70% in train`);
}
const otherSeed = splitWorse(fixtures, { seed: 8, holdoutShare: 0.3 });
assert.notDeepEqual([...otherSeed.train].sort(), [...first.train].sort(), "another seed gives another split");

// ---- objective math ----
const split = { train: new Set(["a", "b", "c"]), holdout: new Set(["d", "e"]) };
const base = [
  { id: "a", kind: "worse", pass: false, first: "x" },
  { id: "b", kind: "worse", pass: true, first: "x" },
  { id: "c", kind: "worse", pass: false, first: "x" },
  { id: "d", kind: "worse", pass: true, first: "x" },
  { id: "e", kind: "worse", pass: false, first: "x" },
  { id: "g", kind: "guard", pass: true, first: "Strike→Orc" },
  { id: "h", kind: "guard", pass: true, first: "Stride→Orc" },
];
const trial = [
  { id: "a", kind: "worse", pass: true, first: "y" }, // train fixed
  { id: "b", kind: "worse", pass: false, first: "y" }, // train broke
  { id: "c", kind: "worse", pass: true, first: "y" }, // train fixed
  { id: "d", kind: "worse", pass: false, first: "y" }, // holdout broke
  { id: "e", kind: "worse", pass: false, first: "y" }, // still failing
  { id: "g", kind: "guard", pass: false, first: "Demoralize→Orc" }, // changed guard
  { id: "h", kind: "guard", pass: true, first: "Stride→Orc" },
];
const score = scoreTrial(trial, base, split);
assert.deepEqual(score.train, { fixed: 2, broke: 1 });
assert.deepEqual(score.holdout, { fixed: 0, broke: 1 });
assert.equal(score.guardsChanged, 1);
assert.equal(objective(score), 2 - 1 - 0.5 * 1, "objective: fixedTrain - brokeTrain - 0.5 x guardsChanged");
assert.equal(holdoutNet(score), -1);
assert.equal(objective(scoreTrial(base, base, split)), 0, "the base scores 0 against itself");
assert.equal(objective(score, 2), 2 - 1 - 2 * 1, "objective: --guard-cost sets the price of a changed guard");

// ---- suite gate: writing tuned values into weights.js ----
{
  const source = "export const DEFAULT_WEIGHTS = Object.freeze({\r\n  // note\r\n  fooBonus: 60,\r\n  fooBonusCap: 5, // tail\r\n  barFactor: 1.6,\r\n});\r\n";
  const text = applyDefaultsText(source, { fooBonus: 0, barFactor: 3.2 });
  assert.equal(text, source.replace("fooBonus: 60,", "fooBonus: 0,").replace("barFactor: 1.6,", "barFactor: 3.2,"), "applyDefaultsText: exact lines only, CRLF kept, a longer key with the same prefix untouched");
  assert.equal(applyDefaultsText(source, { fooBonusCap: 9 }).includes("fooBonusCap: 9, // tail\r\n"), true, "applyDefaultsText keeps a trailing comment");
  assert.throws(() => applyDefaultsText(source, { missing: 1 }), /no default line for missing/);
  const real = readFileSync(new URL("../planner/weights.js", import.meta.url), "utf8");
  for (const key of Object.keys(DEFAULT_WEIGHTS)) assert.doesNotThrow(() => applyDefaultsText(real, { [key]: DEFAULT_WEIGHTS[key] }), `weights.js has a default line the suite gate can rewrite: ${key}`);
  assert.equal(applyDefaultsText(real, DEFAULT_WEIGHTS), real, "writing the defaults back is a no-op");
}

// ---- candidate values ----
assert.deepEqual(candidateValues(60, 60), [30, 45, 75, 90, 120, 0]);
assert.deepEqual(candidateValues(0.25, 0.25, { allowZero: false }), [0.125, 0.188, 0.313, 0.375, 0.5]);
assert.deepEqual(candidateValues(1, 1), [2, 0], "integer weights stay integers, without repeats");
assert.deepEqual(candidateValues(0, 20), [20], "a zeroed weight is tried back at its default");
assert.equal(diffKey({ b: 1, a: 2 }), diffKey({ a: 2, b: 1 }), "diff keys ignore key order");

// ---- weights override ----
assert.ok(Object.isFrozen(DEFAULT_WEIGHTS));
assert.equal(W, DEFAULT_WEIGHTS, "the defaults are live until something overrides them");
assert.equal(mapScoreCost({ score: 100 }, 5), 15, "default MAP cost: 3 per point");
const inside = withWeightOverrides({ mapPointsPerPenalty: 4, emptyGunEndPenalty: 10 }, () => ({
  map: mapScoreCost({ score: 100 }, 5),
  gun: emptyGunAtEnd({}, [{ source: "strike", isRanged: true, reload: 1 }], [{ slug: "reload", available: true }]),
}));
assert.equal(inside.map, 20, "an override reaches scoring/weights.js");
assert.equal(inside.gun, -10, "an override reaches planner/lookahead.js");
assert.equal(W, DEFAULT_WEIGHTS, "withWeightOverrides restores the defaults");
assert.equal(emptyGunAtEnd({}, [{ source: "strike", isRanged: true, reload: 1 }], [{ slug: "reload", available: true }]), -45);
assert.throws(() => weightsWith({ noSuchWeight: 1 }), /unknown planner weight/);
assert.throws(() => withWeightOverrides({ orphanSetupPenalty: 1 }, () => {
  throw new Error("boom");
}), /boom/);
assert.equal(W, DEFAULT_WEIGHTS, "a throwing fn still restores the weights");
await withWeightOverrides({ orphanSetupPenalty: 33 }, async () => {
  await Promise.resolve();
  assert.equal(W.orphanSetupPenalty, 33, "async fn sees the override");
});
assert.equal(W.orphanSetupPenalty, DEFAULT_WEIGHTS.orphanSetupPenalty, "async fn restores the weights");
const read = new Set();
setWeights({ pointsPerThreat: 9 }, { onRead: (key) => read.add(key) });
assert.equal(W.pointsPerThreat, 9);
mapScoreCost({ score: 100 }, 5);
assert.deepEqual([...read].sort(), ["mapPointsPerPenalty", "pointsPerThreat"], "onRead records each weight consulted");
setWeights(null);
assert.equal(W, DEFAULT_WEIGHTS);
assert.deepEqual(weightDiff({ ...DEFAULT_WEIGHTS, pointsPerThreat: 9 }), { pointsPerThreat: 9 });
