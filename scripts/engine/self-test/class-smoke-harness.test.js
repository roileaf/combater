import assert from "node:assert/strict";
import { runPlannerQualityLab } from "../planner/quality-lab.js";
import { CATALOG_BY_CLASS, smokeScenario } from "./class-smoke/harness.js";

const sniper = smokeScenario({
  id: "gunslinger-sniper-aim",
  classSlug: "gunslinger",
  subclassSlug: "way-of-the-sniper",
  level: 9,
  enemies: [{ id: "orc", name: "Orc", distance: 50, ac: 24, hp: 60 }],
  strikes: [{ id: "arquebus", name: "Arquebus", ranged: true, increment: 150, reload: 1, averageDamage: 14 }],
  actions: [{ slug: "snipers-aim", actionCost: 2 }],
  expect: { anyPlans: [{ includes: ["snipers-aim"] }] },
});
assert.ok(sniper.candidates.every((candidate) => Number.isFinite(candidate.score)), "candidates are scored");
const report = runPlannerQualityLab([sniper]);
assert.equal(report.passed, true, report.scenarios[0].failures.join("\n"));
assert.equal(report.scenarios[0].metrics.deterministic, true);

assert.throws(
  () => smokeScenario({ id: "x", classSlug: "gunslinger", level: 1, enemies: [], strikes: [], actions: ["no-such-action"], expect: {} }),
  /gunslinger has no catalog action no-such-action/,
);
assert.throws(
  () => smokeScenario({ id: "x", classSlug: "not-a-class", level: 1, enemies: [], strikes: [], actions: [], expect: {} }),
  /not-a-class has no catalog signature actions/,
);
assert.throws(
  () => smokeScenario({ id: "x", classSlug: "gunslinger", level: 9, enemies: [], strikes: [], actions: ["snipers-aim"], expect: {} }),
  /gunslinger action snipers-aim needs an explicit actionCost/,
);

// The two-action cost is real: Aim takes the whole turn budget minus one action.
const aimPlan = report.scenarios[0].topPlan;
assert.ok(aimPlan.totalCost <= 3, "plan stays inside the budget");
assert.equal(sniper.candidates.find((c) => c.id === "snipers-aim").actionCost, 2);

// Empty gun: the first shot costs a Reload action too (2 total, summary Reload -> Pistol), melee strikes get no load state.
const empty = smokeScenario({
  id: "gunslinger-empty-gun",
  classSlug: "gunslinger",
  level: 9,
  enemies: [{ id: "orc", name: "Orc", distance: 30, ac: 24, hp: 60 }],
  strikes: [{ id: "pistol", name: "Pistol", ranged: true, increment: 60, reload: 1, loaded: false, averageDamage: 9 }],
  actions: [],
  expect: { rankedPlans: [{ rank: 1, includes: ["strike-pistol"], totalCost: 2 }] },
});
const emptyReport = runPlannerQualityLab([empty]);
assert.equal(emptyReport.passed, true, emptyReport.scenarios[0].failures.join("\n"));
assert.equal(emptyReport.scenarios[0].metrics.deterministic, true);
assert.match(emptyReport.scenarios[0].topPlan.summary, /Reload/, "the first shot pays for the Reload");
const pistol = empty.candidates.find((c) => c.source === "strike");
assert.equal(pistol.startsUnloaded, true);
assert.equal(pistol.startsLoaded, undefined);
const melee = smokeScenario({ id: "m", classSlug: "fighter", level: 1, enemies: [{ id: "o", name: "O", distance: 5, hp: 10 }], strikes: [{ id: "sword", name: "Sword" }], actions: [], expect: {} });
assert.equal(melee.candidates[0].startsLoaded, undefined);

// A heal on a wounded ally keeps its suggestedTarget (the whole scored result is kept).
const heal = smokeScenario({
  id: "champion-lay-on-hands",
  classSlug: "champion",
  level: 5,
  enemies: [{ id: "orc", name: "Orc", distance: 20, hp: 40 }],
  allies: [{ id: "cleric", name: "Cleric", distance: 5, hp: 4, maxHp: 40, hpPercent: 0.1 }],
  strikes: [],
  actions: [{ slug: "lay-on-hands", actionCost: 1 }],
  expect: {},
});
const lay = heal.candidates.find((c) => c.id === "lay-on-hands");
assert.ok(lay?.suggestedTarget, "lay on hands is kept with a suggestedTarget");
assert.equal(lay.suggestedTarget.id, "cleric");

for (const [slug, catalog] of Object.entries(CATALOG_BY_CLASS)) {
  assert.ok(Array.isArray(catalog) && catalog.length, `${slug} catalog is non-empty`);
}

console.log("Class smoke harness tests passed.");
