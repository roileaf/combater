import assert from "node:assert/strict";
import { SUBCLASS_TACTICS } from "../../rules/class-tactics-data/index.js";
import { classTacticAdjustment } from "../../rules/class-tactics.js";

// Every action a subclass lists must score higher for that subclass than for the same class with no
// subclass: a listed routine that does not beat bare is a typo or a cap/slug problem.
const failures = [];
const noActions = [];
let checked = 0;
for (const [subclassSlug, tactic] of Object.entries(SUBCLASS_TACTICS)) {
  const actions = Object.keys(tactic.actions ?? {});
  if (!actions.length) { noActions.push(subclassSlug); continue; }
  const classes = [tactic.classSlug, ...(tactic.classSlugs ?? [])].filter(Boolean);
  const classSlug = classes[0];
  if (!classSlug) { failures.push(`${subclassSlug}: lists actions but names no class`); continue; }
  const own = { classSlug, classSlugs: [classSlug], subclassSlug, subclassSlugs: [subclassSlug] };
  const bare = { classSlug, classSlugs: [classSlug], subclassSlug: "", subclassSlugs: [] };
  for (const slug of actions) {
    const action = { name: slug, slug, traits: [], activityProfile: {} };
    const signals = { traits: [] };
    const ownDelta = classTacticAdjustment(own, action, signals).scoreDelta;
    const bareDelta = classTacticAdjustment(bare, action, signals).scoreDelta;
    checked += 1;
    if (!(ownDelta > bareDelta)) failures.push(`${subclassSlug}/${slug}: own ${ownDelta} vs bare ${bareDelta}`);
  }
}
assert.deepEqual(failures, [], `subclass actions that do not beat bare:\n${failures.join("\n")}`);
assert.ok(checked > 0, "some subclass actions were checked");
console.log(`class-smoke: ${noActions.length} subclasses list no own actions (${checked} own actions checked)${process.env.COMBATER_VERBOSE ? `: ${noActions.join(", ")}` : ""}`);
console.log("Subclass own-actions tests passed.");
