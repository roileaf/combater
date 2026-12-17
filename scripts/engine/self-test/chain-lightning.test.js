import assert from "node:assert/strict";
import { scoreCuratedRoleTactics } from "../scoring/role-tactics.js";
import { scoreCandidate } from "../scoring.js";
import { plannedTargetSelection } from "../execution/targets.js";

// Chain Lightning (AoN Spells 1462): "The electricity arcs to another creature within 30 feet of the first
// target, jumps to another creature within 30 feet of that target, and so on. You can end the chain at any
// point." It was scored as a one-target save spell, so a Fireball catching 2 beat it in a pack of 3 dragons
// (run7 L13-horde Wizard_13-r3, Sorcerer_17-r1; run8 L13-horde Wizard_13-r2/r3).
const previousCanvas = globalThis.canvas;
globalThis.canvas = { grid: { size: 100, distance: 5 }, dimensions: { size: 100, distance: 5 }, scene: { grid: { size: 100, distance: 5 } } };

const description = "<p>You discharge a powerful bolt of lightning at the target, dealing 8d12 electricity damage. The target must attempt a basic Reflex save. The electricity arcs to another creature within 30 feet of the first target, jumps to another creature within 30 feet of that target, and so on. You can end the chain at any point.</p>";
const chain = { id: "cl", slug: "chain-lightning", name: "Chain Lightning", source: "spell-curated", inferred: true, role: "save-damage", actionCost: 2,
  traits: ["concentrate", "electricity", "manipulate"], saveProfile: { stat: "reflex", basic: true }, targetingProfile: { enemy: true, maxRange: 500 },
  activityProfile: { spell: true, traits: ["concentrate", "electricity", "manipulate"], averageDamage: 52 }, damageProfile: { average: 52, types: ["electricity"] },
  item: { type: "spell", system: { description: { value: description } } } };
const foe = (id, x, y, extra = {}) => ({ id, name: id, type: "enemy", distance: 30, hpPercent: 0.8, center: { x, y }, ...extra });

const score = (enemies) => scoreCuratedRoleTactics({ isGM: false, battlefield: { enemies } }, chain, { role: "save-damage", profile: {}, target: enemies[0], score: 0, reasons: [] });

const alone = score([foe("A", 0, 0)]);
const pack = score([foe("A", 0, 0), foe("B", 400, 0), foe("C", 800, 0)]);
assert.ok(pack.score >= alone.score + 60, `the chain to 2 more foes within 30 ft hops counts (${pack.score} vs ${alone.score})`);
assert.ok(pack.reasons.some((reason) => /chain/i.test(reason)), "reason names the chain");

// Out of hop range (35 ft apart) or already down: no chain.
const spread = score([foe("A", 0, 0), foe("B", 700, 0)]);
assert.equal(spread.score, alone.score, "a foe 35 ft from every target isn't reached");
const downed = score([foe("A", 0, 0), foe("B", 400, 0, { hpPercent: 0 })]);
assert.equal(downed.score, alone.score, "a downed foe isn't a link");

// The links the chain is scored for are the spell's targets too: run10 L17-horde Sorcerer r2/r3 cast
// it on Thief 1 alone while Thief 4 stood 20 ft away, so PF2e rolled no save for the links.
const plan = (enemies) => scoreCandidate({ isGM: false, profile: { reach: 5 }, battlefield: { enemies, targets: enemies, allies: [] } },
  { ...chain, available: true, targetingProfile: { enemy: true, maxRange: 500 } });
const packTargets = [foe("A", 0, 0, { distance: 30 }), foe("B", 400, 0, { distance: 40 }), foe("C", 800, 0, { distance: 50 })];
const chained = plan(packTargets);
assert.equal(chained.suggestedTarget?.id, "A");
assert.deepEqual((chained.extraTargets ?? []).map((entry) => entry.id), ["B", "C"], "each link within 30 ft of the last is a target");
assert.deepEqual(plannedTargetSelection(chained).targetTokenIds, ["A", "B", "C"], "the cast targets the whole chain");
assert.deepEqual((plan([foe("A", 0, 0), foe("B", 700, 0, { distance: 65 })]).extraTargets ?? []).map((entry) => entry.id), [], "no link past the hop");

globalThis.canvas = previousCanvas;
console.log("Chain Lightning tests passed.");
