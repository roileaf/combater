import assert from "node:assert/strict";
import { planScoringMode } from "../planner/outcome.js";

// The "Planning engine" world setting picks how whole turns are scored. In Foundry it defaults to
// the outcome engine; outside Foundry (no settings) plans keep the legacy scoring.
const previousGame = globalThis.game;
const previousPin = globalThis.__combaterPlanScoring;
delete globalThis.__combaterPlanScoring;
try {
  delete globalThis.game;
  assert.equal(planScoringMode({ system: "pf2e" }), "legacy", "no Foundry settings: legacy");

  let value = "outcome";
  globalThis.game = { settings: { get: (_module, key) => (key === "planningEngine" ? value : undefined) } };
  assert.equal(planScoringMode({ system: "pf2e" }), "outcome", "the setting picks the outcome engine");
  assert.equal(planScoringMode({ system: "sf2e" }), "outcome", "Starfinder 2e uses the outcome engine too");
  assert.equal(planScoringMode({ system: "dnd5e" }), "legacy", "D&D 5e keeps legacy scoring");
  value = "legacy";
  assert.equal(planScoringMode({ system: "pf2e" }), "legacy", "the setting can switch back to legacy");
  assert.equal(planScoringMode({ system: "pf2e", planScoring: "outcome" }), "outcome", "an explicit context mode wins");
} finally {
  globalThis.game = previousGame;
  if (previousPin !== undefined) globalThis.__combaterPlanScoring = previousPin;
}
console.log("Planning engine setting tests passed.");
