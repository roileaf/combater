import assert from "node:assert/strict";
import { actionCategories } from "../../rules/tactic-personality.js";

// Sniper's Aim fires the gun in hand without naming it (its item is the feat): it is ranged play,
// not a melee Strike, so a Ranged Striker tactic must not demote it as off-role.
const snipersAim = {
  id: "snipers-aim", slug: "snipers-aim", name: "Sniper's Aim", source: "class-action", role: "damage", actionCost: 2,
  item: { id: "feat-aim", type: "feat", name: "Sniper's Aim" },
  activityProfile: { includes: ["strike"], includesStrike: true, firesHeldGun: true, pricedAsRangedStrike: true },
  targetingProfile: { enemy: true },
};
const categories = actionCategories(snipersAim, "damage");
assert.ok(categories.has("ranged"), "Sniper's Aim is a ranged shot");
assert.ok(!categories.has("melee"), "Sniper's Aim is not a melee Strike");

const reloadingStrike = {
  id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", source: "class-action", role: "damage", actionCost: 1,
  item: { id: "feat-rs", type: "feat", name: "Reloading Strike" },
  activityProfile: { includes: ["strike", "reload"], includesStrike: true, reload: true, pricedAsMeleeStrike: true },
  targetingProfile: { enemy: true, reach: true },
};
assert.ok(actionCategories(reloadingStrike, "damage").has("melee"), "Reloading Strike stays a melee Strike");

console.log("Held-gun shot ranged category tests passed.");
