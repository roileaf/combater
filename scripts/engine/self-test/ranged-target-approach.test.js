import assert from "node:assert/strict";
import { rangedTargetApproachTarget } from "../candidates.js";
import { t } from "../../i18n.js";

// A 30-ft enemy-targeted action (Taunt, Shielding Taunt) with every foe beyond 30 ft at turn start is still
// usable after a Stride: offer it as an approach toward the nearest foe (run7 Guardian boards: Stride, Stride,
// Shielding Taunt was never plannable).
const noTarget = t("ScoreReason.NoAttackableEnemyTarget", "No attackable enemy target.");
const taunt = { id: "taunt", name: "Taunt", slug: "taunt", source: "custom-curated", role: "debuff", actionCost: 1, score: -999, reason: noTarget,
  targetingProfile: { enemy: true, maxRange: 30 } };
const context = { battlefield: { enemies: [{ id: "boss", name: "Boss", distance: 50 }, { id: "far", name: "Far", distance: 80 }], allies: [] } };
assert.equal(rangedTargetApproachTarget(context, taunt)?.id, "boss", "approach the nearest foe");
assert.equal(rangedTargetApproachTarget(context, { ...taunt, targetingProfile: { enemy: true } }), null, "no range: not an approach");
assert.equal(rangedTargetApproachTarget(context, { ...taunt, targetingProfile: { enemy: true, maxRange: 30, area: true } }), null, "areas have their own approach");
assert.equal(rangedTargetApproachTarget(context, { ...taunt, reason: "Something else." }), null, "only the no-target rejection");
assert.equal(rangedTargetApproachTarget({ battlefield: { enemies: [{ id: "x", distance: 20 }] } }, taunt), null, "a foe already in range: rejected for another reason");

console.log("Ranged-target approach tests passed.");
