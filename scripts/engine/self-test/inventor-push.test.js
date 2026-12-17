import assert from "node:assert/strict";
import { smokeScenario } from "./class-smoke/harness.js";
import { buildTurnPlans } from "../planner.js";
import { createPlanState, projectContextFromPlanState } from "../plan-state.js";
import { INVENTOR_ACTIONS } from "../../catalog/class-actions/inventor.js";
import { healingPatient } from "../scoring/role-tactics.js";
import { outOfReachHealingPatient } from "../scoring/gates.js";
import { findCustomAction } from "../../catalog/custom-actions.js";

// Inventor class push (diag-inventor). Each block is one root cause.

const orc = (extra = {}) => ({ id: "orc", name: "Orc", distance: 5, ac: 22, hp: 60, maxHp: 60, ...extra });
const sword = { id: "sword", name: "Longsword", averageDamage: 8 };
const stepIds = (plan) => plan.steps.map((step) => step.id);
const plansFor = (board) => {
  const scenario = smokeScenario({ id: "inventor-push", classSlug: "inventor", ...board });
  return buildTurnPlans(scenario.context, scenario.candidates, {});
};
const catalog = (slug) => INVENTOR_ACTIONS.find((entry) => entry.slug === slug);

// --- Cause 1: Overdrive (AoN Actions ID=901) lasts 1 minute: every Strike after it in the plan is a boosted Strike.
// A Strike planned after Overdrive is re-priced with Overdrive active (the plan state carries the planned self buff).
{
  const plans = plansFor({ level: 5, enemies: [orc()], strikes: [sword], actions: [{ slug: "overdrive", actionCost: 1 }] });
  const withOverdrive = plans.find((plan) => stepIds(plan)[0] === "overdrive" && stepIds(plan).includes("strike-sword"));
  assert.ok(withOverdrive, `an Overdrive-first plan exists: ${plans.slice(0, 3).map(stepIds).join(" | ")}`);
  const strike = withOverdrive.steps.find((step) => step.id === "strike-sword");
  assert.ok(Number(strike.projectedScoreDelta) > 0, `a Strike after a planned Overdrive is priced as boosted (delta ${strike.projectedScoreDelta})`);

  const context = { profile: { combatState: {} }, targets: [], battlefield: { targets: [], enemies: [], allies: [] } };
  const overdrive = { ...catalog("overdrive"), id: "overdrive", actionCost: 1 };
  const projected = projectContextFromPlanState(context, createPlanState(context, { steps: [overdrive] }));
  assert.equal(projected.profile.combatState.overdriveActive, true, "a planned Overdrive projects overdriveActive");
  // A buff aimed at an ally is not the actor's own Strike buff.
  const allyBuff = { id: "inspire", slug: "inspire", actionCost: 1, activityProfile: { damageBuff: true }, targetingProfile: { ally: true, self: true } };
  const allyProjected = projectContextFromPlanState(context, createPlanState(context, { steps: [allyBuff] }));
  assert.equal(allyProjected.profile.combatState.plannedStrikeBuffs, undefined, "an ally buff is not a planned self Strike buff");
}

// --- Cause 2: Clockwork Celerity (AoN Feats ID=3060), free action, trigger "Your turn begins": you are quickened this
// turn; with a weapon innovation the extra action is a Strike or Reload. It leads the turn and adds that action.
{
  const curated = findCustomAction("clockwork-celerity");
  assert.ok(curated, "Clockwork Celerity is curated");
  assert.notEqual(curated.activityProfile?.includesStrike, true, "Clockwork Celerity itself makes no Strike");
  assert.notEqual(curated.targetingProfile?.reachAfterMove, true, "Clockwork Celerity asks for no destination");
  // Explode (2 actions, not an attack) and a Strike fill the 3 actions; the quickened action is a second Strike.
  const kit = [{ slug: "clockwork-celerity", actionCost: 0 }, { slug: "explode", actionCost: 2 }];
  const board = { level: 17, enemies: [orc({ hp: 300, maxHp: 300 })], strikes: [sword], actions: kit };
  const plans = plansFor({ ...board, subclassSlug: "weapon-innovation" });
  const summary = plans.slice(0, 3).map((plan) => `${plan.totalCost} ${stepIds(plan).join(">")}`).join(" | ");
  const top = plans[0];
  assert.equal(stepIds(top)[0], "clockwork-celerity", `Clockwork Celerity leads the turn: ${summary}`);
  assert.equal(top.totalCost, 4, `the quickened action is spent: ${summary}`);
  assert.ok(stepIds(top).includes("strike-sword"), `a weapon innovation's quickened action is a Strike: ${summary}`);
  // Armor innovation: the extra action is a Step or Stride, never a Strike, so no 4-action turn here.
  const armor = plansFor({ ...board, subclassSlug: "armor-innovation" });
  assert.ok(armor.every((plan) => plan.totalCost <= 3), `an armor innovation's quickened action is not a Strike: ${armor.slice(0, 3).map((plan) => `${plan.totalCost} ${stepIds(plan).join(">")}`).join(" | ")}`);
  // Restrained at turn start, a manipulate action can't be taken (only Escape): no Clockwork Celerity this turn.
  const restrained = smokeScenario({ id: "inventor-celerity-restrained", classSlug: "inventor", subclassSlug: "weapon-innovation", ...board,
    actions: [{ slug: "clockwork-celerity", actionCost: 0, traits: ["inventor", "manipulate", "unstable"] }, { slug: "explode", actionCost: 2 }] });
  restrained.context.profile.conditions = { slugs: ["restrained"], values: {} };
  const restrainedPlans = buildTurnPlans(restrained.context, restrained.candidates, {});
  assert.ok(restrainedPlans.every((plan) => !stepIds(plan).includes("clockwork-celerity")), `no Clockwork Celerity while restrained: ${restrainedPlans.slice(0, 3).map(stepIds).join(" | ")}`);
}

// --- Cause 3: Searing Restoration (AoN Feats ID=3054) heals "you or a living creature adjacent to you": it reaches
// an adjacent ally only, so a dying ally 40 ft off is a Stride-then-heal patient, not healed from where you stand.
{
  const searing = { ...catalog("searing-restoration"), id: "searing-restoration", name: "Searing Restoration", actionCost: 1 };
  const profile = { hpPercent: 1, reach: 5, level: 17, conditions: { slugs: [] } };
  const far = { id: "investigator", name: "Investigator", distance: 40, hp: 0, maxHp: 200, hpPercent: 0, conditions: { slugs: ["dying"], values: { dying: 1 } } };
  const healContext = { profile, battlefield: { allies: [far], enemies: [] }, allies: [far] };
  assert.notEqual(healingPatient(healContext, searing)?.entity?.id, "investigator", "Searing Restoration does not heal an ally 40 ft away");
  assert.equal(outOfReachHealingPatient(healContext, profile, searing)?.id, "investigator", "the dying ally out of reach is a Stride-then-heal patient");
}

// --- Cause 4: Helpful Tinkering (AoN Feats ID=3071) targets "an ally within your reach and one of that ally's
// weapons"; "the chosen ally's Strikes" are the ally's, not yours. It is an ally buff, never a Strike on a foe.
{
  const curated = findCustomAction("helpful-tinkering");
  assert.ok(curated, "Helpful Tinkering is curated");
  assert.equal(curated.role, "buff", "Helpful Tinkering is a buff");
  assert.equal(curated.targetingProfile?.ally, true, "it targets an ally");
  assert.notEqual(curated.targetingProfile?.enemy, true, "it never targets an enemy");
  assert.notEqual(curated.activityProfile?.includesStrike, true, "the actor makes no Strike");
  const scenario = smokeScenario({ id: "inventor-helpful-tinkering", classSlug: "inventor", level: 10,
    enemies: [orc()], allies: [{ id: "fighter", name: "Fighter", distance: 5, hp: 120, maxHp: 120 }], strikes: [sword],
    actions: [{ slug: "helpful-tinkering", actionCost: 1 }] });
  const tinkering = scenario.candidates.find((candidate) => candidate.id === "helpful-tinkering");
  if (tinkering) {
    const target = tinkering.suggestedTarget ?? tinkering.preferredTarget;
    assert.notEqual(target?.id, "orc", "Helpful Tinkering is never aimed at the foe");
  }
}
