import assert from "node:assert/strict";
import { smokeScenario } from "./class-smoke/harness.js";
import { buildTurnPlans, orphanSetupSteps } from "../planner.js";
import { withQuickenedCastingDiscountCandidates } from "../planner/projections.js";
import { scoreCandidate } from "../scoring.js";
import { classifySystemAction } from "../action/classifier.js";
import { advancePlanState, createPlanState, projectContextFromPlanState } from "../plan-state.js";

// Class-loop payoffs the plan must see inside one turn: a self state a step turns on (Rage, panache),
// a target condition that means off-guard (prone), and the once-per-round rules of class setups.
const ogre = (extra = {}) => ({ id: "ogre", name: "Ogre", distance: 5, hp: 120, ac: 25, ...extra });
const axe = { id: "axe", name: "Greataxe", averageDamage: 20 };
const plansFor = (board, extras = [], skills = null) => {
  const scenario = smokeScenario({ id: "class-loop", ...board });
  if (skills) Object.assign(scenario.context.profile.skills, skills);
  const more = extras.map((candidate) => scoreCandidate(scenario.context, candidate, [], scenario.candidates));
  return { scenario, plans: buildTurnPlans(scenario.context, [...scenario.candidates, ...more], { includeCoverage: false }) };
};
const ids = (plan) => plan.steps.map((step) => step.id);

// Rage (AoN Actions 2802) lasts the fight: a Strike planned after it is a raging Strike.
{
  const { scenario, plans } = plansFor({ classSlug: "barbarian", level: 9, enemies: [ogre()], strikes: [axe], actions: [{ slug: "rage", actionCost: 1 }] });
  const rage = scenario.candidates.find((candidate) => candidate.id === "rage");
  const raged = advancePlanState(scenario.context, createPlanState(scenario.context), rage);
  assert.equal(projectContextFromPlanState(scenario.context, raged).profile.combatState.rageActive, true, "Rage projects rageActive");
  const top = plans[0];
  assert.equal(top.steps[0].id, "rage", "Rage leads the turn");
  const strike = top.steps.find((step) => step.id === "strike-axe");
  assert.ok(Number(strike.projectedScoreDelta) >= 30, `the Strike after Rage is re-priced as a raging Strike (delta ${strike.projectedScoreDelta})`);
}

// Bravado (AoN Traits 801): a success gains panache, so a finisher after Vexing Tumble is ready; the finisher spends it.
{
  const board = { classSlug: "swashbuckler", level: 9, enemies: [ogre()], strikes: [{ id: "rapier", name: "Rapier", averageDamage: 14 }],
    actions: [{ slug: "vexing-tumble", actionCost: 1 }, { slug: "confident-finisher", actionCost: 1 }] };
  const { scenario, plans } = plansFor(board);
  const tumble = scenario.candidates.find((candidate) => candidate.id === "vexing-tumble");
  const finisher = scenario.candidates.find((candidate) => candidate.id === "confident-finisher");
  const afterTumble = advancePlanState(scenario.context, createPlanState(scenario.context), tumble);
  assert.equal(projectContextFromPlanState(scenario.context, afterTumble).profile.combatState.panacheActive, true, "a panache action projects panache");
  const afterFinisher = advancePlanState(scenario.context, afterTumble, finisher);
  assert.notEqual(projectContextFromPlanState(scenario.context, afterFinisher).profile.combatState.panacheActive, true, "a finisher spends panache");
  const top = ids(plans[0]);
  assert.ok(top.includes("vexing-tumble") && top.includes("confident-finisher") && top.indexOf("vexing-tumble") < top.indexOf("confident-finisher"),
    `the turn gains panache, then finishes: ${top.join(" > ")}`);
}

// Prone makes a creature off-guard (AoN Conditions 88): a Rogue's Strike after a Trip is a sneak-attack Strike.
{
  const trip = { id: "trip", slug: "trip", name: "Trip", source: "generic", role: "control", skill: "athletics", actionCost: 1, attackTrait: true, targetSave: "reflex", traits: ["attack"], available: true };
  const scenario = smokeScenario({ id: "rogue-trip", classSlug: "rogue", level: 9, enemies: [ogre({ ac: 26 })], strikes: [{ id: "rapier", name: "Rapier", averageDamage: 12 }], actions: [] });
  scenario.context.profile.skills.athletics = { mod: 17, rank: 2 };
  const scoredTrip = scoreCandidate(scenario.context, trip, [], scenario.candidates);
  assert.ok((scoredTrip.reasons ?? []).includes("Rogue wants off-guard before damage."), `Trip is a Rogue opening: ${(scoredTrip.reasons ?? []).join(" | ")}`);
  const tripped = advancePlanState(scenario.context, createPlanState(scenario.context), { ...scoredTrip, suggestedTarget: scenario.context.targets[0] });
  const strike = scenario.candidates.find((candidate) => candidate.id === "strike-rapier");
  const after = scoreCandidate(projectContextFromPlanState(scenario.context, tripped), { ...strike, reason: undefined, reasons: undefined });
  assert.ok((after.reasons ?? []).includes("Off-guard target enables Rogue payoff damage."), `the Strike after Trip sees an off-guard (prone) target: ${(after.reasons ?? []).join(" | ")}`);
}

// Intensify Vulnerability (AoN Actions 3547): "you haven't used Exploit Vulnerability this round".
{
  const { plans } = plansFor({ classSlug: "thaumaturge", level: 13, enemies: [ogre()], strikes: [axe],
    actions: [{ slug: "exploit-vulnerability", actionCost: 1 }, { slug: "intensify-vulnerability", actionCost: 1 }] });
  for (const plan of plans) {
    const steps = ids(plan);
    const ev = steps.indexOf("exploit-vulnerability");
    assert.ok(ev < 0 || !steps.slice(ev).includes("intensify-vulnerability"), `no Intensify after Exploit in the same round: ${steps.join(" > ")}`);
  }
}

// Exploit Vulnerability lasts until used again (AoN Actions 3545): with one action gone to a move, Exploit +
// Strike beats Strike + Strike at MAP -5 (the antithesis weakness rides on the rest of the fight's Strikes).
{
  const { plans } = plansFor({ classSlug: "thaumaturge", level: 13, enemies: [ogre()], strikes: [axe],
    actions: [{ slug: "exploit-vulnerability", actionCost: 1 }] });
  const twoAction = plans.filter((plan) => plan.totalCost === 2).toSorted((left, right) => right.score - left.score);
  assert.equal(twoAction[0]?.steps[0].id, "exploit-vulnerability", `the best 2-action turn Exploits first: ${twoAction.map((plan) => `${Math.round(plan.score)} ${ids(plan).join(" > ")}`).join(" ; ")}`);
}

// Taunting Strike (AoN Feats 7843) is a Strike that also Taunts; one Taunt at a time (AoN Actions 3304).
{
  const classified = classifySystemAction({
    name: "Taunting Strike", slug: "taunting-strike",
    system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["flourish", "guardian"] },
      description: { value: "<p>You make a Strike. Regardless of whether the Strike hits, you Taunt the target, and the Taunt gains the visual trait.</p>" } },
  }, { actionCost: 1 });
  assert.equal(classified.activityProfile?.targetMark, "taunted", "\"you Taunt the target\" marks the target taunted");
  assert.equal(classified.activityProfile?.includesStrike, true, "Taunting Strike is a Strike");
  // The live builder runs "You make a Strike" on the held weapon (source strike, its item and damage).
  const tauntingStrike = { id: "taunting-strike", slug: "taunting-strike", name: "Taunting Strike", actionCost: 1, source: "strike", averageDamage: 20,
    traits: ["attack", "flourish", "guardian"], role: classified.role, activityProfile: classified.activityProfile, targetingProfile: classified.targetingProfile,
    item: { id: "axe", name: "Greataxe", type: "weapon", system: { damage: { dice: 1, die: "d8" } } }, available: true };
  // Positions in feet (offline grid: 1 px = 1 ft). The Executioner stands next to the wounded Kineticist.
  const board = { classSlug: "guardian", level: 5,
    enemies: [ogre({ id: "brute", name: "Brute", center: { x: -5, y: 0 } }), ogre({ id: "exe", name: "Executioner", center: { x: 5, y: 0 } })],
    allies: [{ id: "kin", name: "Kineticist", distance: 10, hp: 10, maxHp: 70, hpPercent: 0.15, center: { x: 10, y: 0 } },
      { id: "fighter", name: "Fighter", distance: 10, hp: 70, maxHp: 70, hpPercent: 1, center: { x: -10, y: 0 } }],
    strikes: [axe], actions: [{ slug: "taunt", actionCost: 1 }] };
  const { scenario: base, plans } = plansFor(board, [tauntingStrike]);
  const scenario = { candidates: [...base.candidates, scoreCandidate(base.context, tauntingStrike, [], base.candidates)] };
  const scored = (id) => scenario.candidates.find((candidate) => candidate.id === id);
  assert.ok(scored("taunting-strike")?.score > scored("strike-axe").score + 40, `Taunting Strike is the Strike to make: ${scored("taunting-strike")?.score} vs ${scored("strike-axe").score}`);
  assert.equal(scored("taunting-strike").suggestedTarget?.id, "exe", "the Taunt goes on the enemy beside the wounded ally");
  assert.ok(plans.some((plan) => ids(plan).includes("taunting-strike")), "Taunting Strike is planned");
  for (const plan of plans) {
    const taunts = plan.steps.filter((entry) => entry.activityProfile?.targetMark === "taunted").length;
    assert.ok(taunts <= 1, `one Taunt per turn: ${ids(plan).join(" > ")}`);
  }
}

// Apparition's Quickening (AoN Feats 7139): free, the next cantrip or spell "at least 2 ranks lower than your
// highest-rank spell slot" costs 1 fewer action; it disperses an apparition, so it is wasted without that spell.
{
  const scenario = smokeScenario({ id: "animist-quickening", classSlug: "animist", level: 17, enemies: [ogre({ distance: 30 })], strikes: [axe],
    spells: [
      { slug: "canticle", actionCost: 2, isCantrip: false, rank: 9, averageDamage: 60 },
      { slug: "grief", actionCost: 2, isCantrip: false, rank: 8, averageDamage: 50 },
      { slug: "eclipse-burst", actionCost: 2, isCantrip: false, rank: 7, averageDamage: 45 },
    ],
    actions: [{ slug: "apparitions-quickening", actionCost: 0 }] });
  const divine = scenario.candidates.map((candidate) => (String(candidate.source).startsWith("spell")
    ? { ...candidate, spellcastingEntryTradition: "divine", spellcastingEntryType: "prepared" } : candidate));
  const ids2 = withQuickenedCastingDiscountCandidates(divine).map((candidate) => candidate.id);
  assert.ok(ids2.includes("spell-eclipse-burst-quickened-casting"), `a rank-7 spell (top slot 9) gets the discount: ${ids2.join(", ")}`);
  assert.ok(!ids2.includes("spell-grief-quickened-casting"), "a rank-8 spell (top slot 9) does not");
  const quickening = divine.find((candidate) => candidate.id === "apparitions-quickening");
  const strike = divine.find((candidate) => candidate.id === "strike-axe");
  assert.ok(orphanSetupSteps([quickening, strike], divine).includes(quickening), "Quickening before a Strike is wasted");
  const discounted = withQuickenedCastingDiscountCandidates(divine).find((candidate) => candidate.id === "spell-eclipse-burst-quickened-casting");
  assert.ok(!orphanSetupSteps([quickening, discounted], divine).includes(quickening), "Quickening before the discounted spell is used");
}

console.log("class-loop.test.js passed");
