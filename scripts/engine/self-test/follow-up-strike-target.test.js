import assert from "node:assert/strict";
import { aimAtMoveTarget, approachReaches } from "../planner.js";

// A Strike out of reach at the start of the turn has no target of its own. After the Caldera Oni
// walks up to the wounded Fighter, its second Katana was checked against the default target (the
// Warpriest, far off) and dropped, so every Fighter plan ended with a weaker Jaws.
const warpriest = { id: "warpriest", name: "Warpriest", type: "enemy", distance: 40, hpPercent: 1, conditions: { slugs: [] } };
const fighter = { id: "fighter", name: "Fighter", type: "enemy", distance: 5, hpPercent: 0.3, conditions: { slugs: [] } };
const projected = { isGM: true, profile: { reach: 5, speed: 25 },
  battlefield: { enemies: [warpriest, fighter], allies: [], targets: [warpriest, fighter] }, targets: [warpriest, fighter] };
const katana = { id: "katana", name: "Katana", slug: "katana", source: "strike", actionCost: 1, needsApproach: true,
  available: true, targetingProfile: { enemy: true }, activityProfile: { includesStrike: true } };
const fighterRef = { id: "fighter", name: "Fighter", type: "enemy" };
const mover = { name: "Stride -> Katana", activityProfile: { strideCount: 1, includesStrike: true }, preferredTarget: fighterRef };
const plainStride = { name: "Stride", slug: "stride", activityProfile: {}, preferredTarget: fighterRef };
assert.equal(aimAtMoveTarget(projected, katana, plainStride), katana, "a plain Stride leaves the target to the re-score");
const bolt = { ...katana, source: "spell", isRanged: true, name: "Telekinetic Projectile" };
assert.equal(aimAtMoveTarget(projected, bolt, mover), bolt, "a ranged attack isn't tied to the foe the Strike walked to");
const aimed = aimAtMoveTarget(projected, katana, mover);
assert.equal(aimed.preferredTarget?.id, "fighter", "the follow-up Katana swings at the foe the move went to");
assert.ok(approachReaches(projected, aimed), "and that foe is in reach");
const towardWarpriest = { ...mover, preferredTarget: { id: "warpriest", name: "Warpriest", type: "enemy" } };
assert.equal(aimAtMoveTarget(projected, katana, towardWarpriest), katana, "a move that left its foe out of reach aims nothing");
const ownTarget = { ...katana, preferredTarget: { id: "warpriest", name: "Warpriest", type: "enemy" } };
assert.equal(aimAtMoveTarget(projected, ownTarget, mover), ownTarget, "a Strike with its own target keeps it");

// The second Katana carried the first one's landing square from the plan's move; read as a move of
// its own, it "provoked" the adjacent Fighter's Reactive Strike (-110) and the Oni hit the Warpriest.
const { movingActionMayProvoke } = await import("../scoring/rk-warnings.js");
const landing = { x: 700, y: 1100, route: [{ x: 1400, y: 1100 }, { x: 700, y: 1100 }] };
assert.equal(movingActionMayProvoke({ name: "Katana", source: "strike", executable: "strike", activityProfile: { attackCenter: landing, strideCount: 0 } }), false,
  "a plain Strike is not a move, whatever landing square it carries");
assert.equal(movingActionMayProvoke({ name: "Stride -> Katana", executable: "open-item", activityProfile: { attackCenter: landing, strideCount: 1 } }), true,
  "the Stride -> Katana that walked there still is");
// A Step combo provokes like a plain Step: nothing. It used to count as a Stride for its landing square.
assert.equal(movingActionMayProvoke({ name: "Step -> Katana", executable: "open-item",
  activityProfile: { includes: ["step", "strike"], strideCount: 1, fixedDistance: 5, attackCenter: landing } }), false, "Step -> Strike");
assert.equal(movingActionMayProvoke({ name: "Step -> Draconic Frenzy", executable: "open-item",
  activityProfile: { includes: ["step", "strike", "strike", "strike"], strideCount: 1, attackCenter: landing } }), false, "Step -> Frenzy");
assert.equal(movingActionMayProvoke({ name: "Stand -> Step -> Katana", executable: "open-item",
  activityProfile: { includes: ["stand", "step", "strike"], strideCount: 1, attackCenter: landing } }), false, "Stand is no move");
assert.equal(movingActionMayProvoke({ name: "Stride -> Stride -> Katana", executable: "open-item",
  activityProfile: { includes: ["stride", "stride", "strike"], strideCount: 2, attackCenter: landing } }), true, "Strides still provoke");
assert.equal(movingActionMayProvoke({ name: "Tumble Through", activityProfile: { safeMovement: true, strideCount: 1 }, requiresDestination: true }), false,
  "a move that triggers no reactions");

console.log("Follow-up Strike target tests passed.");
