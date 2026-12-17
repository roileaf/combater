import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";
import { readActionCost } from "../../readers/action/reader.js";
import { buildTurnPlans } from "../planner.js";
import { smokeScenario } from "./class-smoke/harness.js";

function feat(name, slug, text) {
  return { name, type: "feat", system: { slug, level: { value: 1 }, traits: { value: ["gunslinger"] }, description: { value: text }, actionType: { value: "action" }, actions: { value: 2 } } };
}
function profileOf(name, slug, text) {
  const it = feat(name, slug, text);
  return classifySystemAction(it, readActionCost(it))?.activityProfile ?? {};
}

// (a) Reload THEN Strike (Risky Reload, Final Shot, Reloading Trick) ends with an empty gun: it is not
// a "Strike, then reload". Strike-then-reload text keeps reload: true.
const risky = profileOf("Risky Reload", "risky-reload", "<p><strong>Requirements</strong> You're wielding a firearm.</p><p>Interact to reload a firearm, then make a Strike with that firearm. If the Strike fails, the firearm misfires.</p>");
assert.equal(risky.reloadsBeforeOwnStrike, true, "Risky Reload reloads before its own Strike");
assert.notEqual(risky.reload, true, "Risky Reload is not Strike-then-reload");
assert.equal(risky.includesStrike, true);
const strikeThenReload = profileOf("Strike And Load", "strike-and-load", "<p>Make a Strike, then Interact to reload.</p>");
assert.equal(strikeThenReload.reload, true, "Strike then reload keeps reload: true");
assert.notEqual(strikeThenReload.reloadsBeforeOwnStrike, true);
const trick = profileOf("Reloading Trick", "reloading-trick", "<p>You Interact to reload your firearm, and then attempt a ranged Strike against a creature.</p>");
assert.equal(trick.reloadsBeforeOwnStrike, true, "Reloading Trick reloads before its Strike");

// (b) Planner: Risky Reload brings its own load, fires, and leaves the gun empty. A shot after it with
// no Reload in between fires an empty gun -- whether the pistol started empty or loaded.
function riskyPlans(loaded) {
  const scenario = smokeScenario({
    id: `risky-reload-${loaded ? "loaded" : "empty"}-pistol`,
    classSlug: "gunslinger",
    level: 9,
    enemies: [{ id: "orc", name: "Orc", distance: 10, ac: 24, hp: 80 }],
    strikes: [{ id: "pistol", name: "Pistol", ranged: true, increment: 40, reload: 1, loaded, averageDamage: 12 }],
    actions: [],
    expect: {},
  });
  scenario.candidates.push({
    id: "risky-reload", name: "Risky Reload", slug: "risky-reload", actionCost: 1, source: "system-inferred", executable: "open-item",
    role: "damage", averageDamage: 14, score: 400, confidence: "high", reason: "Reload and shoot.", available: true,
    activityProfile: { ...(globalThis.RISKY_PROFILE_OVERRIDE ?? risky) },
  });
  return buildTurnPlans(scenario.context, scenario.candidates, { reservedSteps: [], includeCoverage: false, approachCandidates: [] });
}
for (const loaded of [false, true]) {
  const plans = riskyPlans(loaded);
  assert.ok(plans.length > 0, "plans exist");
  const bad = [];
  let plannable = false;
  for (const plan of plans) {
    const names = (plan.steps ?? []).map((step) => step.name);
    const riskyIndex = names.indexOf("Risky Reload");
    if (riskyIndex < 0) continue;
    plannable = true;
    // After Risky Reload the gun is empty: a later plain Pistol shot is an empty-gun shot ("Reload -> Pistol" pays its Reload).
    if (names.slice(riskyIndex + 1).includes("Pistol")) bad.push(names.join(" | "));
  }
  assert.deepEqual(bad, [], `no plan shoots the empty pistol after Risky Reload (loaded start: ${loaded}): ${bad.join(" ;; ")}`);
  assert.ok(plannable, `Risky Reload is still plannable (loaded start: ${loaded})`);
}
// A legal plan stays on offer: Pistol before Risky Reload, or the Pistol shot paying its own Reload after it.
{
  const lines = riskyPlans(false).map((plan) => (plan.steps ?? []).map((step) => step.name).join(" | "));
  assert.ok(lines.some((line) => /Risky Reload \| Reload -> Pistol|Pistol \| Risky Reload/.test(line)), `a legal Risky Reload plan with the pistol exists: ${lines.join(" ;; ")}`);
}
// readsAsRangedStrike: "attempt a ranged Strike" is the actor's ranged Strike; allies who each / then / also
// make one are not.
const attempt = profileOf("Attempt Shot", "attempt-shot", "<p>You steady yourself and attempt a ranged Strike against a creature.</p>");
assert.equal(attempt.backingStrikeFilter, "ranged", "attempt a ranged Strike reads as ranged");
const alliesEach = profileOf("Rally Fire", "rally-fire", "<p>Make a Strike with your sword. Your allies can each make a ranged Strike against the target.</p>");
assert.notEqual(alliesEach.backingStrikeFilter, "ranged", "allies each making a ranged Strike is not the actor's");
const companionThen = profileOf("Pack Fire", "pack-fire", "<p>Make a Strike with your sword. Your companion can then make a ranged Strike against the target.</p>");
assert.notEqual(companionThen.backingStrikeFilter, "ranged", "a companion then making a ranged Strike is not the actor's");

console.log("Reload before strike tests passed.");
