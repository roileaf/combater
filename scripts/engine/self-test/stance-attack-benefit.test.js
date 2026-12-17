import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";
import { scoreCandidate } from "../scoring.js";
import { buildTurnPlans } from "../planner.js";
import { smokeScenario } from "./class-smoke/harness.js";

// Every stance used to read as "sets up this turn's attacks". Air Shroud (a -1 to ranged attacks
// through the aura) and Thermal Nimbus give the kineticist's own attacks nothing, yet were taken over a
// blast every turn (run10 L9-boss r2, run9 L5-mixed r2: Stance | Blast | Blast).
const cost = { actionCost: 1, type: "action" };
const stanceItem = (slug, text) => ({
  name: slug, slug, type: "feat",
  system: { slug, traits: { value: ["air", "impulse", "kineticist", "stance"] }, description: { value: `<p>${text}</p>` } },
});
const stance = (slug, text) => classifySystemAction(stanceItem(slug, text), cost);

const SHROUD_TEXT = "Turbulent air suffuses your kinetic aura. Attacks with ranged weapons take a -1 circumstance penalty to their attack rolls if their paths pass through your kinetic aura. Air in your kinetic aura is difficult terrain for flying creatures other than yourself.";
const shroudItem = stanceItem("air-shroud", SHROUD_TEXT);
const shroud = stance("air-shroud", SHROUD_TEXT);
assert.notEqual(shroud.role, "setup", `Air Shroud is not attack setup (role ${shroud.role})`);
assert.ok(!(shroud.setupFor ?? []).includes("strike"), "Air Shroud sets up no Strike");
assert.equal(shroud.activityProfile.stance, true, "it is still a stance");

// A stance that does help your attacks keeps its setup reading.
const tiger = stance("tiger-stance", "You enter the stance of a tiger and can make tiger claw attacks. These deal 1d8 slashing damage.");
assert.equal(tiger.role, "setup");
const bonus = stance("rain-of-embers-stance", "You gain a +1 status bonus to damage rolls with your Strikes.");
assert.equal(bonus.role, "setup");
// Only impulses: a non-impulse stance keeps the old reading (it may set up spells or saves instead).
const npcStance = classifySystemAction({ name: "Broadcast Stance", slug: "broadcast-stance", type: "action",
  system: { slug: "broadcast-stance", traits: { value: ["concentrate", "stance"] }, description: { value: "<p>The creature broadcasts psychic energy.</p>" } } }, cost);
assert.equal(npcStance.role, "setup", "a non-impulse stance is untouched");

// Planner: a level-9 kineticist, aura up, one melee-only foe 30 ft away. Air Shroud does nothing for
// this turn's damage: the turn is a 1-action and a 2-action blast (+Con), not Blast | Blast | Shroud.
{
  const blast = { name: "Elemental Blast", itemId: "elemental-blast", ranged: true, increment: 60, tacticSlug: "elemental-blast", traits: ["impulse", "kineticist"] };
  const scenario = smokeScenario({
    id: "kineticist-no-idle-stance",
    classSlug: "kineticist",
    level: 9,
    combatState: { kineticistAuraActive: true },
    enemies: [{ id: "brute", name: "Brute", distance: 30, ac: 27, hp: 150 }],
    strikes: [{ ...blast, id: "elemental-blast", averageDamage: 10.5 }, { ...blast, id: "elemental-blast-2a", actionCost: 2, averageDamage: 14.5 }],
    actions: [{ slug: "base-kinesis", actionCost: 1 }],
  });
  const air = { id: "air-shroud", slug: "air-shroud", name: "Air Shroud", actionCost: 1, source: "system-inferred", item: shroudItem, traits: shroudItem.system.traits.value, available: true, ...shroud };
  const candidates = [...scenario.candidates, scoreCandidate(scenario.context, air, [], [...scenario.candidates, air])];
  const [top] = buildTurnPlans(scenario.context, candidates, {});
  const ids = top.steps.map((step) => step.id);
  assert.ok(!ids.includes("air-shroud"), `the top plan takes an idle Air Shroud: ${ids.join(" > ")}`);
}

console.log("Stance attack-benefit tests passed.");
