import assert from "node:assert/strict";
import { scoredAreaPlacement } from "../scoring/area.js";

// A Juggernaut's Energy Projector is a 30-ft cone or a 60-ft line (the picker offers both). With the
// party 45-50 ft away in a row, only the line reaches them; scoring read the cone alone and saw
// "No enemy is in Energy Projector area".
const previousCanvas = globalThis.canvas;
globalThis.canvas = { grid: { size: 100, distance: 5 }, scene: { grid: { size: 100, distance: 5 } } };
try {
  const context = { token: { center: { x: 50, y: 50 } }, profile: {} };
  const row = [9, 10].map((square) => ({ id: `pc-${square}`, center: { x: 50 + square * 100, y: 50 }, distance: square * 5 }));
  const projector = {
    name: "Energy Projector",
    targetingProfile: {
      area: true, type: "cone", distance: 30,
      templates: [{ type: "cone", distance: 30, label: "Cone 30 ft" }, { type: "line", distance: 60, label: "Line 60 ft" }],
    },
  };
  const placement = scoredAreaPlacement(projector, context, { enemyValues: row, allyValues: [], maxCastRange: Infinity });
  assert.equal(placement.enemies.length, 2, "the 60-ft line catches both");
  assert.equal(placement.areaTemplate?.type, "line", "and says which shape it used");

  const close = [2, 3].map((square) => ({ id: `near-${square}`, center: { x: 50 + square * 100, y: 50 + (square - 2) * 100 }, distance: square * 5 }));
  assert.equal(scoredAreaPlacement(projector, context, { enemyValues: close, allyValues: [], maxCastRange: Infinity }).enemies.length, 2,
    "close in, either shape still catches them");
} finally {
  globalThis.canvas = previousCanvas;
}
console.log("Area template choice tests passed.");
