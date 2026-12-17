import assert from "node:assert/strict";
import { planReloadsAreUseful } from "../planner.js";

// Pilot: "Stride, Reloading Strike" never made a plan: the reload check wanted some other Strike with
// that gun, but Reloading Strike is a Strike itself (with the rapier) -- it is useful on its own.
const stride = { id: "stride", slug: "stride", name: "Stride", actionCost: 1 };
const reloadingStrike = { id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", actionCost: 1,
  activityProfile: { includes: ["strike", "reload"], includesStrike: true, reload: true } };
const reload = { id: "reload-pistol", slug: "reload-pistol", name: "Reload Pistol", actionCost: 1, activityProfile: { reload: true }, item: { id: "pistol" } };
const pistol = { id: "pistol-strike", source: "strike", name: "Pistol", actionCost: 1, item: { id: "pistol" } };

assert.equal(planReloadsAreUseful([stride, reloadingStrike]), true, "Reloading Strike strikes on its own");
assert.equal(planReloadsAreUseful([stride, reload]), false, "a bare reload with nothing fired is still pointless");
assert.equal(planReloadsAreUseful([reload, pistol]), true);
console.log("Reloading Strike useful tests passed.");
