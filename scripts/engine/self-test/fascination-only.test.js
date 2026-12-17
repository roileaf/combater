import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";

// Fascinated ends as soon as anyone acts hostile toward the creature or its allies: mid-fight a
// spell that only fascinates (Enthrall) is gone with the next attack. Despots cast it over Chilling Darkness.
const pc = { id: "pc", name: "Cleric", type: "enemy", distance: 30, hpPercent: 1, hpValue: 100, maxHp: 100, conditions: { slugs: [] } };
const profile = { actorType: "npc", level: 7, speed: 25, reach: 5, hpPercent: 1, conditions: { slugs: [], values: {} } };
const context = { isGM: true, profile, actor: { profile }, targets: [pc], battlefield: { targets: [pc], enemies: [pc], allies: [] } };
const spell = (name, text) => ({
  id: name, name, slug: name.toLowerCase(), source: "spell-inferred", role: "control", actionCost: 2, available: true,
  castRank: 3, rank: 3, traits: ["concentrate", "manipulate"], saveProfile: { stat: "will" },
  targetingProfile: { enemy: true, maxRange: 120 }, activityProfile: { includes: ["control"], spell: true, rank: 3 },
  item: { system: { description: { value: `<p>${text}</p>` } } },
});
const enthrall = scoreCandidate(context, spell("Enthrall", "Your words fascinate your targets. Failure The target is fascinated by you."), [], []);
const hold = scoreCandidate(context, spell("Hold", "Failure The target is slowed 1 for 1 minute."), [], []);
assert.ok(enthrall.score < hold.score - 50, `fascination-only control is worth far less (${enthrall.score} vs ${hold.score})`);
assert.ok(enthrall.reasons.some((reason) => /only fascinates/.test(reason)), "and says why");

console.log("Fascination-only tests passed.");
