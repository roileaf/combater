// Daily and focus resources the plan must not spend for nothing (pilot "slot" theme, 2026-12-17).
import assert from "node:assert/strict";
import { smokeScenario } from "./class-smoke/harness.js";
import { buildTurnPlans, orphanSetupSteps } from "../planner.js";
import { scoreCandidate } from "../scoring.js";
import { classifySpell } from "../spell/classifier.js";

const ogre = (extra = {}) => ({ id: "ogre", name: "Ogre", distance: 30, hp: 120, ac: 25, ...extra });
const ids = (plan) => plan.steps.map((step) => step.id);

// Quickened Casting (Player Core, item text): "If your next action is to cast a cantrip or a spell that is at
// least 2 ranks lower than the highest-rank spell slot you have, reduce the number of actions to cast it by 1."
// Once a day: with no discounted spell right after it, it is wasted.
{
  const scenario = smokeScenario({ id: "quickened-waste", classSlug: "sorcerer", level: 13, enemies: [ogre()],
    spells: [{ slug: "chain-lightning", actionCost: 2, isCantrip: false, rank: 6, averageDamage: 52, range: 500 }] });
  const quickened = scoreCandidate(scenario.context, {
    id: "quickened-casting", slug: "quickened-casting", name: "Quickened Casting", source: "generic", role: "setup",
    actionCost: 0, available: true, confidence: "high",
    activityProfile: { includes: ["setup"], spellBuff: true, actionDiscount: true }, targetingProfile: { self: true },
    setupFor: ["spell", "damage", "control", "healing"],
  }, [], scenario.candidates);
  const candidates = [...scenario.candidates, quickened];
  const spell = candidates.find((candidate) => candidate.id === "spell-chain-lightning");
  assert.ok(orphanSetupSteps([quickened, spell], candidates).includes(quickened),
    "Quickened Casting before a spell it does not discount is wasted");
  const plans = buildTurnPlans(scenario.context, candidates, { includeCoverage: false });
  assert.ok(!ids(plans[0]).includes("quickened-casting"), `the top plan does not burn Quickened Casting: ${ids(plans[0]).join(" > ")}`);
}

// Drain Bonded Item (item text): "you can cast one spell you prepared today and already cast, without spending a
// spell slot". Before a spell whose prepared copies are all unexpended it recovers nothing.
{
  const fireball = (preparedAvailable, preparedTotal) => ({ slug: "fireball", actionCost: 2, isCantrip: false, rank: 3, averageDamage: 24, range: 180,
    spellResource: { type: "prepared", rank: 3, preparedAvailable, preparedTotal } });
  const board = (spell) => ({ id: "drain", classSlug: "wizard", level: 5, enemies: [ogre()], spells: [spell],
    actions: [{ slug: "drain-bonded-item", actionCost: 0 }] });
  const fresh = smokeScenario(board(fireball(1, 1)));
  const drain = fresh.candidates.find((candidate) => candidate.id === "drain-bonded-item");
  const freshFireball = fresh.candidates.find((candidate) => candidate.id === "spell-fireball");
  assert.ok(orphanSetupSteps([drain, freshFireball], fresh.candidates).includes(drain),
    "Drain Bonded Item before a never-cast spell is wasted");
  const freshPlans = buildTurnPlans(fresh.context, fresh.candidates, { includeCoverage: false });
  assert.ok(!ids(freshPlans[0]).includes("drain-bonded-item"), `no Drain before a fresh slot: ${ids(freshPlans[0]).join(" > ")}`);

  const recast = smokeScenario(board(fireball(1, 2)));
  const recastDrain = recast.candidates.find((candidate) => candidate.id === "drain-bonded-item");
  const recastFireball = recast.candidates.find((candidate) => candidate.id === "spell-fireball");
  assert.ok(!orphanSetupSteps([recastDrain, recastFireball], recast.candidates).includes(recastDrain),
    "Drain Bonded Item before a spell already cast today pays off");
}

// Patron's Puppet (item text): "You Command your familiar, allowing it to take its normal actions this turn." The
// planner does not play the familiar, so the focus point buys nothing it can see: keep it out of Auto-fill.
{
  const puppet = classifySpell({
    name: "Patron's Puppet",
    system: { range: { value: "" }, target: { value: "" }, area: null, time: { value: "free" }, traits: { value: ["focus", "hex", "witch"] },
      description: { value: "<p><strong>Trigger</strong> Your turn begins.</p><hr><p>At your unspoken plea, your patron temporarily assumes control over your familiar. You Command your familiar, allowing it to take its normal actions this turn.</p>" } },
  });
  assert.equal(puppet.activityProfile?.combatUse, "browse-only", `Patron's Puppet stays out of Auto-fill: ${puppet.role}`);
}

console.log("slot-resources.test.js passed");
