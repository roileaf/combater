// Fair measurement tooling (docs/superpowers/specs/fair-measure-brief.md): anyOf expectations, guard
// judge packets (guard-diff) and accepting judged guards into a new baseline (guard-accept).
import assert from "node:assert/strict";
import { checkExpectations, flattenExpectations } from "../../dev/outcome/expect.js";
import { buildGuardDiff, changedGuards, chunk, packetName } from "../../dev/outcome/guard-diff.mjs";
import { acceptGuards } from "../../dev/outcome/guard-accept.mjs";
import { compactBoard, expertAlternatives } from "../../dev/outcome/judged-turns.mjs";
import { compactSteps } from "../../dev/outcome/node-replay.mjs";

// ---- anyOf ----
{
  const plan = { steps: [{ name: "Stride", slug: "stride" }, { name: "Longbow", source: "strike", suggestedTarget: { name: "Mage 1" } }], danger: { provoked: 0 } };
  const board = { actor: { name: "Archer", endSquare: [4, 4] }, creatures: [] };
  const anyOf = (...options) => ({ kind: "anyOf", options });
  assert.equal(checkExpectations(plan, board, [anyOf([{ kind: "targets", name: "Mage 2" }], [{ kind: "targets", name: "Mage 1" }])]).pass, true, "the second option passes");
  assert.equal(checkExpectations(plan, board, [anyOf([{ kind: "targets", name: "Mage 1" }, { kind: "includes", action: "Fireball" }], [{ kind: "includes", action: "Heal" }])]).pass, false, "an option passes only when all its expectations do");
  const failed = checkExpectations(plan, board, [anyOf([{ kind: "includes", action: "Heal" }], [{ kind: "targets", name: "Mage 2" }])]);
  assert.equal(failed.failures.length, 1, "one failure per anyOf");
  assert.match(failed.failures[0], /^anyOf: no option passes \[1: plan should include Heal \| 2: first attack should target Mage 2/);
  assert.equal(checkExpectations(plan, board, [{ kind: "excludes", action: "Stride" }, anyOf([{ kind: "targets", name: "Mage 1" }])]).pass, false, "plain checks beside anyOf still count");
  assert.equal(checkExpectations(plan, board, [anyOf([anyOf([{ kind: "includes", action: "Heal" }], [{ kind: "includes", action: "Longbow" }])])]).pass, true, "nested anyOf");
  assert.equal(checkExpectations(plan, board, [anyOf()]).pass, false, "anyOf without options fails");
  assert.deepEqual(checkExpectations(plan, board, [{ kind: "targets", name: "Mage 1" }]), { pass: true, failures: [] }, "plain lists behave as before");
  assert.deepEqual(flattenExpectations([{ kind: "endsLoaded" }, anyOf([{ kind: "includes", action: "Reload" }], [anyOf([{ kind: "targets", name: "X" }])])]).map((entry) => entry.kind), ["endsLoaded", "includes", "targets"]);
}

// ---- compact steps ----
{
  const steps = compactSteps({ steps: [{ name: "Stride", actionCost: 1, suggestedTarget: { name: "Ogre" }, destination: { x: 450, y: 250 } }, { name: "Fireball", actionCost: 2, placement: { enemies: [1, 2, 3] } }] }, 100, { width: 1 });
  assert.deepEqual(steps, [{ name: "Stride", target: "Ogre", actions: 1, to: [4, 2] }, { name: "Fireball", actions: 2, catches: 3 }]);
}

// ---- guard diff ----
const baseline = { "run5:a": "Strike→Ogre", "run5:b": "Bless→Me", "run5:c": "Heal→Ally", "run5:w": "Strike→Ogre" };
const results = [
  { id: "run5:a", kind: "guard", first: "Fireball→Ogre", steps: [{ name: "Fireball", target: "Ogre", actions: 2 }], board: { actor: { name: "Me", endSquare: [1, 1] }, creatures: [{ name: "Ogre", reach: 10 }] }, provoked: 0 },
  { id: "run5:b", kind: "guard", first: "Bless→Me", steps: [] },
  { id: "run5:c", kind: "guard", first: "Stride→Ally", steps: [{ name: "Stride" }], unrestorable: true },
  { id: "run5:d", kind: "guard", first: "Stride→Ally", steps: [] },
  { id: "run5:w", kind: "worse", first: "Stride→Ogre", steps: [] },
];
const compare = { results: [{ id: "run5:a", kind: "guard", first: "Strike→Ogre", steps: [{ name: "Strike", target: "Ogre", actions: 1 }], board: { actor: { endSquare: [2, 2] } }, provoked: 1 }] };
const fixtures = [{ id: "run5:a", run: "run5", side: "player", actor: "Me", round: 2, kind: "guard", state: { me: { name: "Me", hp: "10/20", spellcasting: [{ spells: [{ name: "Fireball", text: "long" }] }] }, allies: [{ name: "Ally", ac: 18, hp: "5/20" }], enemies: [{ name: "Ogre", ac: 17, saves: { will: 3 }, health: "50%" }] } }];
const judged = new Map([["run5:a", { expert: { actions: ["Strike Ogre"], alternatives_ok: "Fireball" }, combater: { plan: "Strike→Ogre" }, verdict: { verdict: "same", why: "same strike" } }]]);
{
  assert.deepEqual(changedGuards(results, baseline).map((row) => row.id), ["run5:a"], "only restorable guards that left the baseline's first step; unlisted guards are skipped");
  const [item, ...rest] = buildGuardDiff({ results, compare, baseline, fixtures, judged });
  assert.equal(rest.length, 0);
  assert.equal(item.id, "run5:a");
  assert.deepEqual(item.oldPlan, { first: "Strike→Ogre", steps: [{ name: "Strike", target: "Ogre", actions: 1 }], endSquare: [2, 2], provoked: 1 }, "old steps from the --compare report");
  assert.deepEqual(item.newPlan, { first: "Fireball→Ogre", steps: [{ name: "Fireball", target: "Ogre", actions: 2 }], endSquare: [1, 1], provoked: 0 });
  assert.deepEqual(item.expert, { actions: ["Strike Ogre"], alternatives_ok: "Fireball" });
  assert.equal(item.originalJudging.verdict, "same");
  assert.equal(item.board.enemies[0].ac, undefined, "enemy AC is hidden");
  assert.equal(item.board.enemies[0].saves, undefined, "enemy saves are hidden");
  assert.equal(item.board.enemies[0].reach, 10, "reach from the replay board");
  assert.equal(item.board.allies[0].ac, 18, "ally AC is known");
  assert.equal(item.board.me.spellcasting[0].spells[0].text, undefined, "rules text is dropped");
  const noSteps = buildGuardDiff({ results, compare: { results: [{ id: "run5:a", first: "Strike→Ogre" }] }, baseline, fixtures })[0];
  assert.equal(noSteps.oldPlan.steps, null, "an old report without steps gives the first step only");
  assert.match(noSteps.oldPlan.note, /predates compact steps/);
  assert.equal(noSteps.expert, null);
  const moved = buildGuardDiff({ results, compare: { results: [{ id: "run5:a", first: "Other→Ogre", steps: [] }] }, baseline, fixtures })[0];
  assert.equal(moved.oldPlan.steps, null, "a compare plan that is not the baseline's is not passed off as the old plan");
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(packetName(0), "guard-diff-01.json");
}

// ---- accept ----
{
  const items = [
    { id: "g1", oldPlan: { first: "A" }, newPlan: { first: "A2" } },
    { id: "g2", oldPlan: { first: "B" }, newPlan: { first: "B2" } },
    { id: "g3", oldPlan: { first: "C" }, newPlan: { first: "C2" } },
    { id: "g4", oldPlan: { first: "D" }, newPlan: { first: "D2" } },
    { id: "g5", oldPlan: { first: "E" }, newPlan: { first: "E2" } },
  ];
  const before = { g1: "A", g2: "B", g3: "C", g4: "D", g5: "E", other: "Z" };
  const verdicts = [
    { id: "g1", verdict: "better", why: "kills" },
    { id: "g2", verdict: "Equal", why: "taste" },
    { id: "g3", verdict: "worse", why: "illegal", rules_error: "4 actions" },
    { id: "g5", verdict: "maybe" },
    { id: "stray", verdict: "better" },
  ];
  const result = acceptGuards({ baseline: before, items, verdicts });
  assert.deepEqual(result.baseline, { g1: "A2", g2: "B2", g3: "C", g4: "D", g5: "E", other: "Z" }, "better and equal take the new first step; the rest keep the old one");
  assert.deepEqual(before.g1, "A", "the input baseline is not modified");
  assert.deepEqual(result.worse.map((entry) => entry.id), ["g3"]);
  assert.equal(result.worse[0].rules_error, "4 actions");
  assert.deepEqual(result.unjudged, ["g4"]);
  assert.deepEqual(result.invalid, ["g5: maybe"]);
  assert.deepEqual(result.unknown, ["stray"]);
  assert.deepEqual(result.accepted.map((entry) => entry.verdict), ["better", "equal"]);
}

// ---- judged turns helpers ----
{
  assert.equal(expertAlternatives({ alternatives_ok: "None" }), null);
  assert.equal(expertAlternatives({ alternatives_ok: "Bless + Shield" }), "Bless + Shield");
  assert.equal(expertAlternatives({}), null);
  assert.deepEqual(compactBoard({}).enemies, []);
}
