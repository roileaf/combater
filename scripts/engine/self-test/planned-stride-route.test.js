import assert from "node:assert/strict";
import { atomizePanelAutoFillSteps } from "../../ui/panel/draft-workflow.js";
import { movementPreviewForStep } from "../../ui/movement-preview.js";
import { executeMovement } from "../execution/movement.js";
import { canvasMovementPathBlocked, invalidatePreparedWalls } from "../../rules/canvas-geometry.js";
import { resetReachableCaches } from "../../readers/action/reach.js";

const saved = { game: globalThis.game, canvas: globalThis.canvas };
const center = (column, row) => ({ x: column * 100 + 50, y: row * 100 + 50 });
const squareOf = (point) => `${(point.x - 50) / 100},${(point.y - 50) / 100}`;

function setUp({ at = center(0, 0), walls = [], speed = 25 } = {}) {
  const moves = [];
  const actor = { id: "lina", type: "npc", system: { movement: { speeds: { land: { value: speed } } } } };
  const document = {
    id: "lina-token", x: at.x - 50, y: at.y - 50, width: 1, height: 1, elevation: 0, actor,
    // Foundry refuses a move whose path crosses a wall.
    async move(waypoints) {
      const path = Array.isArray(waypoints) ? waypoints : [waypoints];
      moves.push(path);
      let from = { x: this.x + 50, y: this.y + 50 };
      for (const waypoint of path) {
        const to = { x: waypoint.x + 50, y: waypoint.y + 50 };
        if (canvasMovementPathBlocked(from, to, {})) return false;
        from = to;
      }
      Object.assign(this, { x: path.at(-1).x, y: path.at(-1).y });
      return true;
    },
  };
  const token = { id: document.id, document, actor, get center() { return { x: document.x + 50, y: document.y + 50 }; },
    measureMovementPath: () => ({ cost: 5 }) };
  globalThis.game = { user: { id: "gm", isGM: true, targets: new Set() } };
  globalThis.canvas = {
    grid: {
      size: 100,
      measurePath: ([from, to]) => ({ distance: Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) / 20 }),
      getTopLeftPoint: (point) => ({ x: Math.floor(point.x / 100) * 100, y: Math.floor(point.y / 100) * 100 }),
    },
    scene: { id: "scene", grid: { distance: 5, size: 100 } },
    walls: { placeables: walls.map((c, index) => ({ id: `wall-${index}`, document: { c, move: 20, sight: 20 } })) },
    tokens: { placeables: [token] },
  };
  invalidatePreparedWalls();
  resetReachableCaches();
  const target = { id: "sabin", name: "Sabin", center: center(12, 0), token: { center: center(12, 0) }, distance: 60 };
  const context = {
    actor: { id: actor.id, document: actor, profile: { speed } },
    profile: { speed },
    token: { id: token.id, center: { ...at }, width: 1, height: 1 },
    targets: [target], battlefield: { targets: [target], enemies: [target], allies: [] },
  };
  const panel = { _context: context, _actionKeyForStep: (step) => step.id };
  const stride = (destination, id = "stride") => ({ id, slug: "stride", name: "Stride", source: "movement", actionCost: 1, score: 50,
    requiresDestination: true, preferredTarget: target, destination, plannedDestination: true, activityProfile: {} });
  return { context, panel, stride, moves, document, actor };
}

// A wall between columns 1 and 2, open below row 1.
const WALL = [[200, -1000, 200, 200]];

try {
  // The planner's square is behind a wall: the drafted Stride keeps the way around it.
  {
    const { context, panel, stride, moves, document } = setUp({ at: center(1, 1), walls: WALL });
    const [step] = atomizePanelAutoFillSteps(panel, { steps: [stride(center(2, 1))] }, context);
    assert.equal(squareOf(step.destination), "2,1", "the planned square is kept");
    assert.ok(step.movementPlan?.waypoints?.length > 1, "the Stride remembers its corners around the wall");
    const result = await executeMovement({ context, step, action: { ...stride(center(2, 1)) }, choices: {} });
    assert.equal(result.status, "done", result.error);
    assert.equal(moves.length, 1);
    assert.equal(`${document.x},${document.y}`, "200,100");
  }

  // Two planned Strides: the second starts where the first one ends, not at the turn's start.
  {
    const { context, panel, stride } = setUp();
    const steps = atomizePanelAutoFillSteps(panel, { steps: [stride(center(5, 0)), stride(center(10, 0), "stride-2")] }, context);
    assert.deepEqual(steps.map((step) => squareOf(step.destination)), ["5,0", "10,0"]);
  }

  // A square no Stride can reach from there is not committed.
  {
    const { context, panel, stride } = setUp({ at: center(1, 1), walls: [[200, -1000, 200, 3000]] });
    const steps = atomizePanelAutoFillSteps(panel, { steps: [stride(center(3, 1))] }, context);
    assert.ok(steps.every((step) => !step.destination || squareOf(step.destination) !== "3,1"), "a walled-off square is dropped");
  }

  // A draft saved without its route (or whose route went stale) still walks around the wall.
  for (const movementPlan of [undefined, { native: false, autoRoute: true, waypoints: [center(2, 1)] }]) {
    const { context, stride, document } = setUp({ at: center(1, 1), walls: WALL });
    const step = { ...stride(center(2, 1)), movementPlan };
    const result = await executeMovement({ context, step, action: step, choices: {} });
    assert.equal(result.status, "done", result.error);
    assert.equal(`${document.x},${document.y}`, "200,100");
    assert.ok(result.patch.movementPlan.waypoints.length > 1, "the walked route is recorded, so Revert retraces it");
  }

  // The route starts from where the token really stands, even when the plan expected another square.
  {
    const { context, stride, document } = setUp({ at: center(1, 1), walls: WALL });
    const step = stride(center(2, 1));
    const projected = { ...context, token: { ...context.token, center: center(4, 1), plannedCenter: center(4, 1) } };
    const result = await executeMovement({ context: projected, step, action: step, choices: {} });
    assert.equal(result.status, "done", result.error);
    assert.equal(document.x, 200);
  }

  // A path the player drew is never swapped for another one.
  {
    const { context, stride, moves } = setUp({ at: center(1, 1), walls: WALL });
    const step = { ...stride(center(2, 1)), movementPlan: { native: false, waypoints: [center(2, 1)] } };
    const result = await executeMovement({ context, step, action: step, choices: {} });
    assert.equal(result.status, "failed");
    assert.equal(moves[0].length, 1);
  }

  // No way there at all: say so instead of "Movement was prevented."
  {
    const { context, stride } = setUp({ at: center(1, 1), walls: [[200, -1000, 200, 3000]] });
    const step = stride(center(3, 1));
    const result = await executeMovement({ context, step, action: step, choices: {} });
    assert.equal(result.status, "failed");
    assert.match(result.error, /can't be reached/i);
  }

  // The hover preview shows a new route when an automatic one went stale.
  {
    const { context, stride } = setUp({ at: center(1, 1), walls: WALL });
    const options = { gridSize: 100, pixelScale: 1 };
    const preview = (movementPlan) => movementPreviewForStep({ ...context, profile: { speed: 1000 }, actor: { profile: { speed: 1000 } } },
      { ...stride(center(2, 1)), movementPlan }, { ...options, collisionToken: { id: "lina-token" } });
    assert.equal(preview({ native: false, autoRoute: true, waypoints: [center(2, 1)] }).destinationAvailable, true);
    assert.equal(preview({ native: false, waypoints: [center(2, 1)] }).destinationAvailable, false, "a drawn path is judged as drawn");
  }
  console.log("Planned Stride route tests passed.");
} finally {
  Object.assign(globalThis, saved);
  invalidatePreparedWalls();
  resetReachableCaches();
}
