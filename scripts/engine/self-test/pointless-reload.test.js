import assert from "node:assert/strict";
import { withoutPointlessReloads } from "../planner/rules.js";

// Running Reload: "You Stride, Step, or Sneak, then Interact to reload." With only reload-0 weapons
// (a ranger's longbow) the reload does nothing: it is a plain Stride that still costs the action, and
// pilot rangers lost a Strike to it every turn. A plain Stride is in the pool for the move.
const longbow = { id: "longbow", slug: "strike", name: "Longbow", source: "strike", actionCost: 1, isRanged: true, item: { type: "weapon", id: "bow", system: { reload: { value: "0" } } } };
const fist = { id: "fist", slug: "strike", name: "Fist", source: "strike", actionCost: 1, item: { type: "weapon", id: "fist", system: { reload: { value: null } } } };
const crossbow = { id: "crossbow", slug: "strike", name: "Crossbow", source: "strike", actionCost: 1, isRanged: true, item: { type: "weapon", id: "xbow", system: { reload: { value: "1" } } } };
const runningReload = { id: "running-reload", slug: "running-reload", name: "Running Reload", actionCost: 1, activityProfile: { includes: ["stride", "reload"], reload: true } };
const reloadingStrike = { id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", actionCost: 1, activityProfile: { includesStrike: true, reload: true } };
const stride = { id: "stride", slug: "stride", name: "Stride", actionCost: 1 };

const names = (list) => list.map((candidate) => candidate.name);
assert.deepEqual(names(withoutPointlessReloads([longbow, fist, runningReload, stride])), ["Longbow", "Fist", "Stride"],
  "no reload weapon: Running Reload leaves the pool");
assert.deepEqual(names(withoutPointlessReloads([longbow, crossbow, runningReload])), ["Longbow", "Crossbow", "Running Reload"],
  "a reload-1 crossbow keeps it");
assert.deepEqual(names(withoutPointlessReloads([longbow, reloadingStrike])), ["Longbow", "Reloading Strike"],
  "a Strike that also reloads is kept for its Strike");
assert.deepEqual(names(withoutPointlessReloads([runningReload, stride])), ["Running Reload", "Stride"],
  "no Strikes to read: nothing is dropped");

console.log("Pointless reload tests passed.");
