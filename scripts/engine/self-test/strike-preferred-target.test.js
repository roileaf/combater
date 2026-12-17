import assert from "node:assert/strict";
import { userChosenTarget } from "../../readers/action/reader-helpers.js";

// A Strike's reader found a reachable creature to decide availability. Only a creature the user
// targeted is a preference; otherwise the first enemy in token order skipped the whole target
// ranking (wounded, AC, kill shots, healers) and plans shot whoever came first.
const tank = { id: "tank", name: "Tank", hpPercent: 1 };
const healer = { id: "healer", name: "Healer", hpPercent: 0.2 };

assert.equal(userChosenTarget({ enemies: [tank, healer] }, tank), null, "first enemy in the list is no preference");
assert.equal(userChosenTarget({ targets: [healer], enemies: [tank, healer] }, healer), healer, "the user's own target is kept");
assert.equal(userChosenTarget({ battlefield: { targets: [healer] }, enemies: [tank, healer] }, healer), healer, "battlefield targets count too");
assert.equal(userChosenTarget({ targets: [healer], enemies: [tank, healer] }, tank), null, "a different creature than the user targeted is no preference");
assert.equal(userChosenTarget({ targets: [{ id: "healer" }] }, healer), healer, "matched by id");
assert.equal(userChosenTarget({}, null), null);

// The live context fills its targets with the nearest enemy when the user targeted nobody, and says so.
const fallback = { battlefield: { targets: [tank], targetsFromUser: false, enemies: [tank, healer] } };
assert.equal(userChosenTarget(fallback, tank), null, "the nearest-enemy fallback is no preference");
const chosen = { battlefield: { targets: [tank], targetsFromUser: true, enemies: [tank, healer] } };
assert.equal(userChosenTarget(chosen, tank), tank, "a real user target is");

console.log("Strike preferred-target tests passed.");
