import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";
import { readActionCost } from "../../readers/action/reader.js";
import { buildTurnPlans } from "../planner.js";
import { scoreCandidate } from "../scoring.js";
import { smokeScenario } from "./class-smoke/harness.js";

// Weapon identity decides which gun is empty: a Reload of one gun never loads another, and a gun-firing
// step that names no weapon empties the held gun.
const SALVO = "<p><strong>Requirements</strong> You're wielding a combination weapon.</p><p>Make a melee Strike with your combination weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target with that combination weapon, and you get a +2 circumstance bonus to the attack roll. This counts as two attacks toward your multiple attack penalty, but you don't apply the multiple attack penalty until after making both attacks.</p>";

function pairAction() {
  const it = { name: "triggerbrand-salvo", type: "feat", system: { slug: "triggerbrand-salvo", level: { value: 6 }, traits: { value: ["gunslinger"] }, description: { value: SALVO }, actionType: { value: "action" }, actions: { value: 1 } } };
  const c = classifySystemAction(it, readActionCost(it));
  return { id: "triggerbrand-salvo", name: "triggerbrand-salvo", slug: "triggerbrand-salvo", actionCost: 1, source: "system-inferred", executable: "open-item", role: "damage", confidence: "high", reason: "x", available: true, averageDamage: 12, targetingProfile: { enemy: true, reach: true }, activityProfile: { ...c.activityProfile } };
}

const combo = (loaded) => [
  { id: "combo-melee", itemId: "combo", name: "Combo (Melee)", ranged: false, averageDamage: 11 },
  { id: "combo", name: "Combo", ranged: true, increment: 40, reload: 1, loaded, averageDamage: 12 },
];
const pistolB = { id: "pistolb", name: "PistolB", ranged: true, increment: 40, reload: 1, loaded: true, averageDamage: 13 };

function gapFill(label, strikes, pick) {
  const scenario = smokeScenario({ id: label, classSlug: "gunslinger", level: 9, enemies: [{ id: "orc", name: "Orc", distance: 5, ac: 24, hp: 80 }], strikes, actions: [], expect: {} });
  const pair = pairAction();
  const scored = { ...pair, ...scoreCandidate(scenario.context, pair, [], scenario.candidates), name: pair.slug, slug: pair.slug };
  const reloads = scenario.candidates.filter((c) => c.isRanged).map((gun) => ({ id: `reload-${gun.item.id}`, source: "generic", slug: "reload", name: `Reload ${gun.item.name}`, item: gun.item, actionCost: 1, available: true, executable: "reload-weapon", role: "setup", score: 30, reason: "r", activityProfile: { reload: true, includes: ["reload"], weaponId: gun.item.id } }));
  const all = [...scenario.candidates, ...reloads];
  const reservedSteps = pick.map((name) => all.find((c) => c.name === name));
  assert.ok(reservedSteps.every(Boolean), `${label}: reserved steps resolve`);
  return buildTurnPlans(scenario.context, [...scenario.candidates, scored, ...reloads], { reservedSteps, includeCoverage: false, approachCandidates: [] });
}

// A bare pair after a Reload of the OTHER gun fires the empty combination weapon.
for (const [label, strikes, pick] of [
  ["combo fired then Reload PistolB", [...combo(true), pistolB], ["Combo", "Reload PistolB"]],
  ["combo empty, PistolB fired and reloaded", [...combo(false), pistolB], ["PistolB", "Reload PistolB"]],
]) {
  const plans = gapFill(label, strikes, pick);
  // plan.steps holds the gap fill only. A bare salvo is legal only after a Reload of the combination weapon.
  const bad = plans.map((plan) => (plan.steps ?? []).map((step) => step.name))
    .filter((names) => {
      const at = names.indexOf("triggerbrand-salvo");
      return at >= 0 && !names.slice(0, at).includes("Reload Combo");
    });
  assert.deepEqual(bad, [], `${label}: no bare salvo from the empty combination weapon: ${bad.map((n) => n.join(" | ")).join(" ;; ")}`);
}

// Sniper's Aim names no weapon: the plain Pistol Strike after it fires an empty gun.
{
  const scenario = smokeScenario({
    id: "snipers-aim-then-strike", classSlug: "gunslinger", level: 9,
    enemies: [{ id: "orc", name: "Orc", distance: 10, ac: 24, hp: 80 }],
    strikes: [{ id: "pistol", name: "Pistol", ranged: true, increment: 40, reload: 1, loaded: true, averageDamage: 12 }],
    actions: [], expect: {},
  });
  scenario.candidates.push({
    id: "snipers-aim", name: "Sniper's Aim", slug: "snipers-aim", actionCost: 1, source: "system-inferred", executable: "open-item",
    role: "damage", averageDamage: 14, score: 400, confidence: "high", reason: "Aimed shot.", available: true,
    activityProfile: { firesHeldGun: true, includesStrike: true, pricedAsRangedStrike: true },
  });
  const plans = buildTurnPlans(scenario.context, scenario.candidates, { reservedSteps: [], includeCoverage: false, approachCandidates: [] });
  const bad = plans.map((plan) => (plan.steps ?? []).map((step) => step.name)).filter((names) => {
    const at = names.indexOf("Sniper's Aim");
    return at >= 0 && names.slice(at + 1).includes("Pistol");
  });
  assert.ok(plans.some((plan) => (plan.steps ?? []).some((step) => step.name === "Sniper's Aim")), "Sniper's Aim is plannable");
  assert.deepEqual(bad, [], `no bare Pistol shot after Sniper's Aim: ${bad.map((n) => n.join(" | ")).join(" ;; ")}`);
}

console.log("Empty gun identity tests passed.");
