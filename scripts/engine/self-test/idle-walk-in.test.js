import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// Barrister 1 stands next to the Champion, inside its Ranseur's reach; Barrister 3 is 20 ft off. Stride ->
// Ranseur at Barrister 3 still got "moves into reach and attacks" (+60) although the move only switches
// targets, so the plan walked away from the adjacent foe (run8 L1-horde Champion_Justice_1-r2; also
// L5-horde Barbarian_Fury_5-r2 walking past the 5-HP Serpentfolk next to it).
const ranseur = { id: "ranseur", slug: "ranseur", name: "Ranseur", source: "strike", actionCost: 1, available: true,
  traits: ["attack", "reach"], averageDamage: 10, damageProfile: { average: 10 }, activityProfile: { includes: ["strike"] }, reach: 10 };
const near = { id: "b1", name: "Barrister 1", distance: 5, hpPercent: 1 };
const far = { id: "b3", name: "Barrister 3", distance: 20, hpPercent: 1 };
const walk = { id: "stride-ranseur", slug: "stride-strike-ranseur", name: "Stride -> Ranseur", source: "system-inferred", role: "mobility-attack",
  actionCost: 2, available: true, traits: ["attack", "reach"], averageDamage: 10, damageProfile: { average: 10 }, attackTrait: true, preferredTarget: far,
  activityProfile: { includes: ["stride", "strike"], includesStrike: true, strideCount: 1, strikeReach: 10 },
  targetingProfile: { enemy: true, reachAfterMove: true, preferredTargetId: "b3", preferredTargetName: "Barrister 3" } };
const profile = { hpPercent: 1, reach: 10, speed: 20, conditions: { slugs: [] } };

const withFoeInReach = scoreCandidate({ profile, battlefield: { enemies: [near, far], allies: [] } }, walk, [], [ranseur, walk]);
const onlyFoe = scoreCandidate({ profile, battlefield: { enemies: [far], allies: [] } }, walk, [], [ranseur, walk]);
assert.ok(onlyFoe.score - withFoeInReach.score >= 50,
  `with a foe already in reach the walk-in earns no move-into-reach credit (${withFoeInReach.score} vs ${onlyFoe.score})`);
assert.ok(withFoeInReach.reasons.some((reason) => /already in reach/i.test(reason)), "reason says a foe is already in reach");

console.log("Idle walk-in tests passed.");
