// Compare two fixture reports (node): node scripts/dev/outcome/compare-reports.js legacy.json outcome.json
import fs from "node:fs";

const [legacyFile, outcomeFile] = process.argv.slice(2);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const legacy = read(legacyFile);
const outcome = read(outcomeFile);
const rate = (tally) => Object.fromEntries(Object.entries(tally ?? {}).map(([key, { pass, total }]) => [key, `${pass}/${total}`]));
const before = new Map(legacy.results.map((result) => [result.id, result]));
const fixed = [];
const broke = [];
for (const result of outcome.results) {
  const old = before.get(result.id);
  if (!old || result.kind !== "worse" || result.unrestorable || old.unrestorable) continue;
  if (result.pass && !old.pass) fixed.push(result.id);
  if (!result.pass && old.pass) broke.push(`${result.id}: ${result.failures[0] ?? ""}`);
}
const ms = (report) => {
  const values = report.results.map((result) => result.planMs).filter(Number.isFinite).toSorted((a, b) => a - b);
  return { median: values[Math.floor(values.length / 2)], p95: values[Math.floor(values.length * 0.95)] };
};
console.log(JSON.stringify({
  passRate: { legacy: legacy.passRate.toFixed(3), outcome: outcome.passRate.toFixed(3) },
  byBucket: { legacy: rate(legacy.byBucket), outcome: rate(outcome.byBucket) },
  bySide: { legacy: rate(legacy.bySide), outcome: rate(outcome.bySide) },
  guardRegressions: outcome.guardRegressions.length,
  unrestorable: outcome.unrestorable.length,
  planMs: { legacy: ms(legacy), outcome: ms(outcome) },
  fixed: fixed.length,
  broke: broke.length,
  brokeSample: broke.slice(0, 8),
}, null, 1));
