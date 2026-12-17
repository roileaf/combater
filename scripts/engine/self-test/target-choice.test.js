import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";
import { targetChoiceGap } from "../scoring/targets.js";

// Candidates that come with their own target (Stride -> Strike, Stride to Flank, widened variants)
// were scored without the target's value: route cost decided between a near full-HP foe and a
// wounded one a few squares further. Now the gap to the best-valued enemy is part of the score.
const sturdy = { id: "sturdy", name: "Sturdy", distance: 15, center: { x: 150, y: 0 }, hpPercent: 1, hpValue: 120, ac: 28, attackTargetable: true };
const wounded = { id: "wounded", name: "Wounded", distance: 25, center: { x: 250, y: 0 }, hpPercent: 0.25, hpValue: 30, ac: 28, attackTargetable: true };
const context = {
  isGM: true,
  actor: { document: { type: "npc", system: {}, itemTypes: {} } },
  profile: { actorType: "npc", conditions: { slugs: [], values: {} } },
  token: { id: "npc", center: { x: 0, y: 0 } },
  targets: [sturdy], battlefield: { targets: [sturdy], targetsFromUser: false, enemies: [sturdy, wounded], allies: [] },
};
const strike = { id: "sword", name: "Sword", slug: "strike", source: "strike", role: "damage", actionCost: 1, range: { max: 5 }, damageProfile: { average: 20 } };

assert.equal(targetChoiceGap(context, strike, "damage", wounded), 0, "the best target has no gap");
assert.ok(targetChoiceGap(context, strike, "damage", sturdy) < -15, "a full-HP foe trails the wounded one");
assert.equal(targetChoiceGap(context, { ...strike, role: "buff", source: "spell-curated" }, "buff", sturdy), 0, "only attacks are compared");

// The same composite aimed at each: the wounded one now scores higher, though it is further away.
const composite = (target) => ({
  id: `stride-strike-${target.id}`, name: "Stride -> Sword", slug: "stride-strike-sword", source: "system-inferred",
  role: "damage", actionCost: 2, range: { max: 5 }, damageProfile: { average: 20 },
  preferredTarget: target, activityProfile: { includes: ["stride", "strike"], includesStrike: true, strideCount: 1 },
});
const toSturdy = scoreCandidate(context, composite(sturdy));
const toWounded = scoreCandidate(context, composite(wounded));
assert.ok(toWounded.score > toSturdy.score, `wounded ${toWounded.score} should beat sturdy ${toSturdy.score}`);

console.log("Target choice tests passed.");
