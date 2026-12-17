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

console.log("Draconic Frenzy tests passed.");
