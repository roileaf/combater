import assert from "node:assert/strict";
import { smokeScenario } from "./class-smoke/harness.js";
import { buildTurnPlans } from "../planner.js";
import { RUNESMITH_ACTIONS } from "../../catalog/class-actions/runesmith.js";

// Trace Rune for 1 action draws on an ADJACENT target ("You apply one rune to an adjacent target"; the 30-ft
// version costs 2 actions). Invoke Rune utters runes "within 30 feet". Without these limits the planner traced
// and invoked a rune on a foe 35 ft off in one Stride (run7 Runesmith boards).
const entry = (slug) => RUNESMITH_ACTIONS.find((action) => action.slug === slug);
assert.equal(entry("trace-rune").targetingProfile.maxRange, 5, "1-action Trace Rune: adjacent only");
assert.equal(entry("invoke-rune").targetingProfile.maxRange, 30, "Invoke Rune: runes within 30 feet");

const plansFor = (distance) => {
  const scenario = smokeScenario({ id: "trace-rune-range", classSlug: "runesmith", level: 3,
    enemies: [{ id: "orc", name: "Orc", distance, ac: 22, hp: 40 }],
    strikes: [{ id: "sword", name: "Longsword", averageDamage: 8 }],
    actions: [{ slug: "trace-rune", actionCost: 1 }, { slug: "invoke-rune", actionCost: 1 }] });
  return buildTurnPlans(scenario.context, scenario.candidates, {}).slice(0, 10);
};
const traces = (plan) => plan.steps.some((step) => step.id === "trace-rune");
assert.ok(plansFor(40).every((plan) => !traces(plan) || plan.steps.findIndex((step) => step.id === "trace-rune") > 0),
  "a foe 40 ft away is never traced before a move");
assert.ok(traces(plansFor(5)[0]), "an adjacent foe is still traced");

console.log("Trace Rune range tests passed.");
