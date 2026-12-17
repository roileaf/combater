import assert from "node:assert/strict";
import { readDamageProfile } from "../action/classifier.js";

// Kineticist impulses scale with level in the @Damage tag itself. The average used to add up every
// integer in the text (@actor.level arithmetic included) and the type was lost to the nested
// "[slashing|options:area-damage]" (run10 L5-mixed Kineticist_Fire_5-r3: Flying Flame under-priced).
const boomerang = readDamageProfile({
  description: "@Damage[(floor((@actor.level -1)/2)+2)d4[slashing|options:area-damage]]",
  actor: { level: 5 },
});
assert.equal(boomerang.average, 10, `Aerial Boomerang at level 5 is 4d4 = 10, got ${boomerang.average}`);
assert.equal(boomerang.type, "slashing", "the damage type survives the nested options");

const flame = readDamageProfile({ description: "deals @Damage[(floor((@actor.level -1)/2)+1)d6[fire]] damage", actor: { level: 13 } });
assert.equal(flame.average, 24.5, `Flying Flame at level 13 is 7d6 = 24.5, got ${flame.average}`);
assert.equal(flame.type, "fire");

const solar = readDamageProfile({
  description: "@Damage[(floor((@actor.level -8)/2)+6)d6[fire],(floor((@actor.level -8)/2)+2)d6[vitality]|options:area-damage] damage",
  actor: { system: { details: { level: { value: 13 } } } },
});
assert.equal(solar.average, 42, `Solar Detonation at level 13 is 8d6 + 4d6 = 42, got ${solar.average}`);
assert.deepEqual(solar.types, ["fire", "vitality"]);

// No actor: the level can't be resolved, so no made-up average either.
const unknown = readDamageProfile({ description: "@Damage[(floor((@actor.level -1)/2)+1)d6[fire]]" });
assert.equal(unknown.average ?? null, null, "no actor level, no average");
assert.equal(unknown.type, "fire");

// Plain tags are unchanged.
const single = readDamageProfile({ description: "@Damage[9d6[poison]|options:area-damage]" });
assert.deepEqual([single.formula, single.type, single.average ?? null], ["9d6", "poison", null]);

console.log("Damage formula tests passed.");
