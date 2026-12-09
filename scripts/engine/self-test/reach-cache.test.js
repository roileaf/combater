import assert from "node:assert/strict";
import {
  clearActionReachBuildCache,
  clearMovementCollisionCache,
  movementReachableCenters,
  resetReachableCaches,
} from "../../readers/action/reach.js";

// Reachable squares are remembered across panel rebuilds, and dropped when the scene changes under
// them: an edited region (difficult terrain), a wall edit, another scene, or a moved/raised token.
const previousCanvas = globalThis.canvas;
try {
  const region = { id: "r1", _stats: { modifiedTime: 1 } };
  globalThis.canvas = { scene: { id: "s1", regions: [region] }, grid: { size: 5 }, walls: { placeables: [] } };
  resetReachableCaches();
  const metrics = { sceneDistance: 5, pixelSize: 5 };
  const token = { id: "t1", document: { id: "t1", width: 1, height: 1, elevation: 0 } };
  const read = (origin = { x: 0, y: 0 }) => {
    clearActionReachBuildCache();
    return movementReachableCenters(origin, 10, metrics, token, null);
  };

  const first = read();
  assert.ok(first.length > 0);
  assert.equal(read(), first, "a rebuild with nothing changed reuses the sweep");

  region._stats.modifiedTime = 2;
  const afterRegionEdit = read();
  assert.notEqual(afterRegionEdit, first, "an edited region clears the sweep");
  assert.equal(read(), afterRegionEdit);

  clearMovementCollisionCache();
  const afterWallEdit = read();
  assert.notEqual(afterWallEdit, afterRegionEdit, "a wall edit clears the sweep");

  token.document.elevation = 10;
  const raised = read();
  assert.notEqual(raised, afterWallEdit, "a token at another elevation sweeps again");
  token.document.elevation = 0;

  assert.notEqual(read({ x: 5, y: 0 }), read(), "another origin sweeps again");

  globalThis.canvas = { ...globalThis.canvas, scene: { id: "s2", regions: [] } };
  const otherScene = read();
  assert.notEqual(otherScene, afterWallEdit, "another scene clears the sweep");
} finally {
  globalThis.canvas = previousCanvas;
  resetReachableCaches();
}

console.log("Reach cache tests passed.");
