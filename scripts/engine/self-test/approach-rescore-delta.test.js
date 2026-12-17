import assert from "node:assert/strict";
import { approachBaseScore } from "../planner/rescoring.js";

// Pilot: after "Into the Fray: Stride" put the Drifter next to the dragon, Reloading Strike re-scored
// at 122 -- but the rescorer measured that against its own turn-start re-score (120, the scorer
// doesn't re-check reach there) instead of the -999 it was blocked at, so it stayed at -997.
assert.equal(approachBaseScore({ needsApproach: true, score: -999 }, 120), -999, "an out-of-reach approach candidate is priced up from its blocked score");
assert.equal(approachBaseScore({ needsApproach: true, score: 80 }, 120), 120, "an approach candidate scored normally keeps the re-scored base");
assert.equal(approachBaseScore({ score: -999 }, 120), 120, "ordinary candidates keep the re-scored base");
console.log("Approach rescore delta tests passed.");
