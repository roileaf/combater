// Dev-only: reads the class sweep's journal pages and groups what went wrong, per class and subclass.
//   const a = await import("/modules/pf2e-combater/scripts/dev/class-sweep/analyze.js");
//   const report = a.analyzeSweep();   // plain object, JSON-safe
function pageRecord(page) {
  const text = new DOMParser().parseFromString(page.text.content, "text/html").documentElement.textContent;
  try { return JSON.parse(text); } catch { return null; }
}

// One label per kind of trouble a step can show, so steps group across fights.
const STEP_ISSUES = [
  [/roll timed out/, "attack roll stalled (weapon not ready to fire?)"],
  [/executor timed out/, "action executor stalled"],
  [/not simulated/, "harness: spell effect not simulated"],
  [/no target resolved|no target/, "step had no target"],
  [/nothing to apply/, "step did nothing"],
  [/needs-choice/, "step needed a choice"],
  [/ERROR/, "error thrown"],
  [/failed/, "step failed"],
];

function stepIssue(step) {
  return STEP_ISSUES.find(([pattern]) => pattern.test(String(step)))?.[1] ?? null;
}

// Plan text "A→X | B→Y" into action names.
function planActions(plan) {
  return String(plan ?? "").split(" | ").map((part) => part.split("→")[0].replace(/^.* -> /, "").trim()).filter(Boolean);
}

export function analyzeSweep(journalName = "Combater Class Sweep (feats)") {
  const book = game.journal.getName(journalName);
  const records = (book?.pages.contents ?? []).map(pageRecord).filter(Boolean);
  const builds = new Map();
  const fights = [];
  for (const record of records) {
    const partyNames = record.party.map((member) => member.name);
    fights.push({ level: record.level, group: record.group, winner: record.winner, seconds: record.seconds, enemies: record.enemies, party: partyNames });
    for (const member of record.party) {
      const stats = record.characters[member.name];
      if (!stats) continue;
      const key = member.name;
      const build = builds.get(key) ?? {
        name: key, cls: member.cls, subclass: member.subclass, level: member.level,
        fights: 0, turns: 0, idle: 0, unspent: 0, damage: 0, taken: 0, downs: 0, maxPlanMs: 0, planMsTotal: 0,
        issues: {}, actions: {}, repeated: 0, prompts: {}, samples: [],
      };
      build.fights += 1;
      build.turns += stats.turns;
      build.idle += stats.idle;
      build.unspent += stats.unspent;
      build.damage += stats.damage;
      build.taken += stats.taken ?? 0;
      build.downs += stats.down ? 1 : 0;
      build.maxPlanMs = Math.max(build.maxPlanMs, stats.maxPlanMs);
      build.planMsTotal += stats.avgPlanMs * stats.turns;
      const turns = record.log.filter((entry) => entry.name === key && !entry.skipped);
      let previous = null;
      for (const turn of turns) {
        for (const action of planActions(turn.plan)) build.actions[action] = (build.actions[action] ?? 0) + 1;
        if (previous && previous === turn.plan) build.repeated += 1;
        previous = turn.plan;
        for (const step of turn.steps ?? []) {
          const issue = stepIssue(step);
          if (!issue) continue;
          build.issues[issue] = (build.issues[issue] ?? 0) + 1;
          if (build.samples.length < 4) build.samples.push(`L${record.level} ${record.group} R${turn.round}: ${String(step).slice(0, 160)}`);
        }
      }
      builds.set(key, build);
    }
    for (const prompt of record.prompts ?? []) {
      // Prompts are not tied to a character in the record; count them on the fight's party.
      for (const name of partyNames) {
        const build = builds.get(name);
        if (build) build.prompts[prompt] = (build.prompts[prompt] ?? 0) + 1 / partyNames.length;
      }
    }
  }
  const list = [...builds.values()].map((build) => ({
    ...build,
    avgDamagePerTurn: Math.round((build.damage / Math.max(1, build.turns)) * 10) / 10,
    avgPlanMs: Math.round(build.planMsTotal / Math.max(1, build.turns)),
  }));
  return { fights, builds: list };
}
