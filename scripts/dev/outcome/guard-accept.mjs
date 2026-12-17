// Accept judged guard changes: a copy of the guard baseline in which every guard judged "better" or
// "equal" takes its new first step. Prints the guards judged "worse": those are the real regressions.
// Brief: docs/superpowers/specs/fair-measure-brief.md (A3).
//
//   node scripts/dev/outcome/guard-accept.mjs --packets <dir> [--verdicts <dir>] --baseline <b.json> --out <b2.json>
//
// Packets: guard-diff-NN.json (guard-diff.mjs); verdicts: guard-verdicts-NN.json, each a list of
// { id, verdict: "better"|"equal"|"worse", why, rules_error }. --verdicts defaults to --packets.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKET_NAME, VERDICT_NAME, baselineMapOf } from "./guard-diff.mjs";

export const VERDICTS = Object.freeze(["better", "equal", "worse"]);

// baseline: id -> first step; items: packet items; verdicts: verdict rows. Pure.
export function acceptGuards({ baseline, items, verdicts }) {
  const next = { ...baseline };
  const packetById = new Map(items.map((item) => [item.id, item]));
  const verdictById = new Map();
  const out = { baseline: next, accepted: [], worse: [], unjudged: [], invalid: [], unknown: [], duplicates: [] };
  for (const row of verdicts) {
    if (!row?.id) continue;
    if (!packetById.has(row.id)) {
      out.unknown.push(row.id);
      continue;
    }
    if (verdictById.has(row.id)) out.duplicates.push(row.id);
    verdictById.set(row.id, row);
  }
  for (const item of items) {
    const row = verdictById.get(item.id);
    if (!row) {
      out.unjudged.push(item.id);
      continue;
    }
    const verdict = String(row.verdict ?? "").toLowerCase();
    if (!VERDICTS.includes(verdict)) {
      out.invalid.push(`${item.id}: ${row.verdict}`);
      continue;
    }
    if (verdict === "worse") {
      out.worse.push({ id: item.id, from: item.oldPlan?.first ?? baseline[item.id], to: item.newPlan?.first, why: row.why ?? "", rules_error: row.rules_error ?? null });
      continue;
    }
    next[item.id] = item.newPlan?.first ?? "";
    out.accepted.push({ id: item.id, verdict, from: item.oldPlan?.first ?? baseline[item.id], to: next[item.id] });
  }
  return out;
}

export function readListDir(dir, pattern) {
  return readdirSync(dir).filter((name) => pattern.test(name)).sort().flatMap((name) => {
    const data = JSON.parse(readFileSync(join(dir, name), "utf8").replace(/^\uFEFF/, ""));
    return Array.isArray(data) ? data : [];
  });
}

export function formatAccept(result) {
  const lines = [`accepted ${result.accepted.length} (better ${result.accepted.filter((entry) => entry.verdict === "better").length}, equal ${result.accepted.filter((entry) => entry.verdict === "equal").length}); worse ${result.worse.length}`];
  if (result.worse.length) lines.push("judged worse (real regressions):", ...result.worse.map((entry) => `  ${entry.id}: ${entry.from} -> ${entry.to} :: ${entry.why}${entry.rules_error ? ` [rules: ${entry.rules_error}]` : ""}`));
  if (result.unjudged.length) lines.push(`unjudged ${result.unjudged.length} (baseline kept): ${result.unjudged.join(", ")}`);
  if (result.invalid.length) lines.push(`invalid verdicts ${result.invalid.length} (baseline kept): ${result.invalid.join(", ")}`);
  if (result.unknown.length) lines.push(`verdicts for ids not in the packets ${result.unknown.length}: ${result.unknown.join(", ")}`);
  if (result.duplicates.length) lines.push(`duplicate verdicts (last one used): ${result.duplicates.join(", ")}`);
  return lines.join("\n");
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = () => argv[(index += 1)];
    if (flag === "--packets") args.packets = next();
    else if (flag === "--verdicts") args.verdicts = next();
    else if (flag === "--baseline") args.baseline = next();
    else if (flag === "--out") args.out = next();
    else throw new Error(`unknown flag ${flag}`);
  }
  for (const key of ["packets", "baseline", "out"]) if (!args[key]) throw new Error(`--${key} is required`);
  args.verdicts ??= args.packets;
  return args;
}

if (process.argv[1] && resolvePath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (resolvePath(args.out) === resolvePath(args.baseline)) throw new Error("--out must differ from --baseline (write a new copy)");
    const source = JSON.parse(readFileSync(args.baseline, "utf8"));
    const items = readListDir(args.packets, PACKET_NAME);
    const verdicts = readListDir(args.verdicts, VERDICT_NAME);
    if (!items.length) throw new Error(`no guard-diff-NN.json packets in ${args.packets}`);
    const result = acceptGuards({ baseline: baselineMapOf(source), items, verdicts });
    const note = `${source.note ? `${source.note}; ` : ""}guard-accept ${new Date().toISOString().slice(0, 10)}: ${result.accepted.length} judged better/equal took the new first step (${args.packets})`;
    writeFileSync(args.out, JSON.stringify({ note, baseline: result.baseline }, null, 1));
    console.log(formatAccept(result));
    console.log(`wrote ${args.out}`);
  } catch (error) {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  }
}
