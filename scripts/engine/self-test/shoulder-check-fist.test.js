import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";
import { backingStrikeForAction } from "../backing-strike.js";

// Run 9: Shoulder Check was valued as the guardian's warhammer Strike. AoN (Battlecry!): "Make a fist
// Strike even if you don't have a hand free; if you're wielding a gauntlet or spiked gauntlet, you can
// make a Strike with one of those weapons instead."
const text = "<p><strong>Requirements</strong> You are wearing medium or heavy armor.</p><hr><p>You hit a foe with your armor to throw them off balance. Make a fist Strike even if you don't have a hand free; if you're wielding a Gauntlet or Spiked Gauntlet, you can make a Strike with one of those weapons instead. The Strike gains the following additional results.</p>";
const shoulder = classifySystemAction({
  name: "Shoulder Check",
  system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["guardian"] }, description: { value: text } },
}, { actionCost: 1 });
assert.equal(shoulder.activityProfile?.includesStrike, true, "Shoulder Check makes a Strike");
assert.equal(shoulder.activityProfile?.backingStrikeFilter, "unarmed", "...with the fist, not the best weapon");

const warhammer = { name: "Warhammer", source: "strike", slug: "strike", traits: ["shove"], averageDamage: 9.5, item: { system: {} } };
const fist = { name: "Fist", source: "strike", slug: "strike", traits: ["agile", "finesse", "nonlethal", "unarmed"], averageDamage: 4.5, item: { system: {} } };
assert.equal(backingStrikeForAction(shoulder, [warhammer, fist])?.name, "Fist", "valued as a fist Strike");

console.log("shoulder-check-fist.test.js passed");
