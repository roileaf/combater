import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";

// Belly Flop (AoN Feats 7862): "Requirements You are wearing medium or heavy armor and are standing adjacent to a
// prone enemy." run8 L13-horde Guardian_13-r1 and L17-casters Guardian_17-r1 Belly Flopped a standing foe.
const bellyFlopHtml = "<p><strong>Requirements</strong> You are wearing medium or heavy armor and are standing adjacent to a @UUID[Compendium.pf2e.conditionitems.Item.j91X7x0XSomq8d60]{Prone} enemy.</p><hr><p>You crush an enemy under the enormous weight of your armor. You drop prone and make a fist Strike against the prone enemy. You don't take the penalty from being prone to this Strike's attack roll, nor do you need to have a free hand to make it. If you hit, the target is immobilized.</p>";
const action = (name, html, actions = 1) => ({ name, slug: name.toLowerCase().replace(/\s+/g, "-"), type: "feat",
  system: { slug: name.toLowerCase().replace(/\s+/g, "-"), actionType: { value: "action" }, actions: { value: actions }, traits: { value: ["guardian"] }, description: { value: html } } });

const bellyFlop = classifySystemAction(action("Belly Flop", bellyFlopHtml), { actionCost: 1, type: "action" });
assert.ok(bellyFlop, "Belly Flop is classified");
assert.equal(bellyFlop.activityProfile?.requiresTargetCondition, "prone", "Belly Flop needs a prone enemy");

// Falling prone yourself, or an effect that knocks a foe prone, is not a requirement on the target.
const dropAndStrike = classifySystemAction(action("Drop And Strike", "<p><strong>Requirements</strong> You are wielding a melee weapon.</p><hr><p>You drop prone and make a Strike. If you hit, the target is knocked prone.</p>"), { actionCost: 1, type: "action" });
assert.notEqual(dropAndStrike?.activityProfile?.requiresTargetCondition, "prone", "a prone effect is not a target requirement");

console.log("Prone target requirement tests passed.");
