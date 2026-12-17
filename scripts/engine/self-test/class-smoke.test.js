import assert from "node:assert/strict";
import { CLASS_TRAITS } from "../../dev/coverage.js";
import { withFreeSetupsKept } from "../planner/rules.js";
import { runPlannerQualityLab } from "../planner/quality-lab.js";
import { actorInBattleForm } from "../../rules/battle-forms.js";
import { smokeScenario } from "./class-smoke/harness.js";
import { buildTurnPlans } from "../planner.js";
import { BLUNDER_SCENARIOS, CLASS_SMOKE_SCENARIOS, EQUAL_PROVOKE_BOARD, EQUAL_PROVOKE_CONTROL_BOARD, IMMUNE_BOARD, PROVOKE_BOARD, PROVOKE_CONTROL_BOARD } from "./class-smoke/scenarios.js";

// Every class has a core-loop scenario, and the planner plays that class's signature turn on it.
const missing = [...CLASS_TRAITS].filter((slug) => !CLASS_SMOKE_SCENARIOS.some((spec) => spec.classSlug === slug));
assert.deepEqual(missing, [], `classes without a core-loop smoke scenario: ${missing.join(", ")}`);

const report = runPlannerQualityLab(CLASS_SMOKE_SCENARIOS.map(smokeScenario));
const failures = report.scenarios
  .filter((scenario) => !scenario.passed)
  .map((scenario) => `${scenario.id} (top plan: ${scenario.topPlan?.summary ?? "none"}): ${scenario.failures.join("; ")}`);
assert.equal(report.passed, true, failures.join("\n"));
for (const scenario of report.scenarios) {
  assert.equal(scenario.metrics.deterministic, true, `${scenario.id} is not deterministic`);
}

// A free action that recovers a spell slot (Drain Bonded Item) leads the turn, like any free setup:
// it only pays off before a slotted spell, and the search adds candidates after the ones already in the plan.
const drain = { id: "drain", actionCost: 0, score: 64, role: "resource-recovery", activityProfile: { recoversSpellResource: true } };
const spell = { id: "fireball", actionCost: 2, score: 212, role: "damage", source: "spell-curated" };
assert.equal(withFreeSetupsKept([spell, drain], [spell, drain])[0].id, "drain", "a free spell-slot recovery leads");

// An NPC "recharge" free action carries the same flag, but the orphan rule exempts it: it must not be forced to lead.
const recharge = { id: "recharge", actionCost: 0, score: 64, role: "resource-recovery", activityProfile: { recoversSpellResource: true, npcFamily: "recharge" } };
assert.equal(withFreeSetupsKept([spell, recharge], [spell, recharge])[0].id, "fireball", "an NPC recharge does not lead");
// Bond Conservation costs an action, so it is not a free setup either.
const bond = { id: "bond-conservation", actionCost: 1, score: 64, role: "resource-recovery", activityProfile: { recoversSpellResource: true } };
assert.equal(withFreeSetupsKept([spell, bond], [spell, bond])[0].id, "fireball", "a 1-action recovery does not lead");

// Clear-blunder scenarios: the planner never makes an obvious mistake, and each temptation is real.
const blunderReport = runPlannerQualityLab(BLUNDER_SCENARIOS.map(smokeScenario));
const blunderFailures = blunderReport.scenarios
  .filter((scenario) => !scenario.passed)
  .map((scenario) => `${scenario.id} (top plan: ${scenario.topPlan?.summary ?? "none"}): ${scenario.failures.join("; ")}`);
assert.equal(blunderReport.passed, true, blunderFailures.join("\n"));
for (const scenario of blunderReport.scenarios) {
  assert.equal(scenario.metrics.deterministic, true, `${scenario.id} is not deterministic`);
}

function topPlans(board, n = 3) {
  const scenario = smokeScenario({ id: "blunder-probe", ...board });
  return { scenario, plans: buildTurnPlans(scenario.context, scenario.candidates, {}).slice(0, n) };
}
const stepIds = (plan) => plan.steps.map((step) => step.id).join(" > ");

// Known-immune target: no top-3 plan Dazes the golem. The same board with the immunity removed Dazes it,
// so the golem really is the tempting mark.
{
  const { plans } = topPlans(IMMUNE_BOARD);
  const dazeTargets = plans.flatMap((plan) => plan.steps.filter((step) => step.id === "spell-daze").map((step) => step.suggestedTarget?.id));
  assert.ok(dazeTargets.length > 0, "the immune board has a Daze to place");
  assert.ok(!dazeTargets.includes("golem"), `a top plan Dazes the immune golem: ${plans.map(stepIds).join(" | ")}`);
  const notImmune = { ...IMMUNE_BOARD, enemies: [{ ...IMMUNE_BOARD.enemies[0], immunities: [] }, IMMUNE_BOARD.enemies[1]] };
  const control = topPlans(notImmune, 1).plans[0];
  assert.equal(control.steps.find((step) => step.id === "spell-daze")?.suggestedTarget?.id, "golem", "without the immunity the golem is the Daze target (the temptation is real)");
}

// Free provoke: with no Reactive Strike the charge at the archer is a close runner-up (the temptation; since
// Strikes after Rage are priced as raging Strikes, Rage + two Strikes edges it, 446 to 425); with it, the same
// board prices the charge as provoking and keeps it well behind.
{
  const { plans } = topPlans(PROVOKE_CONTROL_BOARD, 2);
  const charge = plans.find((plan) => plan.steps.some((step) => step.id === "sudden-charge"));
  assert.ok(charge && !(charge.danger?.provoked > 0) && charge.score > plans[0].score - 40, `the unguarded control's charge is a close, unprovoked runner-up: ${plans.map(stepIds).join(" | ")}`);
}

// Equal-value provoke board (no Rage): the full-budget preference in comparePlanQuality must not carry a
// plan through a Reactive Strike. The charge plan (274, one provoke) is still a scored candidate, but the
// safe 2-action Strike pair (329) is the top plan; without Reactive Strike the same board charges (349).
{
  const { plans } = topPlans(EQUAL_PROVOKE_BOARD, 5);
  const top = plans[0];
  assert.ok(!(top.danger?.provoked > 0), `the top plan provokes a Reactive Strike at equal value: ${plans.map(stepIds).join(" | ")}`);
  assert.ok(!top.steps.some((step) => step.id === "sudden-charge"), `the top plan charges through the guard: ${stepIds(top)}`);
  const provoking = plans.find((plan) => plan.steps.some((step) => step.id === "sudden-charge") && plan.totalCost === 3);
  assert.equal(provoking?.danger?.provoked, 1, "the charge plan is priced as provoking one Reactive Strike");
  const control = topPlans(EQUAL_PROVOKE_CONTROL_BOARD, 1).plans[0];
  assert.ok(control.steps.some((step) => step.id === "sudden-charge") && control.totalCost === 3, "without Reactive Strike the same board charges and uses all 3 actions");
  assert.ok(provoking.score < control.score - 60, "the Reactive Strike penalty is applied to the charge plan");
}

// The 15 HP archer board (Rage available) stays a fair play with the penalty priced in: the charge plans
// are scored below the safe Rage + Strikes turn (323 and 309 against 378) and the safe turn is still first.
{
  const { plans } = topPlans(PROVOKE_BOARD, 6);
  assert.equal(stepIds(plans[0]), "rage > strike-sword > strike-sword-map-1", `the archer board's top plan changed: ${plans.map(stepIds).join(" | ")}`);
  const charges = plans.filter((plan) => plan.steps.some((step) => step.id === "sudden-charge"));
  assert.ok(charges.length > 0 && charges.every((plan) => plan.danger?.provoked === 1), "the archer board's charge plans are priced as provoking");
  assert.ok(charges.every((plan) => plan.score < plans[0].score), "the provoke penalty is priced into the charge plans' score");
}

// A provoking full turn keeps half the full-budget margin (r11 replay: an Archer Sentry's Stride Away -> Longbow
// turn, 304 with one provoke, lost to Demoralize + 2 Longbows at 258). Full against full, a provoke that still
// clears the safe turn by more than half the margin after its priced cost wins; a narrow lead does not.
{
  const scenario = smokeScenario({ id: "provoke-full-vs-full", ...PROVOKE_BOARD });
  const boosted = (bump) => buildTurnPlans(scenario.context, scenario.candidates.map((candidate) => (candidate.id === "sudden-charge" ? { ...candidate, score: candidate.score + bump } : candidate)), {});
  // Bumps are measured from the unboosted gap between the safe full turn and the full charge turn.
  const base = boosted(0);
  const gap = base.find((plan) => !(plan.danger?.provoked > 0) && plan.totalCost === 3).score
    - base.find((plan) => plan.steps.some((step) => step.id === "sudden-charge") && plan.totalCost === 3).score;
  const clearLead = boosted(gap + 45);
  const leadCharge = clearLead.find((plan) => plan.steps.some((step) => step.id === "sudden-charge") && plan.totalCost === 3);
  const safeFull = clearLead.find((plan) => !(plan.danger?.provoked > 0) && plan.totalCost === 3);
  assert.ok(leadCharge.score - safeFull.score > 30, `probe setup: the charge leads the safe full turn by more than 30 (${leadCharge.score} vs ${safeFull.score})`);
  assert.ok(clearLead[0].steps.some((step) => step.id === "sudden-charge"), `a provoking full turn far ahead of the safe full turn wins: ${clearLead.slice(0, 3).map((plan) => `${plan.score} ${stepIds(plan)}`).join(" | ")}`);
  const narrow = boosted(gap + 15);
  assert.ok(!(narrow[0].danger?.provoked > 0), `a provoking full turn only narrowly ahead does not win: ${narrow.slice(0, 3).map((plan) => `${plan.score} ${stepIds(plan)}`).join(" | ")}`);
}

// The full-budget preference still works without danger: on the unguarded board a 3-action plan beats a 2-action
// plan that scores a point higher, and the margin is finite (a far better 2-action plan still wins).
{
  const scenario = smokeScenario({ id: "full-budget-probe", ...EQUAL_PROVOKE_CONTROL_BOARD });
  const boosted = (bump) => buildTurnPlans(scenario.context, scenario.candidates.map((candidate) => (candidate.id.startsWith("strike") ? { ...candidate, score: candidate.score + bump } : candidate)), {});
  const near = boosted(20);
  const twoAction = near.find((plan) => plan.totalCost === 2 && plan.steps.every((step) => step.id.startsWith("strike")));
  assert.ok(twoAction && twoAction.score > near[0].score, `the 2-action Strike pair scores higher than the top plan: ${near.slice(0, 3).map((plan) => `${plan.score} ${stepIds(plan)}`).join(" | ")}`);
  assert.equal(near[0].totalCost, 3, `a near-equal 3-action turn beats the higher-scoring 2-action plan: ${stepIds(near[0])}`);
  assert.equal(near[0].danger?.provoked ?? 0, 0, "the full-budget winner carries no provoke");
  assert.equal(boosted(100)[0].totalCost, 2, "a clearly better 2-action plan still wins");
}

// Dying ally: the dying condition drives the save. The same ally merely hurt (20 of 40, alive) is not
// healed in the rank 1 plan, Strikes win.
{
  const dying = BLUNDER_SCENARIOS.find((spec) => spec.id === "blunder-dying-ally");
  const hurt = { ...dying, allies: [{ ...dying.allies[0], hp: 20, hpPercent: 0.5, conditions: { slugs: [], values: {} } }] };
  assert.ok(topPlans(dying, 1).plans[0].steps.some((step) => step.id === "lay-on-hands"), "the dying ally is healed");
  assert.ok(!topPlans(hurt, 1).plans[0].steps.some((step) => step.id === "lay-on-hands"), "a merely hurt ally is not healed first");
}

// Wasted turn: the scratched-ally heal is a live candidate that the Strikes still beat.
{
  const wasted = BLUNDER_SCENARIOS.find((spec) => spec.id === "blunder-wasted-turn");
  const { scenario } = topPlans(wasted, 1);
  assert.ok(scenario.candidates.some((candidate) => candidate.id === "lay-on-hands"), "the heal is a scored candidate, not pre-filtered");
}
// Runesmith Invoke Rune needs a rune on the target: with no Trace Rune in the kit and no rune on the orc, Invoke is
// never planned (no free damage). A rune already on the target (a traced rune from last turn) unlocks it without a Trace.
{
  const board = { classSlug: "runesmith", level: 3, enemies: [{ id: "orc", name: "Orc", distance: 5, ac: 22, hp: 40 }], strikes: [{ id: "sword", name: "Longsword", averageDamage: 8 }], actions: [{ slug: "invoke-rune", actionCost: 1 }] };
  const bare = topPlans(board, 20);
  assert.ok(bare.plans.length > 0, "the bare runesmith board has plans");
  assert.ok(bare.plans.every((plan) => !plan.steps.some((step) => step.id === "invoke-rune")), `Invoke Rune is planned with no rune on the target: ${bare.plans.map(stepIds).join(" | ")}`);
  const withRune = { ...board, enemies: [{ ...board.enemies[0], effects: [{ slug: "traced-rune" }] }] };
  assert.ok(topPlans(withRune, 10).plans.some((plan) => plan.steps.some((step) => step.id === "invoke-rune")), "an existing rune on the target unlocks Invoke Rune without a Trace");
  // The damage is priced by level: 1 + floor((level - 1) / 2) d8, 85% for the basic save.
  const score = (level) => topPlans({ ...withRune, level }, 10).plans.flatMap((plan) => plan.steps).find((step) => step.id === "invoke-rune")?.score ?? 0;
  assert.ok(score(9) > score(3) && score(3) > score(1), `Invoke Rune damage grows with level: ${[1, 3, 9].map(score).join(" < ")}`);
}

// Runes are not exclusive (unlike the one hunted prey): a rune already on A stays invokable after a Trace on B.
{
  const two = { classSlug: "runesmith", level: 3, enemies: [
    { id: "a", name: "Alpha", distance: 5, ac: 22, hp: 40, effects: [{ slug: "traced-rune" }] },
    { id: "b", name: "Bravo", distance: 5, ac: 22, hp: 40 },
  ], strikes: [{ id: "sword", name: "Longsword", averageDamage: 8 }], actions: [{ slug: "trace-rune", actionCost: 1 }, { slug: "invoke-rune", actionCost: 1 }] };
  const { plans } = topPlans(two, 40);
  const traceBThenInvokeA = plans.some((plan) => {
    const trace = plan.steps.findIndex((step) => step.id === "trace-rune" && step.suggestedTarget?.id === "b");
    return trace >= 0 && plan.steps.some((step, index) => index > trace && step.id === "invoke-rune" && step.suggestedTarget?.id === "a");
  });
  assert.ok(traceBThenInvokeA, `rune on A, Trace on B, Invoke on A is not plannable: ${plans.slice(0, 10).map(stepIds).join(" | ")}`);
}

// Level 1 margin: Trace > Strike > Invoke only just beats Trace > Strike > Strike (460 vs 458), so pin both scores.
{
  const l1 = { classSlug: "runesmith", level: 1, enemies: [{ id: "orc", name: "Orc", distance: 5, ac: 22, hp: 40 }], strikes: [{ id: "sword", name: "Longsword", averageDamage: 8 }], actions: [{ slug: "trace-rune", actionCost: 1 }, { slug: "invoke-rune", actionCost: 1 }] };
  const { plans } = topPlans(l1, 6);
  assert.equal(stepIds(plans[0]), "trace-rune > strike-sword > invoke-rune", `level 1 melee top plan: ${plans.map(stepIds).join(" | ")}`);
  const strikes = plans.find((plan) => stepIds(plan) === "trace-rune > strike-sword > strike-sword-map-1");
  assert.ok(strikes && plans[0].score > strikes.score && plans[0].score - strikes.score <= 12, `level 1 margin drifted: ${plans[0].score} vs ${strikes?.score}`);
}

// Battle forms: a form's Strikes replace the caster's, so a Strike planned after the form is priced with the
// form's damage for the rank cast (Animal Form rank 3: about 14), and the form itself earns a modest temp HP credit.
{
  const formBoard = CLASS_SMOKE_SCENARIOS.find((spec) => spec.id === "druid-animal-form-strikes");
  const formStrike = (plans) => {
    for (const plan of plans) {
      const form = plan.steps.findIndex((step) => step.id === "spell-animal-form");
      const strike = plan.steps.findIndex((step, index) => index > form && step.id.startsWith("strike-sword"));
      if (form >= 0 && strike >= 0) return plan.steps[strike];
    }
    return null;
  };
  const plain = topPlans({ ...formBoard, spells: [] }, 1).plans[0].steps[0];
  const boosted = formStrike(topPlans(formBoard, 20).plans);
  assert.ok(boosted && boosted.score >= plain.score + 10, `a Strike after Animal Form is priced with the form's damage: ${boosted?.score} vs ${plain.score}`);
  // A Strike BEFORE the form is still the caster's own: the form is not taken yet.
  const before = topPlans(formBoard, 20).plans.flatMap((plan) => {
    const form = plan.steps.findIndex((step) => step.id === "spell-animal-form");
    return plan.steps.filter((step, index) => index < form && step.id.startsWith("strike-sword"));
  });
  assert.ok(before.every((step) => step.score <= plain.score + 1), "a Strike before the form is not boosted");
  // A higher rank hits harder (rank 2: 2d8+1, rank 4: 2d8+9).
  const rankScore = (rank) => formStrike(topPlans({ ...formBoard, spells: [{ ...formBoard.spells[0], rank }] }, 20).plans)?.score ?? 0;
  assert.ok(rankScore(4) > rankScore(3) && rankScore(3) > rankScore(2), `form Strike damage grows with rank: ${[2, 3, 4].map(rankScore).join(" < ")}`);
  // Already in the form (an active effect): its Strikes are the form's own, the Strike is not boosted again, and casting it again is not credited.
  const worn = { ...formBoard, effects: ["effect-animal-form"] };
  const wornPlain = topPlans({ ...worn, spells: [] }, 1).plans[0].steps[0];
  const wornForm = formStrike(topPlans(worn, 20).plans);
  assert.ok(!wornForm || wornForm.score <= wornPlain.score + 1, `someone already in form is boosted again: ${wornForm?.score} vs ${wornPlain.score}`);
  // Wild Shape (Untamed Form) takes the Animal Form shapes at rank ceil(level / 2): level 7 is rank 4.
  const wildShape = { classSlug: "druid", level: 7, enemies: formBoard.enemies, strikes: formBoard.strikes, actions: [{ slug: "wild-shape", actionCost: 2 }] };
  const wsPlans = topPlans(wildShape, 20).plans;
  const wsStrike = wsPlans.flatMap((plan) => plan.steps.filter((step, index) => index > plan.steps.findIndex((s) => s.id === "wild-shape") && plan.steps.some((s) => s.id === "wild-shape") && step.id.startsWith("strike-sword")))[0];
  assert.ok(wsStrike && wsStrike.score >= plain.score + 10, `a Strike after Wild Shape is priced with the form's damage: ${wsStrike?.score} vs ${plain.score}`);
  // Worn Wild Shape: the Wild Shape step stays in the plans (it is not blocked), and the Strike after it is not boosted again.
  const afterWildShape = (board) => topPlans(board, 30).plans.map((plan) => {
    const form = plan.steps.findIndex((step) => step.id === "wild-shape");
    return form >= 0 ? plan.steps.find((step, index) => index > form && step.id.startsWith("strike-sword")) : null;
  }).find(Boolean) ?? null;
  const wornShape = { ...wildShape, effects: ["spell-effect-wild-shape"] };
  const wornShapePlain = topPlans({ ...wornShape, actions: [] }, 1).plans[0].steps[0];
  const wornShapeStrike = afterWildShape(wornShape);
  assert.ok(wornShapeStrike, "a worn Wild Shape still has a Wild Shape plan to compare");
  assert.equal(wornShapeStrike.score, wornShapePlain.score, "the Strike after Wild Shape, already in Wild Shape, is not boosted again");
  // The real pf2e signal is enough on its own: actor.flags.pf2e.battleForm, with no form effect slug at all.
  const flagged = { ...wildShape, battleForm: true };
  assert.ok(afterWildShape(flagged), "a flagged actor still has a Wild Shape plan to compare");
  assert.equal(afterWildShape(flagged).score, topPlans({ ...flagged, actions: [] }, 1).plans[0].steps[0].score, "a battleForm flag alone counts as already in form");
  assert.ok(actorInBattleForm({ battleForm: true }) && actorInBattleForm({ combatState: { battleForm: true } }) && !actorInBattleForm({ effects: [{ slug: "effect-rage" }] }), "actorInBattleForm reads the flag first, effect slugs as fallback");
  // Battle-form Strikes are melee only: a bow is not usable after the form (see battle-form-legality.test.js).
  const bowBoard = { ...formBoard, enemies: [{ ...formBoard.enemies[0], distance: 30 }], strikes: [{ id: "bow", name: "Shortbow", ranged: true, increment: 60, averageDamage: 6 }] };
  const bowPlain = topPlans({ ...bowBoard, spells: [] }, 1).plans[0].steps[0];
  const bowAfterForm = topPlans(bowBoard, 30).plans.map((plan) => {
    const form = plan.steps.findIndex((step) => step.id === "spell-animal-form");
    return form >= 0 ? plan.steps.find((step, index) => index > form && step.id.startsWith("strike-bow")) : null;
  }).find(Boolean);
  assert.equal(bowAfterForm, undefined, "a bow Strike after the form is not legal: only the form's own Strikes are");
  assert.ok(bowPlain && bowPlain.id.startsWith("strike-bow"), "the bow Strike alone is still planned");
  // Non-form casters keep their plans: a wizard's Strike is the same in a plan with an unrelated cantrip as on its own.
  const wizardBoard = { ...formBoard, classSlug: "wizard", spells: [] };
  const wizardPlain = topPlans(wizardBoard, 1).plans[0].steps[0];
  const wizardCantrip = topPlans({ ...wizardBoard, spells: [{ slug: "telekinetic-projectile", actionCost: 2, averageDamage: 7 }] }, 30).plans.map((plan) => {
    const cast = plan.steps.findIndex((step) => step.id === "spell-telekinetic-projectile");
    return cast >= 0 ? plan.steps.find((step) => step.id === "strike-sword") : null;
  }).find(Boolean);
  assert.ok(wizardCantrip, "a wizard plan with a cantrip and a Strike exists");
  assert.equal(wizardCantrip.score, wizardPlain.score, "a wizard's Strike after a non-form spell is unchanged");
}

// Exploit Vulnerability's lasting value (later turns' antithesis damage) is not credited on a nearly-down
// target: it will not live to take those Strikes, so a second Strike now is the better action.
{
  const exploitOn = (hp) => smokeScenario({ id: `thaum-ev-hp${hp}`, classSlug: "thaumaturge", level: 5, enemies: [{ id: "orc", name: "Orc", distance: 5, ac: 22, hp, maxHp: 64 }], strikes: [{ id: "sword", name: "Longsword", averageDamage: 13 }], actions: [{ slug: "exploit-vulnerability", actionCost: 1 }] })
    .candidates.find((candidate) => candidate.id === "exploit-vulnerability");
  const lasting = (candidate) => (candidate?.reasons ?? []).some((reason) => /later Strike/i.test(String(reason)));
  assert.ok(lasting(exploitOn(64)), "EV on a healthy target is credited for later Strikes");
  assert.ok(!lasting(exploitOn(14)), "EV on a 22% target gets no later-Strike value");
}

console.log("Class smoke scenario tests passed.");
