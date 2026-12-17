import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// Shielding Taunt (AoN Feats 7842, one action): "Raise a Shield, and then Taunt." It was scored as the larger
// of the two (Raise a Shield + 12), so Taunt + Raise a Shield as two actions beat it (run7 L13-horde
// Guardian_13-r2). One action that does both is worth both.
const foe = { id: "g1", name: "Gosreg 1", distance: 5, hpPercent: 1 };
const profile = { hpPercent: 1, reach: 5, speed: 25, hasShield: true, conditions: { slugs: [] } };
const context = { profile, battlefield: { enemies: [foe], allies: [] } };
const raise = { id: "raise-a-shield", slug: "raise-a-shield", name: "Raise a Shield", role: "defense", actionCost: 1, available: true, source: "system-inferred",
  inferred: true, targetingProfile: { self: true }, activityProfile: { includes: ["defense"] } };
const taunt = { id: "taunt", slug: "taunt", name: "Taunt", role: "control", actionCost: 1, available: true, source: "system-inferred", inferred: true,
  targetingProfile: { enemy: true, maxRange: 30 }, activityProfile: { includes: ["control"] }, preferredTarget: foe };
const shieldingTaunt = { ...taunt, id: "shielding-taunt", slug: "shielding-taunt", name: "Shielding Taunt",
  activityProfile: { includes: ["control"], raisesShield: true } };
const siblings = [raise, taunt, shieldingTaunt];

const raiseScore = scoreCandidate(context, raise, [], siblings).score;
const tauntScore = scoreCandidate(context, taunt, [], siblings).score;
const both = scoreCandidate(context, shieldingTaunt, [], siblings).score;
assert.ok(raiseScore > 0 && tauntScore > 0, "both parts are worth something here");
assert.ok(both >= raiseScore + tauntScore - 1, `Shielding Taunt is worth the Raise a Shield and the Taunt it includes (${both} vs ${raiseScore} + ${tauntScore})`);

// Re-scored after a Stride (an approach candidate: no sibling list), it still includes the Raise a Shield.
// run8 Guardian L9-boss r1, L13-horde r1, L17-casters r1 never Strode in to Shielding Taunt.
const alone = scoreCandidate(context, shieldingTaunt, [], []).score;
assert.ok(alone >= raiseScore + tauntScore - 1, `without siblings it is still worth both (${alone})`);

console.log("Shielding Taunt value tests passed.");
