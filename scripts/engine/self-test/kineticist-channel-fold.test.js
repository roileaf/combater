import assert from "node:assert/strict";
import { readFoldedFollowUps } from "../../readers/action/reader-helpers.js";
import { foldsIntoPrevious } from "../planner/rules.js";
import { buildTurnPlans } from "../planner.js";
import { smokeScenario } from "./class-smoke/harness.js";

// Channel Elements (AoN, Kineticist): "Your kinetic aura activates, and as a part of this action, you can
// use a 1-action Elemental Blast or a 1-action stance impulse." The opening turn is Channel+Blast for one
// action, then two more actions (run10 L1/L5/L9/L17 Kineticist r1: Combater paid a whole action for a bare Channel).
const CHANNEL_TEXT = "<p><strong>Requirements</strong> Your kinetic gate isn't active.</p>\n<hr>\n<p>You tap into your kinetic gate to make elements flow around you. Your kinetic aura activates, and as a part of this action, you can use a 1-action Elemental Blast or a 1-action stance impulse. Your kinetic aura is a 10-foot emanation.</p>";

const folds = readFoldedFollowUps(CHANNEL_TEXT);
assert.deepEqual(folds, [{ slug: "elemental-blast", actionCost: 1 }, { traits: ["stance", "impulse"], actionCost: 1 }], "Channel Elements folds a 1-action blast or stance impulse");
assert.deepEqual(readFoldedFollowUps("<p>Make a Strike. If it hits, the target is off-guard.</p>"), [], "plain text folds nothing");
assert.deepEqual(readFoldedFollowUps("As part of this action, you can use a 1-action @UUID[Compendium.pf2e.actionspf2e.Item.abc]{Elemental Blast}."), [{ slug: "elemental-blast", actionCost: 1 }], "a linked name reads by its label");

const channel = { slug: "channel-elements", actionCost: 1, activityProfile: { foldsFollowUp: folds } };
const blast1 = { slug: "strike", tacticSlug: "elemental-blast", actionCost: 1, traits: ["attack", "impulse"] };
const blast2 = { ...blast1, actionCost: 2 };
const stance = { slug: "thermal-nimbus", actionCost: 1, traits: ["fire", "impulse", "kineticist", "stance"] };
const boomerang = { slug: "aerial-boomerang", actionCost: 2, traits: ["air", "impulse", "kineticist"] };
assert.equal(foldsIntoPrevious(channel, blast1), true, "a 1-action blast folds into Channel");
assert.equal(foldsIntoPrevious(channel, stance), true, "a 1-action stance impulse folds into Channel");
assert.equal(foldsIntoPrevious(channel, blast2), false, "a 2-action blast does not fold");
assert.equal(foldsIntoPrevious(channel, boomerang), false, "a 2-action impulse does not fold");
assert.equal(foldsIntoPrevious({ slug: "stride", actionCost: 1 }, blast1), false, "only an activity that says so folds");

// Planner: aura down, a foe 30 ft away, 1- and 2-action blasts. Channel (+ its folded 1-action blast)
// then a 2-action blast: two attacks and all three actions, where a bare Channel left only two.
const blast = { name: "Elemental Blast", itemId: "elemental-blast", ranged: true, increment: 30, tacticSlug: "elemental-blast", traits: ["impulse"] };
const scenario = smokeScenario({
  id: "kineticist-channel-folds-blast",
  classSlug: "kineticist",
  level: 5,
  combatState: { kineticistAuraActive: false },
  enemies: [{ id: "orc", name: "Orc", distance: 30, ac: 22, hp: 60 }],
  strikes: [{ ...blast, id: "elemental-blast", averageDamage: 9 }, { ...blast, id: "elemental-blast-2a", actionCost: 2, averageDamage: 12 }],
  actions: [{ slug: "channel-elements", actionCost: 1, activityProfile: { foldsFollowUp: folds } }],
});
const [top] = buildTurnPlans(scenario.context, scenario.candidates, {});
const ids = top.steps.map((step) => step.id);
assert.deepEqual(ids, ["channel-elements", "strike-elemental-blast", "strike-elemental-blast-2a"], `top plan: ${ids.join(" > ")}`);
assert.equal(top.totalCost, 3, "Channel + folded blast + a 2-action blast is a 3-action turn");
assert.equal(top.steps[1].actionCost, 0, "the folded blast costs nothing");
assert.ok(top.steps[1].foldedInto, "the folded blast is tagged as part of Channel Elements");
assert.equal(top.steps[1].attackIndex, 1, "the folded blast is still the turn's first attack");
assert.equal(top.steps[2].attackIndex, 2, "the next blast takes MAP");

// The folded blast is part of Channel Elements: step ordering (a setup before attacks, MAP re-dealing)
// never moves it away from Channel (run9 L13-horde r1 planned Channel | Air Shroud | free Blast).
const withSetup = smokeScenario({
  id: "kineticist-fold-stays-after-channel",
  classSlug: "kineticist",
  level: 5,
  combatState: { kineticistAuraActive: false },
  enemies: [{ id: "orc", name: "Orc", distance: 30, ac: 22, hp: 60 }],
  strikes: [{ ...blast, id: "elemental-blast", averageDamage: 9 }, { ...blast, id: "elemental-blast-2a", actionCost: 2, averageDamage: 12 }],
  actions: [
    { slug: "channel-elements", actionCost: 1, activityProfile: { foldsFollowUp: folds } },
    { slug: "two-element-infusion", actionCost: 1, traits: ["impulse", "kineticist"], activityProfile: { nextAction: null } },
  ],
});
for (const plan of buildTurnPlans(withSetup.context, withSetup.candidates, {})) {
  plan.steps.forEach((step, index) => {
    if (!step.foldedInto) return;
    assert.equal(plan.steps[index - 1]?.id, "channel-elements", `folded step follows Channel: ${plan.steps.map((s) => s.id).join(" > ")}`);
  });
}

console.log("Kineticist Channel Elements fold tests passed.");
