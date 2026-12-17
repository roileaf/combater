import assert from "node:assert/strict";
import { readStrideMultiattackActivities, readStrideStrikeActivities } from "../../readers/positional/stride-reader.js";
import { scoreCandidate } from "../scoring.js";
import { REJECTED_SCORE } from "../candidates.js";
import { approachPool } from "../planner.js";

// run10 magus (Inexorable Iron): with the foe 15-35 ft away Combater always played Stride -> Strike,
// Strike, and never Stride -> Spellstrike. Spellstrike is a stationary 2-action melee Strike activity
// (AoN Actions ID 4260: "Make a melee Strike"), limited to Strike reach, with no move-and-Spellstrike
// composite and cut from the approach pool. A Step or Stride composite now carries it, with the reach
// of the magus's own melee weapon (a halberd reaches 10 ft).
const spellstrike = {
  id: "item-spellstrike", slug: "spellstrike", name: "Spellstrike", source: "class-curated", role: "damage",
  actionCost: 2, available: true, traits: ["magus"],
  item: { system: { description: { value: "<p>You cast a spell... Make a melee Strike with a weapon or unarmed attack.</p>" } } },
  activityProfile: { includes: ["spell", "strike"], includesStrike: true, focusedStrike: true, spellstrike: true },
};
const strike = (id, reach, extra = {}) => ({ id: `strike-${id}`, slug: "strike", source: "strike", name: id, actionCost: 1,
  available: true, averageDamage: 10, isRanged: false, range: { max: reach }, traits: ["attack"], ...extra });
const halberd = strike("Halberd", 10, { traits: ["attack", "reach"] });
const sword = strike("Longsword", 5);
const contextAt = (distance) => {
  const orc = { id: "orc", name: "Orc", type: "enemy", distance, hpValue: 40, hpPercent: 1, maxHp: 40, conditions: { slugs: [] } };
  const profile = { actorType: "character", level: 3, speed: 25, reach: 5, hpPercent: 1, conditions: { slugs: [], values: {} } };
  return { profile, actor: { profile }, targets: [], battlefield: { targets: [orc], enemies: [orc], allies: [] } };
};

const stride35 = readStrideMultiattackActivities(contextAt(35), [spellstrike], [halberd]);
assert.equal(stride35.length, 1, "Stride -> Spellstrike reaches a foe 35 ft away with a 10-ft halberd");
assert.equal(stride35[0].actionCost, 3);
assert.equal(stride35[0].activityProfile.strikeReach, 10, "the halberd's reach, not the actor's 5 ft");
assert.equal(stride35[0].activityProfile.spellstrike, true, "still a Spellstrike (charge gate, payoff bonus)");
assert.deepEqual(stride35[0].activityProfile.includes, ["stride", "spell", "strike"]);

const step10 = readStrideMultiattackActivities(contextAt(10), [spellstrike], [sword]);
assert.equal(step10.length, 1, "a Step brings a longsword into reach");
assert.deepEqual(step10[0].activityProfile.includes, ["step", "spell", "strike"]);
assert.deepEqual(readStrideMultiattackActivities(contextAt(10), [spellstrike], [halberd]), [], "already in reach: no move");
assert.deepEqual(readStrideMultiattackActivities(contextAt(60), [spellstrike], [halberd]), [], "two Strides leave no room for it");
const starlit = { ...spellstrike, range: { max: 60, increment: 60 }, targetingProfile: { enemy: true, maxRange: 60 } };
assert.deepEqual(readStrideMultiattackActivities(contextAt(35), [starlit], [halberd]), [], "a ranged (Starlit) Spellstrike doesn't walk in");

// The composite is a real candidate: it scores against the foe it walks to.
const context = contextAt(15);
const composite = readStrideMultiattackActivities(context, [spellstrike], [sword])[0];
const cantrip = { id: "spell-shocking-grasp", slug: "shocking-grasp", name: "Shocking Grasp", source: "spell-curated", role: "damage",
  actionCost: 2, isCantrip: true, rank: 1, averageDamage: 12, available: true,
  activityProfile: { includes: ["damage", "spell"], spell: true }, targetingProfile: { enemy: true, maxRange: 5 }, traits: ["attack"] };
const scored = scoreCandidate(context, composite, [], [sword, cantrip, spellstrike]);
assert.ok(scored.score > REJECTED_SCORE, `Stride -> Spellstrike is priced (${scored.score}: ${scored.reasons?.join(" | ")})`);
// It is still the focused 2-action Strike it is in reach: the move only brings the foe into reach
// (run9 L5-r2: Step -> Spellstrike scored 414 without it, behind Step -> Strike, Strike).
assert.ok(scored.reasons.some((reason) => /focuses attacks on Orc/.test(reason)), `the focused-Strike value survives the move (${scored.reasons.join(" | ")})`);
const inReach = scoreCandidate(contextAt(5), spellstrike, [], [sword, cantrip, spellstrike]);
assert.ok(scored.score >= inReach.score - 60, `the move costs little of Spellstrike's value (${scored.score} vs ${inReach.score} in reach)`);

// run8 L9-r1: Spellstrike channelled a cantrip while the rank-5 Cone of Cold slot sat unused. An area
// spell through Spellstrike affects only the Strike's target (AoN magus class page), so it is a legal
// channel, priced as one target's damage.
const adjacent = contextAt(5);
const coneOfCold = { id: "spell-cone-of-cold", slug: "cone-of-cold", name: "Cone of Cold", source: "spell-curated", role: "damage",
  actionCost: 2, rank: 5, castRank: 5, averageDamage: 42, available: true, saveProfile: { save: "reflex", basic: true },
  activityProfile: { includes: ["damage", "spell"], spell: true }, targetingProfile: { enemy: true, area: true, maxRange: 60 }, traits: ["cold"] };
const frost = { ...cantrip, id: "spell-ray-of-frost", slug: "ray-of-frost", name: "Ray of Frost", averageDamage: 7, targetingProfile: { enemy: true, maxRange: 120 } };
const withCantrip = scoreCandidate(adjacent, spellstrike, [frost], [sword, frost, spellstrike]);
const withCone = scoreCandidate(adjacent, spellstrike, [frost, coneOfCold], [sword, frost, coneOfCold, spellstrike]);
assert.ok(withCone.reasons.some((reason) => /Cone of Cold/.test(reason)), `Spellstrike channels the area spell (${withCone.reasons.join(" | ")})`);
assert.ok(withCone.score > withCantrip.score, `a rank-5 channel is worth more than a cantrip (${withCone.score} vs ${withCantrip.score})`);
const quake = { ...coneOfCold, id: "spell-earthquake", slug: "earthquake", name: "Earthquake", actionCost: 3, averageDamage: 60 };
assert.ok(!scoreCandidate(adjacent, spellstrike, [frost, quake], [sword, frost, quake, spellstrike]).reasons.some((reason) => /Earthquake/.test(reason)),
  "a 3-action spell can't be channelled");

// run10 L9-r2: a halberd magus (Speed 25, reach 10) Strode twice to a Dullahan 40 ft away by grid count
// ([4,8] to [11,10]); one 25-ft Stride to [9,8] already puts it in the halberd's reach. The raw-distance
// pre-filter (Speed + reach = 35) skipped the geometric check for one Stride.
{
  const previousCanvas = globalThis.canvas;
  try {
    globalThis.canvas = { scene: { grid: { distance: 5 } }, grid: { size: 5 }, tokens: { placeables: [] } };
    const cell = (x, y) => ({ x: x * 5 + 2.5, y: y * 5 + 2.5 });
    const dullahan = { id: "d3", name: "Dullahan 3", type: "enemy", distance: 40, disposition: -1, hpValue: 60, hpPercent: 1,
      conditions: { slugs: [], values: {} }, token: { center: cell(11, 10) } };
    const profile = { speed: 25, reach: 5, conditions: { slugs: [], values: {} } };
    const board = { actor: { profile }, profile, token: { id: "magus", center: cell(4, 8) }, targets: [], battlefield: { enemies: [dullahan], targets: [], allies: [] } };
    const approaches = readStrideStrikeActivities(board, [halberd]);
    assert.equal(approaches[0]?.activityProfile?.strideCount, 1, `one Stride reaches the Dullahan (${approaches.map((action) => action.name).join(", ")})`);
    const spellstrikes = readStrideMultiattackActivities(board, [spellstrike], [halberd]);
    assert.equal(spellstrikes[0]?.actionCost, 3, "so Stride -> Spellstrike fits too");
    const far = { ...dullahan, distance: 45, token: { center: cell(13, 10) } };
    const none = readStrideMultiattackActivities({ ...board, battlefield: { enemies: [far], targets: [], allies: [] } }, [spellstrike], [halberd]);
    assert.deepEqual(none, [], "the slack is only one diagonal, checked on the grid");
  } finally {
    globalThis.canvas = previousCanvas;
  }
}

// run10 L9-r2 / L17-r1: every out-of-range spell scores -999, so the two spell slots of the approach
// pool went to whichever spells were listed first (Fly, Shield) and Electric Arc and Implosion never
// got priced after a Stride. Ties are broken by the spell's own average damage.
{
  const spell = (name, averageDamage, extra = {}) => ({ id: name, name, source: "spell-curated", role: "damage", actionCost: 2, score: -999,
    needsApproach: true, available: true, executable: true, averageDamage, suggestedTarget: { type: "enemy", id: "orc", name: "Orc" }, ...extra });
  const spells = [spell("Fly", 0, { role: "buff", actionCost: 2 }), spell("Shield", 0, { role: "buff", actionCost: 1 }), spell("Gouging Claw", 6),
    spell("Telekinetic Projectile", 7), spell("Electric Arc", 10), spell("Implosion", 75)];
  const stride = { id: "stride", name: "Stride", slug: "stride", actionCost: 1, score: 80, available: true, executable: true };
  const picked = approachPool(spells, [stride], { isGM: true }, { economy: "pf2e", totalActions: 3 }, [stride]).map((candidate) => candidate.name);
  assert.ok(picked.includes("Implosion") && picked.includes("Electric Arc"), `the damaging spells make the approach list: ${picked}`);
}

console.log("Magus approach tests passed.");
