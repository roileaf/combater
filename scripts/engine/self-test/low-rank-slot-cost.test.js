import assert from "node:assert/strict";
import { spellTacticalAdjustment } from "../scoring/spells.js";

// A boss or a horde is what the slots are for -- the top ranks. A rank-1 Harm in a level-15
// cleric's horde fight is still a slot spent on cantrip-sized damage: it keeps its slot cost.
const enemies = [1, 2, 3].map((index) => ({ id: `e${index}`, name: `Oni ${index}`, distance: 20, hpPercent: 0.9, attackTargetable: true }));
const context = { isGM: false, profile: { level: 15 }, battlefield: { enemies, allies: [] }, targets: enemies };
const spell = (rank) => ({ id: `harm-${rank}`, name: "Harm", slug: "harm", source: "spell-curated", rank, castRank: rank, actionCost: 2, activityProfile: {}, item: { type: "spell" } });

const low = spellTacticalAdjustment(spell(1), "damage", context);
assert.ok(low.scoreDelta < 0, `rank-1 slot in a serious level-15 fight should cost something (got ${low.scoreDelta})`);
const top = spellTacticalAdjustment(spell(8), "damage", context);
assert.ok(top.scoreDelta > 0, `top-rank slot in a serious fight is worth spending (got ${top.scoreDelta})`);

// A slot spell that does no more damage than a cantrip on offer: keep the slot.
const harm1 = { ...spell(1), actionCost: 1, damageProfile: { average: 4.5 } };
const voidWarp = { id: "void-warp", name: "Void Warp", slug: "void-warp", source: "spell-curated", isCantrip: true, rank: 0, actionCost: 2, damageProfile: { average: 10 }, activityProfile: { cantrip: true }, item: { type: "spell" } };
const withCantrip = spellTacticalAdjustment(harm1, "damage", context, [harm1, voidWarp]);
const alone = spellTacticalAdjustment(harm1, "damage", context, [harm1]);
assert.ok(withCantrip.scoreDelta <= alone.scoreDelta - 30, `a cantrip doing as much makes the slot a waste (${withCantrip.scoreDelta} vs ${alone.scoreDelta})`);
const bigHarm = { ...spell(1), actionCost: 2, damageProfile: { average: 12.5 } };
assert.equal(spellTacticalAdjustment(bigHarm, "damage", context, [bigHarm, voidWarp]).scoreDelta, spellTacticalAdjustment(bigHarm, "damage", context, [bigHarm]).scoreDelta, "more damage than the cantrip: no extra cost");

// Spiritual Armament strikes again every round it is sustained: one cast's damage isn't comparable.
const armament = { ...harm1, id: "armament", name: "Spiritual Armament", slug: "spiritual-armament", activityProfile: { sustained: true } };
assert.equal(spellTacticalAdjustment(armament, "damage", context, [armament, voidWarp]).scoreDelta, spellTacticalAdjustment(armament, "damage", context, [armament]).scoreDelta, "a sustained spell is not judged against a cantrip");

console.log("Low-rank slot cost tests passed.");
