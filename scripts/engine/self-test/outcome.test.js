// Outcome model: whole-turn value in HP-equivalents (outcome planner, Tasks 7-11).
import assert from "node:assert/strict";
import { areaApproachEligible } from "../candidates.js";
import { approachPool, strideIntoArea } from "../planner.js";
import { threatsWithShare } from "../planner/danger.js";
import { readDamageProfile } from "../action/classifier.js";
import { bestAreaSquare, candidateEndSquares, includesMovement, movementActionDestination } from "../planner/end-squares.js";
import { SEARCH_STEP_CEILING, placementVariants, targetVariants, widenedStateBudget } from "../planner/widening.js";
import { buildTurnPlans } from "../planner.js";
import { fighterContext, fixtureCandidates } from "../fixtures.js";
import { SCORE_POINTS_PER_HP, conditionTerm, estimatedMaxHp as estimatedMaxHpFor, outcomePlanDelta, replacedByOutcome, healingTerm, nextTurnTerm, resourceTerm, weighTerms, damageTakenTerm, evaluatePlanOutcome, expectedAttackOutcome, killChance, knownHp, planScoringMode } from "../planner/outcome.js";

const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} vs ${expected}`);
const ctx = { isGM: true };
const strike = ({ bonus, average, type = "slashing", traits = [] }) => ({ source: "strike", name: "Longsword", attackModifier: bonus, damageProfile: { average, type }, damageTypes: [type], traits });
const foe = ({ ac, level = 1, traits = ["humanoid"] }) => ({ id: "foe", name: "Foe", ac, level, traits });

// +10 vs AC 20, average 10, crits double: P(success)=0.5, P(crit)=0.05 -> 6 expected.
const first = expectedAttackOutcome(ctx, strike({ bonus: 10, average: 10 }), foe({ ac: 20 }), 0);
near(first.hit, 0.5, "hit"); near(first.crit, 0.05, "crit"); near(first.expectedDamage, 6, "expected damage");
// Second attack at -5: P(success)=0.25, P(crit)=0.05 -> 3.5.
near(expectedAttackOutcome(ctx, strike({ bonus: 10, average: 10 }), foe({ ac: 20 }), 1).expectedDamage, 3.5, "MAP -5");
// Agile second attack at -4: success rolls 14-19 = 0.3, crit 0.05 -> 4.
near(expectedAttackOutcome(ctx, strike({ bonus: 10, average: 10, traits: ["agile"] }), foe({ ac: 20 }), 1).expectedDamage, 4, "agile MAP -4");
// Vitality damage against a living PC is worth nothing.
const vitality = { source: "spell", role: "damage", name: "Vitality Lash", attackModifier: 10, damageProfile: { average: 20, type: "vitality" }, damageTypes: ["vitality"] };
assert.equal(expectedAttackOutcome(ctx, vitality, { name: "Fighter", ac: 20, traits: ["human", "humanoid"] }, 0).expectedDamage, 0);
// Unknown AC (player view): estimated from the foe's level, never read from the sheet.
const hidden = expectedAttackOutcome({ isGM: false }, strike({ bonus: 10, average: 10 }), { name: "Ogre", ac: 5, level: 3, traits: [] }, 0);
assert.ok(hidden.hit < 0.9, "player view does not see the Ogre's real AC 5");
assert.equal(planScoringMode({}), "legacy");
assert.equal(planScoringMode({ planScoring: "outcome", system: "pf2e" }), "outcome");
assert.equal(planScoringMode({ planScoring: "outcome", system: "dnd5e" }), "legacy");
assert.equal(SCORE_POINTS_PER_HP, 2);

// Task 8: damage and kills.
const atk = (hit, crit, damage) => ({ hit, crit, damage });
near(killChance(ctx, { name: "Mage", hp: 5, level: 1 }, [atk(0.5, 0.05, 10)]), 0.55, "drops on any hit");
near(killChance(ctx, { name: "Ogre", hp: 15, level: 1 }, [atk(0.5, 0.05, 10)]), 0.05, "only a crit drops it");
near(killChance(ctx, { name: "Ogre", hp: 15, level: 1 }, [atk(0.5, 0, 10), atk(0.5, 0, 10)]), 0.25, "two hits drop it");
// Player view, HP unknown: the health estimate, not the true 5 HP.
assert.equal(knownHp({ isGM: false }, { name: "Mage", hp: 5, hpKnown: false, hpPercent: 1, level: 1 }) > 5, true);
assert.notEqual(killChance({ isGM: false }, { name: "Mage", hp: 5, hpKnown: false, hpPercent: 1, level: 1 }, [atk(0.5, 0.05, 10)]), 0.55);
assert.equal(knownHp({ isGM: false }, { name: "Mage", hp: 5, hpKnown: true, level: 1 }), 5, "revealed HP is used");
// Whole plans: finishing the wounded Mage beats a full-HP Ogre with the same Strike.
const mage = { id: "mage", name: "Mage", hp: 4, ac: 18, level: 3, traits: ["human"] };
const ogre = { id: "ogre", name: "Ogre", hp: 50, ac: 18, level: 3, traits: ["giant"] };
const field = { isGM: true, battlefield: { enemies: [mage, ogre], allies: [] } };
const swing = (target) => ({ ...strike({ bonus: 12, average: 9 }), id: `strike-${target.id}`, role: "damage", suggestedTarget: { id: target.id, name: target.name, type: "enemy" } });
const onMage = evaluatePlanOutcome(field, null, [swing(mage)], null);
const onOgre = evaluatePlanOutcome(field, null, [swing(ogre)], null);
assert.ok(onMage.terms.kills > 0 && onOgre.terms.kills === 0, "only the Mage can drop");
assert.ok(onMage.value > onOgre.value, "finishing the Mage is worth more");
assert.ok(onMage.reasons.some((reason) => reason.includes("Mage")), "the reason names the Mage");
// The second Strike in a turn is worth less (MAP).
const twice = evaluatePlanOutcome(field, null, [swing(ogre), swing(ogre)], null);
assert.ok(twice.terms.damage < 2 * onOgre.terms.damage, "MAP lowers the second Strike");
// Area over two enemies and one ally: the ally's damage counts against it.
const fireball = (enemies, allies) => ({ id: "fireball", name: "Fireball", source: "spell", role: "save-damage", damageProfile: { average: 21, type: "fire" }, damageTypes: ["fire"], activityProfile: { areaHitCount: enemies, areaPlacementOptions: [{ enemyCount: enemies, allyCount: allies }] } });
assert.ok(evaluatePlanOutcome(field, null, [fireball(2, 1)], null).terms.damage < evaluatePlanOutcome(field, null, [fireball(2, 0)], null).terms.damage);
assert.ok(evaluatePlanOutcome(field, null, [fireball(3, 0)], null).terms.damage > evaluatePlanOutcome(field, null, [fireball(2, 0)], null).terms.damage);

// Task 9: damage taken before the actor's next turn.
const fighterFoe = { id: "fighter", name: "Fighter", level: 3, strikes: [{ damageAverage: 12 }] };
const castInPlace = damageTakenTerm({ isGM: true }, { threats: [{ enemy: fighterFoe, share: 1 }], provoked: [fighterFoe], hpShare: 1 });
const stepThenCast = damageTakenTerm({ isGM: true }, { threats: [{ enemy: fighterFoe, share: 0.5 }], provoked: [], hpShare: 1 });
assert.ok(castInPlace.value < stepThenCast.value && stepThenCast.value < 0, "casting next to the Fighter costs more than Stepping away first");
assert.ok(castInPlace.reasons.some((reason) => reason.includes("Fighter")), "names the provoked Reactive Strike");
const lowGap = damageTakenTerm({ isGM: true }, { threats: [{ enemy: fighterFoe, share: 1 }], provoked: [fighterFoe], hpShare: 0.1 }).value
  - damageTakenTerm({ isGM: true }, { threats: [{ enemy: fighterFoe, share: 0.5 }], provoked: [], hpShare: 0.1 }).value;
assert.ok(Math.abs(lowGap) >= 1.5 * Math.abs(castInPlace.value - stepThenCast.value) - 1e-9, "near death the same gap weighs at least 1.5x");
assert.equal(damageTakenTerm({ isGM: true }, { threats: [], provoked: [], hpShare: 1 }).value, 0);

// Task 10: conditions valued by what they change next round.
const demoralize = { id: "demoralize", name: "Demoralize", slug: "demoralize", source: "generic", role: "debuff", preflight: { odds: { criticalFailure: 0.05, failure: 0.45, success: 0.45, criticalSuccess: 0.05 } } };
const brute = { id: "brute", name: "Brute", level: 3, hp: 40, ac: 19, strikes: [{ damageAverage: 12 }] };
const reached = conditionTerm({ isGM: true }, demoralize, brute, { attacksAfter: 3, perAttackDamage: 10 });
const unreached = conditionTerm({ isGM: true }, demoralize, brute, { attacksAfter: 0, perAttackDamage: 10 });
assert.ok(reached.value > unreached.value && unreached.value > 0, "frightened is worth more on a foe the party will attack");
assert.ok(reached.reasons.some((reason) => reason.includes("Brute")), "names the frightened foe");
const slow = { id: "slow", name: "Slow", source: "spell", role: "debuff", activityProfile: { appliesConditions: ["slowed"] }, preflight: { odds: { criticalFailure: 0.05, failure: 0.45, success: 0.45, criticalSuccess: 0.05 } } };
const boss = { id: "boss", name: "Boss", level: 8, strikes: [{ damageAverage: 30 }] };
const minion = { id: "minion", name: "Minion", level: 8, strikes: [{ damageAverage: 10 }] };
assert.ok(conditionTerm({ isGM: true }, slow, boss, {}).value > conditionTerm({ isGM: true }, slow, minion, {}).value, "Slow on the boss beats Slow on a minion");
assert.equal(conditionTerm({ isGM: true }, { name: "Stride", slug: "stride" }, brute, {}).value, 0, "no condition, no value");

// Task 11: healing, resources, next turn, personality weights.
const heal = { id: "heal", name: "Heal", source: "spell", role: "healing", damageProfile: { average: 20 } };
const dire = healingTerm({ isGM: true }, heal, { name: "Rogue", hp: { value: 3, max: 40 }, level: 3 });
const fine = healingTerm({ isGM: true }, heal, { name: "Rogue", hp: { value: 24, max: 40 }, level: 3 });
assert.ok(dire.value > fine.value, "healing an ally near death is worth more");
assert.ok(healingTerm({ isGM: true }, heal, { name: "Rogue", hp: { value: 38, max: 40 }, level: 3 }).value <= 2 * 2, "healing past full is wasted");
const dying = healingTerm({ isGM: true }, heal, { name: "Fighter", hp: { value: 0, max: 40 }, level: 3, conditions: { slugs: ["dying"] } });
assert.ok(dying.value > dire.value, "bringing back a dying ally is worth the most");
const fight = { isGM: true, profile: { level: 5 }, battlefield: { enemies: [{ id: "m", name: "Minion", level: 1, hpPercent: 0.1 }], allies: [{ hp: { value: 60, max: 60 } }] } };
assert.ok(resourceTerm(fight, { name: "Fireball", source: "spell", castRank: 3, spellResource: { type: "spontaneous", rank: 3 } }) < resourceTerm(fight, { name: "Electric Arc", source: "spell", traits: ["cantrip"], castRank: 3 }), "a slot costs more than a cantrip");
assert.equal(resourceTerm(fight, { name: "Strike", source: "strike" }), 0);
near(nextTurnTerm({}, { stridesSaved: 0, endsLoaded: true, strikeValue: 7 }), 7, "ending loaded is worth one Strike");
near(nextTurnTerm({}, { stridesSaved: 1, endsLoaded: false, strikeValue: 7 }), 7, "a saved Stride is worth one Strike");
const base = { damage: 10, kills: 5, damageTaken: -10, conditions: 4, healing: 0, resources: 0, nextTurn: 0 };
assert.ok(weighTerms(base, { effectiveTemperament: "coward" }).damageTaken < weighTerms(base, { effectiveTemperament: "berserker" }).damageTaken, "a coward fears damage more");
assert.equal(weighTerms(base, { effectiveTemperament: "auto" }, { mindless: true }).kills, 0, "mindless creatures don't pick kills");
assert.equal(weighTerms(base, { effectiveTemperament: "auto" }, { mindless: true }).conditions, 0);
// Downed PC: most NPCs move on to a standing one; a berserker keeps hitting.
const downed = { id: "pc1", name: "Downed", hp: 0, ac: 18, level: 3, traits: ["human"], conditions: { slugs: ["dying"] } };
const standing = { id: "pc2", name: "Standing", hp: 30, ac: 18, level: 3, traits: ["human"] };
const npcField = { isGM: true, battlefield: { enemies: [downed, standing], allies: [] } };
assert.ok(evaluatePlanOutcome(npcField, null, [swing(downed)], null).value < evaluatePlanOutcome(npcField, null, [swing(standing)], null).value, "a standing PC is the better target");
assert.ok(evaluatePlanOutcome(npcField, null, [swing(downed)], null, { tactic: { effectiveTemperament: "berserker" } }).value > 0, "a berserker still values hitting a dying PC");

// Task 12: widening inside the state budget.
assert.equal(widenedStateBudget(43), 86);
assert.equal(widenedStateBudget(100), SEARCH_STEP_CEILING - 100, "never past the ceiling in total");
assert.equal(widenedStateBudget(500), 0, "a big main search leaves nothing to widen");
const near5 = { ...mage, distance: 5, hpPercent: 0.1 };
const ogre5 = { ...ogre, distance: 5, hpPercent: 1 };
const widenField = { isGM: true, battlefield: { enemies: [ogre5, near5], allies: [] }, enemies: [ogre5, near5], targets: [ogre5, near5] };
const onOgreFirst = { ...swing(ogre5), suggestedTarget: { type: "enemy", id: "ogre", name: "Ogre", distance: 5 } };
const variants = targetVariants(widenField, [onOgreFirst]);
assert.ok(variants.some((variant) => variant.suggestedTarget.id === "mage"), "the wounded Mage in reach becomes a variant");
assert.ok(variants.every((variant) => variant.id === onOgreFirst.id), "variants keep the action's identity (once-per-turn rules)");
const far = { ...mage, id: "far", distance: 60 };
assert.equal(targetVariants({ ...widenField, battlefield: { enemies: [ogre5, far] }, enemies: [ogre5, far], targets: [ogre5, far] }, [onOgreFirst]).length, 0, "no variant out of reach");
const area = { id: "fb", name: "Fireball", activityProfile: { areaHitCount: 2, areaPlacementOptions: [{ enemyCount: 2, allyCount: 0 }, { enemyCount: 3, allyCount: 1 }, { enemyCount: 1, allyCount: 0 }] } };
assert.deepEqual(placementVariants([area]).map((variant) => variant.activityProfile.areaHitCount), [3, 1]);
// Deterministic: the same board plans the same way, with widening on.
const outcomeContext = { ...fighterContext, planScoring: "outcome", system: "pf2e" };
const firstRun = buildTurnPlans(outcomeContext, fixtureCandidates).map((plan) => plan.id);
const secondRun = buildTurnPlans(outcomeContext, fixtureCandidates).map((plan) => plan.id);
assert.deepEqual(firstRun, secondRun);
const diagnostics = buildTurnPlans(outcomeContext, fixtureCandidates)[0].searchDiagnostics;
assert.ok(Number.isFinite(diagnostics.widenedStates), "outcome mode reports its widening");
assert.ok(diagnostics.widenedStates <= widenedStateBudget(diagnostics.statesExpanded - diagnostics.widenedStates), "widening stays inside its budget");

// Task 13: end squares (100-px squares, centers at 50 + 100n).
const sq = (col, row, cost = 0) => ({ x: 50 + 100 * col, y: 50 + 100 * row, cost });
const grid = [];
for (let col = 0; col < 12; col += 1) for (let row = 0; row < 6; row += 1) grid.push(sq(col, row, col));
const archerTarget = { id: "t", name: "Target", center: sq(11, 2), distance: 50, hpPercent: 1 };
const bow = { name: "Longbow", source: "strike", isRanged: true, range: { increment: 60, max: 360 } };
const archerSquares = candidateEndSquares({ battlefield: { enemies: [archerTarget], allies: [] }, enemies: [archerTarget], gridSize: 100 }, bow, archerTarget, { reachable: grid });
assert.ok(archerSquares.some((entry) => entry.kind === "first-increment"), "a ranged actor gets a first-increment square");
assert.ok(archerSquares.length <= 8);
const ogreBig = { id: "o", name: "Ogre", center: sq(5, 2), meleeReach: 10, distance: 5, hpPercent: 1 };
const casterSquares = candidateEndSquares({ battlefield: { enemies: [ogreBig], allies: [] }, enemies: [ogreBig], gridSize: 100 }, { name: "Electric Arc", source: "spell", range: { increment: null, max: 120 }, targetingProfile: { maxRange: 120 } }, ogreBig, { reach: 120, reachable: grid });
assert.ok(casterSquares.some((entry) => entry.kind === "out-of-reach"), "a caster next to an Ogre gets a square out of its 10-ft reach");
assert.ok(casterSquares.filter((entry) => entry.kind === "out-of-reach").every((entry) => Math.max(Math.abs(entry.x - ogreBig.center.x), Math.abs(entry.y - ogreBig.center.y)) > 200), "out-of-reach squares really are");
assert.ok(!casterSquares.some((entry) => entry.x === ogreBig.center.x && entry.y === ogreBig.center.y), "never the Ogre's own square");
assert.deepEqual(candidateEndSquares({ enemies: [ogreBig], gridSize: 100 }, bow, ogreBig, { reachable: grid }), candidateEndSquares({ enemies: [ogreBig], gridSize: 100 }, bow, ogreBig, { reachable: grid }), "deterministic");
const runningReload = { name: "Running Reload", slug: "running-reload", activityProfile: { includes: ["stride", "reload"], reload: true }, targetingProfile: { self: true } };
assert.ok(includesMovement(runningReload));
const reloadDestination = movementActionDestination({ battlefield: { enemies: [archerTarget], allies: [] }, enemies: [archerTarget], gridSize: 100 }, runningReload, { reachable: grid, rangedStep: bow });
assert.ok(reloadDestination && reloadDestination.kind === "first-increment", "Running Reload gets a destination inside the gun's first increment");

// Real entities: a wounded foe carries hpValue (the party saw the damage); a GM reads the sheet's max.
assert.equal(knownHp({ isGM: false }, { name: "Mage", hpValue: 4, hpPercent: 0.2, level: 3 }), 4, "wounded foe's seen HP");
assert.equal(knownHp({ isGM: true }, { name: "Mage", hpPercent: 1, level: 3, actor: { system: { attributes: { hp: { max: 33 } } } } }), 33, "GM reads the real max");
assert.equal(knownHp({ isGM: false }, { name: "Mage", hpPercent: 1, level: 3, actor: { system: { attributes: { hp: { max: 33 } } } } }), 53, "a player estimates from level, not the sheet");

// Real entities keep level, AC and HP on the actor document (GM only); players estimate from their own level.
const docFoe = { id: "doc", name: "Doc Ogre", hpPercent: 1, actor: { document: { level: 5, system: { attributes: { ac: { value: 12 }, hp: { value: 7, max: 70 } } } } } };
const gmView = expectedAttackOutcome({ isGM: true }, strike({ bonus: 10, average: 10 }), docFoe, 0);
near(gmView.hit + gmView.crit, 0.95, "GM reads AC 12 from the sheet");
assert.equal(knownHp({ isGM: true }, docFoe), 7, "GM reads HP from the sheet");
assert.ok((({ hit, crit }) => hit + crit)(expectedAttackOutcome({ isGM: false, profile: { level: 5 } }, strike({ bonus: 10, average: 10 }), docFoe, 0)) < 0.6, "a player doesn't see AC 12; estimates a level-5 AC");
assert.equal(knownHp({ isGM: false, profile: { level: 5 } }, docFoe), estimatedMaxHpFor(5), "a player estimates HP at the party's level");

// Review fix: the widened search turns every target variant into a plan (2nd and 3rd target).
const trio = ["ogre-w", "mage-w", "gob-w"].map((id, index) => ({ id, name: id, distance: 5, hpPercent: [1, 0.2, 0.6][index], conditions: { slugs: [], values: {} }, actor: { document: { level: 3, system: { attributes: { ac: { value: 18 }, hp: { value: [50, 4, 12][index], max: [50, 20, 20][index] } } } } } }));
const trioContext = { ...fighterContext, isGM: true, planScoring: "outcome", system: "pf2e", targets: trio, battlefield: { ...(fighterContext.battlefield ?? {}), targets: trio, enemies: trio, allies: [] } };
const trioStrike = { id: "strike-w", name: "Longsword", slug: "strike", source: "strike", role: "damage", actionCost: 1, score: 70, confidence: "high", executable: true, attackModifier: 12, damageProfile: { average: 9, type: "slashing" }, damageTypes: ["slashing"], suggestedTarget: { type: "enemy", id: "ogre-w", name: "ogre-w", distance: 5 } };
const trioTargets = new Set(buildTurnPlans(trioContext, [trioStrike]).map((plan) => plan.steps[0]?.suggestedTarget?.id));
assert.ok(trioTargets.has("mage-w") && trioTargets.has("gob-w"), `widening reaches both other targets: ${[...trioTargets]}`);
assert.equal(buildTurnPlans(trioContext, [trioStrike])[0].steps[0].suggestedTarget.id, "mage-w", "outcome mode finishes the 4-HP Mage first");
const signatures = (plans) => plans.map((plan) => plan.steps.map((step) => `${step.id}>${step.suggestedTarget?.id ?? ""}`).join("|"));
assert.deepEqual(signatures(buildTurnPlans(trioContext, [trioStrike])), signatures(buildTurnPlans(trioContext, [trioStrike])), "deterministic down to targets");

// Review fixes: real ally entries (HP on the sheet), and a foe at a sliver of HP is not "down".
const sheetAlly = { id: "a", name: "Champion", hpPercent: 0.1, actor: { document: { level: 9, system: { attributes: { hp: { value: 15, max: 150 } } } } } };
assert.ok(healingTerm({ isGM: true }, { ...heal, damageProfile: { average: 60 } }, sheetAlly).value > 60, "healing a 15/150 ally isn't capped by a level-1 estimate");
const sliver = { id: "boss", name: "Boss", hpPercent: 0.02, hpValue: 3, ac: 18, level: 9, traits: ["giant"] };
const sliverField = { isGM: true, battlefield: { enemies: [sliver], allies: [] } };
assert.ok(evaluatePlanOutcome(sliverField, null, [swing(sliver)], null).terms.kills > 0, "a boss on 3 HP is a finishing target, not already down");
// Area conditions count every creature caught.
const fear = { id: "fear", name: "Fear", source: "spell", role: "debuff", activityProfile: { appliesConditions: ["frightened"], areaHitCount: 3 }, suggestedTarget: { type: "enemy", id: "brute", name: "Brute" } };
const fearOne = { ...fear, activityProfile: { appliesConditions: ["frightened"] } };
const fearField = { isGM: true, battlefield: { enemies: [brute], allies: [] } };
assert.ok(evaluatePlanOutcome(fearField, null, [fear], null).terms.conditions > 2.5 * evaluatePlanOutcome(fearField, null, [fearOne], null).terms.conditions, "an area condition counts each creature");

// Review fix: area damage goes through immunity and resistance per creature caught.
const elementalA = { id: "ea", name: "Fire Elemental", hp: 40, ac: 18, level: 3, traits: ["elemental", "fire"], immunities: [{ type: "fire" }] };
const elementalB = { ...elementalA, id: "eb" };
const fireField = { isGM: true, battlefield: { enemies: [elementalA, elementalB, ogre], allies: [] } };
const overElementals = { ...fireball(2, 0), activityProfile: { areaHitCount: 2, areaPlacementOptions: [{ enemyCount: 2, allyCount: 0, enemyIds: ["ea", "eb"] }] } };
assert.equal(evaluatePlanOutcome(fireField, null, [overElementals], null).terms.damage, 0, "a Fireball over fire-immune elementals deals nothing");
const overOgre = { ...fireball(1, 0), activityProfile: { areaHitCount: 1, areaPlacementOptions: [{ enemyCount: 1, allyCount: 0, enemyIds: ["ogre"] }] } };
assert.ok(evaluatePlanOutcome(fireField, null, [overOgre], null).terms.damage > 0, "the Ogre takes it");

// Review fix (focus 5): a horde turn keeps the hard state ceiling.
const horde = Array.from({ length: 12 }, (_, index) => ({ id: `h${index}`, name: `Goblin ${index}`, distance: 5 + 5 * (index % 3), hpPercent: 0.3 + 0.05 * index, conditions: { slugs: [], values: {} }, actor: { document: { level: 1, system: { attributes: { ac: { value: 16 }, hp: { value: 3 + index, max: 20 } } } } } }));
const hordeContext = { ...trioContext, targets: horde, battlefield: { ...trioContext.battlefield, targets: horde, enemies: horde } };
const hordeCandidates = [trioStrike, { ...trioStrike, id: "strike-b", name: "Dagger", attackModifier: 10, traits: ["agile"] }, { ...trioStrike, id: "trip", name: "Trip", slug: "trip", source: "action", role: "debuff", activityProfile: { appliesConditions: ["prone"] } }];
const hordePlans = buildTurnPlans(hordeContext, hordeCandidates);
const hordeDiagnostics = hordePlans[0]?.searchDiagnostics ?? hordePlans.searchDiagnostics ?? {};
const mainStates = (hordeDiagnostics.statesExpanded ?? 0) - (hordeDiagnostics.widenedStates ?? 0);
assert.ok(hordeDiagnostics.statesExpanded <= Math.max(mainStates, SEARCH_STEP_CEILING), `horde stays under the ceiling: ${JSON.stringify(hordeDiagnostics)}`);

// Tuning: a spell attack reads its bonus from the spell DC (DC - 10).
const lance = { id: "spell-lance", name: "Divine Lance", source: "spell-inferred", role: "damage", score: 143, spellDc: 17, damageProfile: { average: 5, type: "spirit" }, activityProfile: { spell: true, spellAttack: true, cantrip: true, traits: ["attack", "cantrip"], damageTypes: ["spirit"] }, item: { system: { traits: { value: ["attack", "cantrip"] } } }, suggestedTarget: { type: "enemy", id: "ogre", name: "Ogre" } };
assert.ok(evaluatePlanOutcome(field, null, [lance], null).terms.damage > 0, "a spell attack deals expected damage");
// An attack whose bonus can't be read keeps its legacy score (never zeroed).
const blind = { ...lance, id: "blind", spellDc: undefined };
assert.equal(replacedByOutcome(field, blind), false, "an attack with no readable bonus isn't replaced");
assert.equal(replacedByOutcome(field, lance), true);

// Tuning: a real Strike candidate carries its bonus as variants[0].label ("+24") or strike.totalModifier.
const realStrike = { id: "strike-pistol", name: "Flintlock Pistol", source: "strike", traits: ["attack"], variants: [{ penalty: 0, label: "+12" }, { penalty: -5, label: "+7 (MAP -5)" }], damageProfile: { average: 9, type: "piercing" }, suggestedTarget: { type: "enemy", id: "ogre", name: "Ogre" } };
assert.ok(evaluatePlanOutcome(field, null, [realStrike], null).terms.damage > 0, "a Strike's bonus comes from its variant label");
assert.equal(replacedByOutcome(field, realStrike), true);
const totalStrike = { ...realStrike, variants: undefined, strike: { totalModifier: 12 } };
assert.ok(evaluatePlanOutcome(field, null, [totalStrike], null).terms.damage > 0, "or from strike.totalModifier");

// Tuning: with no damage option the outcome math can price, the turn keeps legacy scoring.
const tuneDemoralize = { id: "tuneDemoralize", name: "Demoralize", role: "debuff", score: 113, activityProfile: { appliesConditions: ["frightened"] }, suggestedTarget: { type: "enemy", id: "ogre", name: "Ogre" } };
const unpriced = { ...realStrike, variants: undefined };
const demoOutcome = evaluatePlanOutcome(field, null, [tuneDemoralize], null);
assert.equal(outcomePlanDelta(field, [tuneDemoralize], [tuneDemoralize, unpriced], { outcome: demoOutcome }), 0, "uncalibrated turn: no outcome delta");
assert.equal(outcomePlanDelta(field, [tuneDemoralize], [tuneDemoralize, { ...realStrike, score: 70 }], { outcome: demoOutcome }), 0, "additive: a plan with no kill, retarget or move keeps its legacy score");

// Additive outcome: legacy score kept; outcome adds kills, target choice and end position.
const priced = [{ ...realStrike, score: 70 }];
const killPlan = [{ ...realStrike, score: 70, suggestedTarget: { type: "enemy", id: "mage", name: "Mage" } }];
assert.ok(outcomePlanDelta(field, killPlan, priced, { outcome: evaluatePlanOutcome(field, null, killPlan, null) }) > 0, "a likely kill adds score");
const retargeted = [{ ...realStrike, score: 70, widenedFrom: realStrike.id, widenedFromTarget: { type: "enemy", id: "ogre", name: "Ogre" }, suggestedTarget: { type: "enemy", id: "mage", name: "Mage" } }];
assert.ok(evaluatePlanOutcome(field, null, retargeted, null).extras.retarget === 0, "same AC, same damage: retarget worth 0 before kills");
const armored = { id: "knight", name: "Knight", hp: 40, ac: 30, level: 3, traits: ["human"] };
const knightField = { isGM: true, battlefield: { enemies: [mage, ogre, armored], allies: [] } };
const ontoKnight = [{ ...retargeted[0], suggestedTarget: { type: "enemy", id: "knight", name: "Knight" } }];
assert.ok(evaluatePlanOutcome(knightField, null, ontoKnight, null).extras.retarget < 0, "switching to a harder-to-hit target costs damage");
assert.ok(outcomePlanDelta(field, [tuneDemoralize], priced, { outcome: { ...demoOutcome, extras: { retarget: 0, position: 6 } } }) > 0, "ending safer than you started adds score");
assert.ok(outcomePlanDelta(field, [tuneDemoralize], priced, { outcome: { ...demoOutcome, extras: { retarget: 0, position: -6 } } }) < 0, "ending more exposed costs score");

// Fix 1: an area attack that catches nobody from here may be approached (Stride, then re-aim) —
// including NPC breath weapons and cones whose targeting has no enemy flag.
const breath = { name: "Hellfire Breath", role: "area-damage", targetingProfile: { area: true, type: "cone", distance: 40 }, activityProfile: { includes: ["damage", "area"], npcFamily: "breath-weapon", areaHitCount: 0 }, damageProfile: { formula: "12d6" } };
assert.equal(areaApproachEligible(breath), true, "a breath weapon with nobody in its cone can be approached");
assert.equal(areaApproachEligible({ ...breath, targetingProfile: { area: true, enemy: true, type: "burst", distance: 10 } }), true, "an enemy-flagged area too");
assert.equal(areaApproachEligible({ ...breath, activityProfile: { ...breath.activityProfile, areaHitCount: 2 } }), false, "already catching enemies: no approach needed");
assert.equal(areaApproachEligible({ name: "Bless", role: "buff", targetingProfile: { area: true, type: "emanation", distance: 15, ally: true }, activityProfile: { includes: ["buff"], areaHitCount: 0 } }), false, "an ally buff isn't approached as an attack");

// Fix 1: the approach list keeps a slot for an area attack (every approach option scores -999 until
// re-scored, so a flat round-robin filled it with Demoralize, Feint and the like).
const approach = (name, extra = {}) => ({ id: name, name, source: "generic", actionCost: 1, score: -999, needsApproach: true, available: true, executable: true, suggestedTarget: { type: "enemy", id: "ogre", name: "Ogre" }, ...extra });
const crowd = [approach("Demoralize"), approach("Feint"), approach("Trip"), approach("Shove"), approach("Draconic Frenzy", { actionCost: 2 }),
  approach("Jaws", { source: "strike" }), approach("Claws", { source: "strike" }), approach("Ignition", { source: "spell-inferred", actionCost: 2 }),
  approach("Hellfire Breath", { source: "system-inferred", actionCost: 2, role: "area-damage", targetingProfile: { area: true, type: "cone", distance: 40 }, activityProfile: { includes: ["damage", "area"], areaHitCount: 0 } })];
const strideStep = { id: "stride", name: "Stride", slug: "stride", actionCost: 1, score: 80, available: true, executable: true };
const pickedNames = approachPool(crowd, [strideStep], { isGM: true }, { economy: "pf2e", totalActions: 3 }, [strideStep]).map((candidate) => candidate.name);
assert.ok(pickedNames.includes("Hellfire Breath"), `the breath makes the approach list: ${pickedNames}`);

// Fix 1: a breath weapon (no enemy flag) still gets a Stride that stops within its cone, even when a
// ranged spell makes the creature keep its distance otherwise.
const breathApproach = crowd.find((candidate) => candidate.name === "Hellfire Breath");
const intoArea = strideIntoArea([strideStep], [breathApproach]);
assert.equal(intoArea.length, 1, "a Stride into breath range is offered");
assert.equal(intoArea[0].activityProfile.approachReach, 35, "it stops within the 40-ft cone (one square short of its tip)");

// Fix 1: a Stride before an area attack ends where the area catches the most enemies (minus allies).
const areaSquares = [sq(1, 1, 5), sq(2, 1, 10), sq(3, 1, 15), sq(3, 2, 20)];
const hitsAt = { [`${sq(1, 1).x},${sq(1, 1).y}`]: [1, 0], [`${sq(2, 1).x},${sq(2, 1).y}`]: [4, 1], [`${sq(3, 1).x},${sq(3, 1).y}`]: [4, 0], [`${sq(3, 2).x},${sq(3, 2).y}`]: [4, 0] };
const fakePlace = (square) => { const [enemies, allies] = hitsAt[`${square.x},${square.y}`] ?? [0, 0]; return { enemies: Array(enemies).fill({}), allies: Array(allies).fill({}) }; };
const bestSquare = bestAreaSquare(areaSquares, fakePlace);
assert.deepEqual([bestSquare.x, bestSquare.y, bestSquare.enemies], [sq(3, 1).x, sq(3, 1).y, 4], "most enemies, no allies, shortest move");
assert.equal(bestAreaSquare([sq(0, 0)], () => ({ enemies: [], allies: [] })), null, "nowhere catches an enemy: no square");

// Fix 1 (cost): only the squares a cheap estimate ranks best get the full placement.
let placeCalls = 0;
const manySquares = Array.from({ length: 60 }, (_, index) => sq(index % 12, Math.floor(index / 12), index));
const countingPlace = (square) => { placeCalls += 1; return fakePlace(square); };
const estimated = bestAreaSquare(manySquares, countingPlace, { estimate: (square) => (square.x === sq(3, 1).x && square.y === sq(3, 1).y ? 4 : 0), limit: 12 });
assert.ok(placeCalls <= 12, `placement evaluated at most 12 times, was ${placeCalls}`);
assert.deepEqual([estimated.x, estimated.y], [sq(3, 1).x, sq(3, 1).y], "the estimate's best square is still found");

// Fix 1: a foe with a ranged Strike that reaches you threatens you from where it stands, so walking
// up to it costs nothing extra; a melee-only foe still threatens only within reach + a Stride.
const rangedFoe = (distance) => ({ id: `g${distance}`, name: "Gunner", distance, meleeReach: 5, hpPercent: 1, actor: { document: { system: { actions: [{ label: "Arquebus", item: { isRanged: true, range: { increment: 150 } } }, { label: "Fist", item: { isRanged: false } }] } } } });
const meleeFoe = (distance) => ({ id: `b${distance}`, name: "Brute", distance, meleeReach: 5, hpPercent: 1 });
const shares = (enemy) => threatsWithShare({ targets: [enemy], enemies: [enemy] }).map((entry) => entry.share);
assert.deepEqual(shares(rangedFoe(50)), [1], "a gunner 50 ft off with a 150-ft arquebus threatens fully");
assert.deepEqual(shares(rangedFoe(250)), [1], "in its second increment (-2) it still shoots");
assert.deepEqual(shares(rangedFoe(350)), [], "beyond two increments it does not");
assert.deepEqual(shares(meleeFoe(50)), [], "a melee brute 50 ft off does not");
assert.deepEqual(shares(meleeFoe(20)), [0.5], "within a Stride of reach: half");

// Fix 2: a split @Damage roll counts every part (Mummy Pharaoh's Sandstorm Wrath: 5d6 fire + 5d6 slashing).
const sandstorm = readDamageProfile({ description: "exhales a @Template[cone|distance:60] of sand that deals @Damage[5d6[fire],5d6[slashing]|options:area-damage]{5d6 fire damage and 5d6 slashing damage} (@Check[reflex|dc:28|basic])." });
assert.equal(sandstorm.formula, "5d6", "the first part stays the formula (execution rolls from the tag itself)");
assert.equal(sandstorm.average, 35, "both 5d6 parts count: 35 average");
assert.deepEqual(sandstorm.types, ["fire", "slashing"]);
const nested = readDamageProfile({ description: "@Damage[(2d6+4)[fire],1d6[persistent,fire]]" });
assert.equal(nested.average, 14.5, "a parenthesised part and a persistent part both count");
const single = readDamageProfile({ description: "@Damage[9d6[poison]|options:area-damage]" });
assert.deepEqual([single.formula, single.type, single.average ?? null], ["9d6", "poison", null], "a one-part roll is unchanged");
