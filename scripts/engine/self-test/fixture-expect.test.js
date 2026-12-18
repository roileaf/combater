// Fixture expectations: what a replayed pilot turn must do (outcome planner, Task 4).
import assert from "node:assert/strict";
import { checkExpectations } from "../planner/fixture-expect.js";

const plan = { steps: [{ name: "Stride", slug: "stride", destination: { x: 450, y: 450 } }, { name: "Longbow", source: "strike", suggestedTarget: { name: "Mage 1" } }], danger: { provoked: 0 } };
const board = { actor: { name: "Archer", endSquare: [4, 4] }, creatures: [{ name: "Ogre", position: [6, 4], size: 2, reach: 10, side: "enemy" }] };
assert.deepEqual(checkExpectations(plan, board, [{ kind: "targets", name: "Mage 1" }]), { pass: true, failures: [] });
assert.equal(checkExpectations(plan, board, [{ kind: "targets", name: "Mage 2" }]).pass, false);
assert.equal(checkExpectations(plan, board, [{ kind: "excludes", action: "recall knowledge" }]).pass, true);
assert.equal(checkExpectations(plan, board, [{ kind: "includes", action: "longbow" }]).pass, true);
assert.equal(checkExpectations(plan, board, [{ kind: "endsOutOfReach", of: "Ogre" }]).pass, false, "Ogre at [6,4] size 2 reach 10 reaches [4,4]");
assert.equal(checkExpectations(plan, { ...board, actor: { name: "Archer", endSquare: [1, 4] } }, [{ kind: "endsOutOfReach", of: "Ogre" }]).pass, true, "25 ft from the Ogre's nearest square is out of its 10-ft reach");
assert.equal(checkExpectations(plan, board, [{ kind: "noReactionsProvoked" }]).pass, true);
assert.equal(checkExpectations({ steps: [], danger: {} }, board, [{ kind: "noReactionsProvoked" }]).pass, true, "danger without provoked means none");
assert.equal(checkExpectations({ steps: [], danger: { provoked: 1 } }, board, [{ kind: "noReactionsProvoked" }]).pass, false);
const gun = { name: "Arquebus", source: "strike", isRanged: true, reload: 1 };
assert.equal(checkExpectations({ steps: [gun, { name: "Reload", slug: "reload" }] }, board, [{ kind: "endsLoaded" }]).pass, true);
assert.equal(checkExpectations({ steps: [{ name: "Reload", slug: "reload" }, gun] }, board, [{ kind: "endsLoaded" }]).pass, false);
const fireball = { name: "Fireball", placement: { enemies: [1, 2, 3], allies: [] } };
assert.equal(checkExpectations({ steps: [fireball] }, board, [{ kind: "catchesAtLeast", count: 3 }]).pass, true);
assert.equal(checkExpectations({ steps: [fireball] }, board, [{ kind: "catchesAtLeast", count: 4 }]).pass, false);
assert.equal(checkExpectations({ steps: [{ name: "Fireball", activityProfile: { areaHitCount: 3 } }] }, board, [{ kind: "catchesAtLeast", count: 3 }]).pass, true, "planner candidates carry areaHitCount");
assert.ok(checkExpectations(plan, board, [{ kind: "targets", name: "Mage 2" }]).failures[0].includes("Mage 2"), "failures name the expectation");
const strideStrike = { name: "Stride -> Greataxe", source: "system-inferred", role: "mobility-attack", suggestedTarget: { name: "Fighter 7" } };
assert.equal(checkExpectations({ steps: [strideStrike] }, board, [{ kind: "targets", name: "Fighter 7" }]).pass, true, "a Stride -> Strike composite attacks its target");
// Draconic Frenzy and other multi-Strike activities attack their target.
const frenzy = { name: "Draconic Frenzy", source: "system-inferred", role: "multiattack", suggestedTarget: { name: "Fighter 7" } };
assert.equal(checkExpectations({ steps: [frenzy] }, board, [{ kind: "targets", name: "Fighter 7" }]).pass, true, "a multiattack attacks its target");
assert.equal(checkExpectations({ steps: [frenzy] }, board, [{ kind: "targets", name: "Mage 1" }]).pass, false);
// An area attack hits the named foe when its chosen placement catches it, whatever foe it was aimed by.
const areaBoard = { ...board, creatures: [{ id: "tokA", actorId: "actA", name: "Cleric 11", position: [0, 0] }, { id: "tokB", actorId: "actB", name: "Fighter 11", position: [2, 0] }] };
const aim = { x: 100, y: 100 };
const breath = (ids) => ({
  name: "Sandstorm Wrath", source: "system-inferred", role: "area-damage", suggestedTarget: { name: "Fighter 11" },
  activityProfile: { areaPlacementAimPoint: aim, areaPlacementCenter: null, areaPlacementOptions: [{ enemyIds: ["tokB"], areaPlacementAimPoint: { x: 5, y: 5 }, areaPlacementCenter: null }, { enemyIds: ids, areaPlacementAimPoint: aim, areaPlacementCenter: null }] },
});
assert.equal(checkExpectations({ steps: [breath(["tokA", "tokB"])] }, areaBoard, [{ kind: "targets", name: "Cleric 11" }]).pass, true, "the chosen placement catches the Cleric");
assert.equal(checkExpectations({ steps: [breath(["tokB"])] }, areaBoard, [{ kind: "targets", name: "Cleric 11" }]).pass, false, "the chosen placement misses the Cleric");
assert.equal(checkExpectations({ steps: [{ name: "Fireball", role: "area-damage", suggestedTarget: { name: "Fighter 11" }, placement: { enemies: ["actA"] } }] }, areaBoard, [{ kind: "targets", name: "Cleric 11" }]).pass, true, "outcome placements list caught foes too");
// Touch and Go and Running Reload are Strides with extras: they count as a Stride either way.
const touchAndGo = { name: "Touch and Go", slug: "touch-and-go", activityProfile: { includes: ["stride", "setup"] } };
assert.equal(checkExpectations({ steps: [touchAndGo] }, board, [{ kind: "includes", action: "Stride" }]).pass, true, "Touch and Go Strides");
assert.equal(checkExpectations({ steps: [touchAndGo] }, board, [{ kind: "excludes", action: "Stride" }]).pass, false, "and so moves when the expert stayed put");
assert.equal(checkExpectations({ steps: [touchAndGo] }, board, [{ kind: "includes", action: "Reload" }]).pass, false, "only basic moves match by profile");
