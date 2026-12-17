import assert from "node:assert/strict";
import { emptyGunAtEnd } from "../planner/lookahead.js";

// Stride Away -> Pistol is a composite (source "system-inferred"), not a plain Strike step, yet it
// fires the reload gun all the same: a plan that ends on it ends with the gun empty.
const pistolItem = { id: "pistol", name: "Pistol", isRanged: true, system: { reload: { value: "1" }, range: 40 } };
const bowItem = { id: "bow", name: "Bow", isRanged: true, system: { reload: { value: "0" }, range: 60 } };
const strideAway = { id: "stride-away-strike-pistol", source: "system-inferred", slug: "stride-away-strike-pistol", name: "Stride Away -> Pistol", item: pistolItem, actionCost: 2, activityProfile: { includes: ["stride", "strike"], includesStrike: true, retreatBeforeStrike: true, strideCount: 1 } };
const strideAwayBow = { ...strideAway, id: "stride-away-strike-bow", item: bowItem };
const thoughtfulReload = { id: "thoughtful-reload", slug: "thoughtful-reload", name: "Thoughtful Reload", actionCost: 1, available: true, activityProfile: { reload: true } };
const reloadingStrike = { id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", item: pistolItem, actionCost: 1, activityProfile: { includesStrike: true, reload: true } };
const candidates = [strideAway, thoughtfulReload];

assert.ok(emptyGunAtEnd({}, [thoughtfulReload, strideAway], candidates) < 0, "Reload, Stride Away -> Pistol ends with the pistol empty");
assert.equal(emptyGunAtEnd({}, [strideAway, thoughtfulReload], candidates), 0, "reloading after the composite shot ends loaded");
assert.equal(emptyGunAtEnd({}, [thoughtfulReload, strideAwayBow], [strideAwayBow, thoughtfulReload]), 0, "a bow composite never needs reloading");
assert.equal(emptyGunAtEnd({}, [strideAway, reloadingStrike], [...candidates, reloadingStrike]), 0, "Reloading Strike reloads; it is not a trailing shot");

console.log("Stride Away empty gun tests passed.");
