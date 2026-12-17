import assert from "node:assert/strict";
import { fighterContext } from "../fixtures.js";
import { scoreCandidate } from "../scoring.js";

// Fix 2: a 2-action NPC area attack (a breath, Sandstorm Wrath) commits its actions to one effect
// exactly as a 2-action area spell does, so it earns the same multi-action credit.
const previousCanvas = globalThis.canvas;
globalThis.canvas = { grid: { size: 100, distance: 5 }, scene: { grid: { size: 100, distance: 5 } } };
try {
  const foes = [0, 1, 2].map((index) => ({ id: `pc${index}`, name: `PC ${index}`, center: { x: 250 + index * 100, y: 150 }, distance: 10 + index * 5, hpPercent: 1 }));
  const context = {
    ...fighterContext,
    token: { id: "mummy", center: { x: 50, y: 150 }, width: 1, height: 1 },
    targets: foes, enemies: foes, allies: [],
    battlefield: { targets: foes, enemies: foes, allies: [] },
  };
  const sandstorm = (source) => scoreCandidate(context, {
    id: "sandstorm-wrath", slug: "sandstorm-wrath", name: "Sandstorm Wrath", role: "area-damage",
    curated: { role: "area-damage" }, source, actionCost: 2, confidence: "high",
    targetingProfile: { type: "cone", distance: 60, area: true },
    saveProfile: { stat: "reflex", basic: true, dc: 28 }, damageProfile: { formula: "5d6", average: 35, types: ["fire", "slashing"] },
    activityProfile: { includes: ["damage", "area"], npcFamily: "breath-weapon" },
  });
  const npc = sandstorm("system-inferred");
  const spell = sandstorm("spell-curated");
  assert.equal(npc.activityProfile?.areaHitCount, 3, "the cone catches all three");
  assert.ok((npc.reasons ?? []).some((reason) => /Commits 2 actions/.test(reason)), `NPC area attack is credited for its 2 actions: ${npc.reasons}`);
  assert.ok(Math.abs(npc.score - spell.score) <= 20, `NPC (${npc.score}) and spell (${spell.score}) versions score alike`);
} finally {
  globalThis.canvas = previousCanvas;
}
console.log("NPC area commit tests passed.");
