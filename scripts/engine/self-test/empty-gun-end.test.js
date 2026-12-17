import assert from "node:assert/strict";
import { emptyGunAtEnd } from "../planner/lookahead.js";

// A gunslinger who fires last and leaves the gun empty starts next turn (and any reaction) with
// nothing to shoot. Real players end loaded when a reload is on offer.
const pistolItem = { id: "pistol", name: "Pistol", system: { range: { increment: 40 } } };
const shot = { id: "strike-pistol", source: "strike", slug: "strike", name: "Pistol", item: pistolItem, isRanged: true, reload: 1, actionCost: 1 };
const loadedShot = { ...shot };
const reload = { id: "reload-pistol", source: "generic", slug: "reload", name: "Reload -> Pistol", item: pistolItem, actionCost: 1, available: true };
const reloadingStrike = { id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", actionCost: 1, activityProfile: { includesStrike: true, reload: true } };
const demoralize = { id: "demoralize", slug: "demoralize", name: "Demoralize", actionCost: 1 };
const bow = { id: "strike-bow", source: "strike", slug: "strike", name: "Bow", item: { id: "bow", system: { range: { increment: 60 } } }, isRanged: true, reload: 0, actionCost: 1 };
const candidates = [loadedShot, reload, reloadingStrike, demoralize];

assert.ok(emptyGunAtEnd({}, [shot, reload, shot], candidates) < 0, "shoot, reload, shoot ends empty");
assert.equal(emptyGunAtEnd({}, [shot, reload, demoralize], candidates), 0, "reloading after the last shot ends loaded");
assert.equal(emptyGunAtEnd({}, [reloadingStrike, shot, reloadingStrike], candidates), 0, "Reloading Strike after the shot reloads too");
assert.equal(emptyGunAtEnd({}, [demoralize, demoralize], candidates), 0, "no shot fired: nothing to judge");
assert.equal(emptyGunAtEnd({}, [bow, bow, bow], [bow]), 0, "a bow never needs reloading");
assert.equal(emptyGunAtEnd({}, [shot, shot], [loadedShot]), 0, "no reload on offer: no penalty");

console.log("Empty gun at end tests passed.");
