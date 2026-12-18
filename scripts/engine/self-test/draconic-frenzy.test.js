import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";

// Draconic Frenzy: "two claw Strikes and one wing Strike" is three Strikes. Its description reaches the
// classifier twice (the action's own and its item's), and both copies were counted: six Strikes.
const text = "<p>The dragon makes two claw Strikes and one wing Strike in any order.</p>";
const frenzy = { name: "Draconic Frenzy", slug: "draconic-frenzy", description: text, item: { system: { description: { value: text } } } };
const classified = classifySystemAction(frenzy, { actionCost: 2 });
assert.equal(classified?.activityProfile?.countedStrikes, 3, `three Strikes, counted once (got ${classified?.activityProfile?.countedStrikes})`);

// Out of reach, a dragon has five Strikes and Draconic Frenzy to approach with; the pool keeps five,
// and listing order cut the Frenzy. A multi-Strike activity goes first among Strikes.
{
  const { approachPool } = await import("../planner.js");
  const strike = (name) => ({ id: name, name, slug: name.toLowerCase(), source: "strike", actionCost: 1, score: -999, available: true,
    executable: true, needsApproach: true, activityProfile: { includesStrike: true }, suggestedTarget: { type: "enemy", id: "pc", name: "PC" } });
  const frenzyApproach = { ...strike("Draconic Frenzy"), source: "system-inferred", actionCost: 2,
    activityProfile: { includesStrike: true, multiStrike: true, countedStrikes: 3 } };
  const stride = { id: "stride", name: "Stride", slug: "stride", actionCost: 1, score: 80, available: true, executable: true };
  const pool = [strike("Claw"), strike("Jaws"), strike("Tail"), strike("Wing"), strike("Horns"), frenzyApproach];
  const picked = approachPool(pool, [stride], { isGM: true }, { economy: "pf2e", totalActions: 3 }, [stride]).map((candidate) => candidate.name);
  assert.ok(picked.includes("Draconic Frenzy"), `Draconic Frenzy makes the approach list: ${picked}`);
}

// After a Stride the approach candidate still names its target by reference; reach is read from the
// creature's entry on the board, not the bare reference (which has no distance).
{
  const { bestTargetForAction } = await import("../scoring/targets.js");
  const pc = { id: "pc", name: "Fighter", type: "enemy", distance: 5, hpPercent: 1, conditions: { slugs: [] } };
  const context = { isGM: true, profile: { reach: 5 }, battlefield: { enemies: [pc], allies: [], targets: [pc] }, targets: [pc] };
  const target = bestTargetForAction(context, { name: "Draconic Frenzy", role: "multiattack", preferredTarget: { id: "pc", name: "Fighter", type: "enemy" },
    targetingProfile: { enemy: true }, activityProfile: { multiStrike: true } }, "multiattack");
  assert.equal(target?.distance, 5, "the reference resolves to the creature on the board");
}

// Its Strikes are the Claws and the Wing, not the dragon's best (Jaws): the Frenzy reaches only as
// far as its shortest named attack. A Large dragon's 10-ft Jaws said nothing about its 5-ft Claws,
// and it Frenzied a gunslinger 10 ft away without moving (pilot L9 Omen Dragon r2).
assert.deepEqual(classified.activityProfile.countedStrikeNames, ["claw", "claw", "wing"], "the named attacks, one per Strike");
assert.equal(classifySystemAction({ ...frenzy, description: "<p>It makes two Strikes.</p>", item: null }, { actionCost: 2 })?.activityProfile?.countedStrikeNames,
  undefined, "a count without attack names names none");
{
  const { countedStrikeReach } = await import("../../readers/positional/tactic-helpers.js");
  const melee = (name, reach) => ({ name, source: "strike", isRanged: false, range: { max: reach } });
  const strikes = [melee("Jaws", 10), melee("Claw", 5), melee("Wing", 10), { name: "Spit", source: "strike", isRanged: true, range: { increment: 30 } }];
  assert.equal(countedStrikeReach(classified, strikes), 5, "the Claws' 5 ft, not the Jaws' 10");
  assert.equal(countedStrikeReach(classified, [melee("Jaws", 10), melee("Claw", 5)]), null, "a named attack it lacks: unknown");
  assert.equal(countedStrikeReach({ activityProfile: { countedStrikes: 2 } }, strikes), null, "no names: unknown");

  const { scoreCandidate } = await import("../scoring.js");
  const pc = { id: "pc", name: "Sniper", type: "enemy", distance: 10, hpPercent: 1, ac: 26, level: 9, conditions: { slugs: [] } };
  const context = { isGM: true, profile: { reach: 10, speed: 40, hpPercent: 1, conditions: { slugs: [] } }, battlefield: { enemies: [pc], allies: [] } };
  const jaws = { ...melee("Jaws", 10), id: "jaws", slug: "jaws", role: "damage", actionCost: 1, available: true, traits: ["attack"],
    averageDamage: 18.5, damageProfile: { average: 18.5 }, activityProfile: { includes: ["strike"] }, targetingProfile: { enemy: true, reach: true } };
  const claw = { ...jaws, ...melee("Claw", 5), id: "claw", slug: "claw", averageDamage: 16.5, damageProfile: { average: 16.5 } };
  const wing = { ...jaws, ...melee("Wing", 10), id: "wing", slug: "wing", averageDamage: 14, damageProfile: { average: 14 } };
  const scored = scoreCandidate(context, { ...classified, id: "frenzy", available: true }, [], [jaws, claw, wing]);
  assert.ok(scored.reasons.some((reason) => /No enemy is in reach for/.test(reason)),
    `10 ft away, the Claws don't reach: ${scored.reasons.join(" | ")}`);
  const near = scoreCandidate({ ...context, battlefield: { enemies: [{ ...pc, distance: 5 }], allies: [] } }, { ...classified, id: "frenzy", available: true }, [], [jaws, claw, wing]);
  assert.ok(near.reasons.some((reason) => /makes .* Strikes for one action/.test(reason)), `adjacent, all three land: ${near.reasons.join(" | ")}`);
}

console.log("Draconic Frenzy tests passed.");
