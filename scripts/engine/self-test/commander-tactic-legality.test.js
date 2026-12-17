import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";
import { blockedCandidateResult } from "../scoring/gates.js";
import { HARD_BLOCK_SCORE } from "../scoring/weights.js";

// Combat Assessment: "Make a melee Strike." A shortbow Commander with no melee Strike ready can't use it
// (run7 Commander boards made it with the bow).
const assessment = { name: "Combat Assessment", type: "action", system: { slug: "combat-assessment", actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["commander", "fighter"] },
  description: { value: "<p>You make a telegraphed attack to learn about your foe. Make a melee Strike. On a hit, you can immediately attempt a check to Recall Knowledge about the target.</p>" } } };
const classified = classifySystemAction(assessment, { actionCost: 1 });
assert.equal(classified?.activityProfile?.meleeStrikeOnly, true, "Make a melee Strike reads as melee-only");
const action = { ...classified, id: "ca", slug: "combat-assessment", name: "Combat Assessment", actionCost: 1, source: "system-inferred" };
const bow = { id: "strike-shortbow", source: "strike", name: "Shortbow", available: true, range: { increment: 60, max: 360 } };
const sword = { id: "strike-sword", source: "strike", name: "Longsword", available: true };
const context = { battlefield: { allies: [], enemies: [] } };
assert.equal(blockedCandidateResult(context, action, { profile: {}, siblingActions: [bow] })?.score, HARD_BLOCK_SCORE, "bow only: blocked");
assert.doesNotMatch(String(blockedCandidateResult(context, action, { profile: {}, siblingActions: [bow, sword] })?.reason ?? ""), /needs a melee Strike/, "a melee weapon in hand: allowed");

// Coordinating Maneuvers: the squadmate Steps, and only one that ends next to an opponent can Reposition it.
// No squadmate within a Step of an enemy: the tactic does nothing.
const maneuvers = { id: "cm", slug: "coordinating-maneuvers", name: "Coordinating Maneuvers", actionCost: 1, source: "custom-curated", role: "mobility",
  activityProfile: { includes: ["stride"], ally: true }, targetingProfile: { ally: true } };
const enemy = { id: "e", name: "Orc", distance: 50, center: { x: 50, y: 0 } };
const farAlly = { id: "a", name: "Druid", distance: 10, hpPercent: 1, center: { x: 10, y: 0 } };
const nearAlly = { id: "b", name: "Fighter", distance: 25, hpPercent: 1, center: { x: 40, y: 0 } };
const farBoard = { battlefield: { allies: [farAlly], enemies: [enemy] } };
assert.equal(blockedCandidateResult(farBoard, maneuvers, { profile: {}, siblingActions: [] })?.score, HARD_BLOCK_SCORE, "nobody can Step next to a foe: blocked");
const nearBoard = { battlefield: { allies: [farAlly, nearAlly], enemies: [enemy] } };
assert.equal(blockedCandidateResult(nearBoard, maneuvers, { profile: {}, siblingActions: [] }), null, "a squadmate 10 ft from a foe: allowed");

console.log("Commander tactic legality tests passed.");
