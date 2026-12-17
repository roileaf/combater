import assert from "node:assert/strict";
import { smokeScenario } from "./class-smoke/harness.js";
import { scoreCandidate } from "../scoring.js";
import { buildTurnPlans } from "../planner.js";
import { findCustomAction } from "../../catalog/custom-actions.js";
import { HARD_BLOCK_SCORE } from "../scoring/weights.js";

// Summoner class push (diag-summoner). Each block is one root cause.

// Builds a scenario's context, then scores the given raw candidates against it (with extra context
// fields, such as the summoner's unmanifested eidolon, that the smoke harness doesn't model).
function scoredBoard(board, extraContext, raw) {
  const scenario = smokeScenario({ id: "summoner-push", classSlug: "summoner", ...board });
  Object.assign(scenario.context, extraContext);
  const spells = raw.filter((candidate) => String(candidate.source ?? "").startsWith("spell"));
  const scored = raw.map((candidate) => scoreCandidate(scenario.context, candidate, spells, raw));
  return { context: scenario.context, candidates: scored };
}

// --- Cause 1: Manifest Eidolon (AoN Actions ID=4267, 3 actions: "Your eidolon appears in an open space
// adjacent to you, and can then take a single action"). Priced from the eidolon's own Strikes.
const manifest = { ...findCustomAction("manifest-eidolon"), id: "manifest-eidolon", slug: "manifest-eidolon", name: "Manifest Eidolon",
  source: "custom-curated", actionCost: 3, available: true };
const stride = { id: "stride", name: "Stride", slug: "stride", actionCost: 1, source: "custom-curated", role: "mobility",
  activityProfile: { includes: ["stride"] }, targetingProfile: { enemy: true }, available: true };
const spell = (slug, { rank = 1, isCantrip = false, range = 60, averageDamage = 9 } = {}) => ({ id: `spell-${slug}`, slug, name: slug, source: "spell-curated",
  role: "damage", actionCost: 2, isCantrip, rank, castRank: rank, averageDamage, activityProfile: { includes: ["damage", "spell"], spell: true },
  targetingProfile: { enemy: true, maxRange: range }, traits: [], available: true });
const gnomes = [1, 2, 3, 4].map((i) => ({ id: `g${i}`, name: `Gnome ${i}`, distance: 50, hp: 7, ac: 16 }));
const eidolon = (average) => ({ id: "eid", name: "Goat Eidolon", speed: 25, strikes: [{ name: "Jaws", damageAverage: average, range: 5 }] });
const l1Raw = [stride, spell("thunderstrike", { range: 120, averageDamage: 9 }), spell("frostbite", { isCantrip: true, averageDamage: 5 }), manifest];

const manifestScore = (board, extra) => scoredBoard(board, extra, [manifest]).candidates[0].score;
const l1 = { level: 1, enemies: gnomes };
assert.ok(manifestScore(l1, { unmanifestedEidolon: eidolon(13) }) > manifestScore(l1, { unmanifestedEidolon: eidolon(8.5) }),
  "a harder-hitting eidolon makes manifesting it worth more");
const lastFoe = { level: 1, enemies: [{ id: "g1", name: "Gnome 1", distance: 50, hp: 1, maxHp: 7 }] };
assert.ok(manifestScore(lastFoe, { unmanifestedEidolon: eidolon(8.5) }) < manifestScore(l1, { unmanifestedEidolon: eidolon(8.5) }),
  "one nearly-dead foe left: the eidolon has little fight left to join");
assert.equal(manifestScore(l1, { unmanifestedEidolon: null }), HARD_BLOCK_SCORE, "no eidolon actor linked: Manifest Eidolon brings nothing");

const firstTurn = scoredBoard(l1, { unmanifestedEidolon: eidolon(8.5) }, l1Raw);
const firstPlan = buildTurnPlans(firstTurn.context, firstTurn.candidates, {})[0];
assert.deepEqual(firstPlan.steps.map((step) => step.id), ["manifest-eidolon"], `round 1 manifests the eidolon: ${firstPlan.steps.map((step) => step.id)}`);
const manifested = scoredBoard({ ...l1, combatState: { eidolonManifested: true } }, { eidolons: [{ id: "eid", name: "Goat Eidolon" }] }, l1Raw);
const topThree = buildTurnPlans(manifested.context, manifested.candidates, {}).slice(0, 3);
assert.ok(topThree.every((plan) => !plan.steps.some((step) => step.id === "manifest-eidolon")), "an eidolon already out is not manifested again (that would unmanifest it)");

// --- Cause 3: slot conservation reads the target's known remaining HP.
const slotSpell = (slug, avg, rank, remaining) => ({ ...spell(slug, { rank, averageDamage: avg }), spellResource: { type: "spontaneous", remaining } });
// (a) A lone boss with 40 HP left (15%): a cantrip (avg 20) can't finish it, Chain Lightning (avg 52) can.
const boss = { id: "boss", name: "Boss", distance: 30, hp: 40, maxHp: 270, hpValue: 40, ac: 30 };
const bossRaw = [spell("electric-arc", { isCantrip: true, averageDamage: 20 }), slotSpell("chain-lightning", 52, 6, 1)];
const bossScores = scoredBoard({ level: 13, enemies: [boss], allies: [{ id: "a1", name: "Ally 1" }, { id: "a2", name: "Ally 2" }] }, {}, bossRaw).candidates;
assert.ok(bossScores[1].score > bossScores[0].score, `the slot spell that ends the last foe beats the cantrip that can't: ${bossScores.map((c) => Math.round(c.score))}`);
// (b) A gnome on 2 known HP among three: the cantrip kills as surely as the rank-1 slot.
const wounded = [{ id: "g1", name: "Gnome 1", distance: 30, hp: 2, maxHp: 7, hpValue: 2, ac: 16 }, ...gnomes.slice(1, 3).map((g) => ({ ...g, distance: 30 }))];
// Both are basic saves (Frostbite: Fortitude; Thunderstrike: Reflex), so neither is a sure kill.
const basicSave = (candidate, statistic) => ({ ...candidate, role: "save-damage", saveProfile: { statistic, basic: true } });
// Frostbite at rank 1: 2d4 cold, so even its least roll (2) ends a 2-HP gnome that fails the save.
const frostbite = { ...basicSave(spell("frostbite", { isCantrip: true, averageDamage: 5 }), "fortitude"), damageProfile: { formula: "2d4", average: 5 } };
const gnomeRaw = [frostbite, basicSave(slotSpell("thunderstrike", 9, 1, 2), "reflex")];
const gnomeScores = scoredBoard({ level: 1, enemies: wounded }, { targets: [wounded[0]] }, gnomeRaw).candidates;
assert.ok(gnomeScores[1].reasons.some((reason) => /cantrip does as much/i.test(reason)), `overkill slot spell keeps the slot: ${gnomeScores[1].reasons}`);
assert.ok(gnomeScores[1].score < gnomeScores[0].score, `the cantrip finishes the 2-HP gnome: ${gnomeScores.map((c) => Math.round(c.score))}`);
// A slot spell that can't miss (no attack, no save) is surer than the cantrip: not judged by this rule.
const sureSlot = { ...slotSpell("sure-bolt", 6.5, 1, 2), damageProfile: { formula: "1d12", average: 6.5 } };
const sureScores = scoredBoard({ level: 1, enemies: wounded }, { targets: [wounded[0]] }, [frostbite, sureSlot]).candidates;
assert.ok(!sureScores[1].reasons.some((reason) => /cantrip does as much/i.test(reason)), `a sure hit keeps its value: ${sureScores[1].reasons}`);
// Chain Lightning (AoN Spells ID=1564) targets "1 creature, plus any number of additional creatures": it
// reaches past the 2-HP gnome, so the cantrip finishing that one gnome doesn't make it a waste.
const chain = { ...basicSave(slotSpell("chain-lightning", 9, 1, 2), "reflex"), item: { type: "spell", system: { target: { value: "1 creature, plus any number of additional creatures" } } } };
const chainScores = scoredBoard({ level: 1, enemies: wounded }, { targets: [wounded[0]] }, [frostbite, chain]).candidates;
assert.ok(!chainScores[1].reasons.some((reason) => /cantrip does as much/i.test(reason)), `a chaining spell keeps its value: ${chainScores[1].reasons}`);

console.log("Summoner push tests passed.");
