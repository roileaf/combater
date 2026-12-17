import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Shielding Taunt: "Raise a Shield, and then Taunt a creature" for one action. It is worth at least the
// Raise a Shield it includes; it scored ~30 below it, so the Guardian raised a plain shield and never Taunted
// (run7 L9-boss Guardian r1-r3, L13-horde Guardian r1-r3).
const source = readFileSync(new URL("../scoring.js", import.meta.url), "utf8");
assert.match(source, /activityProfile\?\.raisesShield === true/, "scoring prices a shield-raising activity");
const { scoreCandidate } = await import("../scoring.js");
const shield = { id: "raise-a-shield", slug: "raise-a-shield", name: "Raise a Shield", source: "generic", role: "defense", actionCost: 1, available: true,
  activityProfile: { includes: ["defense"] }, targetingProfile: { self: true } };
const shieldingTaunt = { id: "st", slug: "shielding-taunt", name: "Shielding Taunt", source: "custom-curated", role: "debuff", actionCost: 1, available: true,
  activityProfile: { includes: ["defense", "debuff"], targetMark: "taunted", raisesShield: true }, targetingProfile: { enemy: true, maxRange: 30 } };
const context = {
  profile: { hpPercent: 1, shield: { raised: false, hardness: 5 }, hasShield: true, reach: 5, conditions: { slugs: [] } },
  battlefield: { enemies: [{ id: "orc", name: "Orc", distance: 10, hpPercent: 1, ac: 20, level: 3 }], allies: [] },
};
const siblings = [shield, shieldingTaunt];
const shieldScore = scoreCandidate(context, shield, [], siblings).score;
const tauntScore = scoreCandidate(context, shieldingTaunt, [], siblings).score;
assert.ok(shieldScore <= -900 || tauntScore > shieldScore, `Shielding Taunt ${tauntScore} should beat Raise a Shield ${shieldScore}`);

console.log("Shielding Taunt pricing tests passed.");
