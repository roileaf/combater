// Fixture set from judged pilot turns (node, run from anywhere):
//   node scripts/dev/outcome/build-fixtures.js C:/tmp/player-pilot
// Writes <root>/fixtures/guards.json (same/equivalent turns) and batch-NN.json inputs for the
// one-time expectation extraction of the worse turns.
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] ?? "C:/tmp/player-pilot";
const RUNS = [["run5", "player"], ["run6", "player"], ["npc1", "npc"]];
const BATCH = 45;
const pad = (n) => String(n).padStart(2, "0");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const list = (value) => (Array.isArray(value) ? value : value?.verdicts ?? Object.values(value ?? {}));

function brief(state) {
  const me = state?.me ?? {};
  const names = (items) => (items ?? []).map((item) => (typeof item === "string" ? item : item?.name)).filter(Boolean);
  const creature = (entry) => ({ name: entry.name, position: entry.position, occupies: entry.occupies, size: entry.size, hp: entry.hp ?? entry.health, reach: entry.reachSeen ?? null, distance: entry.distance });
  return {
    me: { name: me.name, position: me.position, hp: me.hp, speed: me.speed, strikes: (me.strikes ?? []).map((s) => ({ name: s.name, range: s.range, reload: s.reload })), activities: names(me.activities), spells: (me.spellcasting ?? []).flatMap((entry) => names(entry.spells ?? entry.ranks?.flatMap?.((rank) => rank.spells) ?? [])) },
    allies: (state?.allies ?? []).map(creature),
    enemies: (state?.enemies ?? []).map(creature),
  };
}

const guards = [];
const worse = [];
for (const [run, side] of RUNS) {
  const dir = path.join(root, run);
  const turns = new Map(list(read(path.join(dir, "turns.json")).turns ?? read(path.join(dir, "turns.json"))).map((turn) => [turn.id, turn]));
  for (let index = 1; index <= 10; index += 1) {
    const verdictFile = path.join(dir, `verdicts-${pad(index)}.json`);
    if (!fs.existsSync(verdictFile)) continue;
    const compare = new Map(list(read(path.join(dir, `compare-${pad(index)}.json`))).map((entry) => [entry.id, entry]));
    for (const verdict of list(read(verdictFile))) {
      const turn = turns.get(verdict.id);
      if (!turn) continue;
      const base = { id: `${run}:${verdict.id}`, run, side, level: turn.level, group: turn.group, seed: turn.seed, actor: turn.name, round: turn.round, state: turn.state };
      if (verdict.verdict === "same" || verdict.verdict === "equivalent") guards.push({ ...base, kind: "guard", bucket: verdict.category ?? "other", expectations: [] });
      if (verdict.verdict !== "combater_worse") continue;
      const entry = compare.get(verdict.id) ?? {};
      worse.push({ fixture: { ...base, kind: "worse", category: verdict.category ?? "other" }, input: { id: base.id, category: verdict.category, why: verdict.why, rules_error: verdict.rules_error, expert: entry.player, combater: entry.plan, board: brief(turn.state) } });
    }
  }
}
const out = path.join(root, "fixtures");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "guards.json"), JSON.stringify(guards));
fs.writeFileSync(path.join(out, "worse-base.json"), JSON.stringify(worse.map((entry) => entry.fixture)));
for (let start = 0, n = 1; start < worse.length; start += BATCH, n += 1) {
  fs.writeFileSync(path.join(out, `batch-${pad(n)}.json`), JSON.stringify(worse.slice(start, start + BATCH).map((entry) => entry.input), null, 1));
}
console.log(`guards ${guards.length}, worse ${worse.length}, batches ${Math.ceil(worse.length / BATCH)}`);
