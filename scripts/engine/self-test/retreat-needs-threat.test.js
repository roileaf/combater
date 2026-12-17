import assert from "node:assert/strict";
import { scoreActivityProfileTactics } from "../scoring/activity-tactics.js";

// Stride Away -> Strike earns its "moves out of melee" bonus only when something is in melee with
// you. With every enemy 20+ ft off it is a wasted Stride before the shot.
const orc = { id: "orc", name: "Orc", type: "enemy", distance: 30, hpPercent: 1, conditions: { slugs: [], values: {} } };
const profile = { actorType: "character", level: 5, speed: 25, hpPercent: 1, conditions: { slugs: [], values: {} } };
const context = { profile, actor: { profile }, targets: [orc], battlefield: { targets: [orc], enemies: [orc], allies: [] } };
const strideAwayShot = { id: "stride-away-strike-bow", name: "Stride Away -> Bow", source: "system-inferred", actionCost: 2, item: { system: { range: { increment: 60 } } }, activityProfile: { includesStrike: true, retreatBeforeStrike: true, strideCount: 1 } };

const calm = scoreActivityProfileTactics(context, strideAwayShot, { profile, target: orc, score: 100, reasons: [], pressure: { meleeThreats: [] } });
const pressed = scoreActivityProfileTactics(context, strideAwayShot, { profile, target: orc, score: 100, reasons: [], pressure: { meleeThreats: [{ ...orc, distance: 5 }] } });
assert.ok(pressed.score >= calm.score + 50, `retreating is worth it only under melee pressure (${pressed.score} vs ${calm.score})`);
assert.ok(!calm.reasons.some((reason) => /out of melee/i.test(reason)), "no 'moves out of melee' reason when nothing is in melee");

console.log("Retreat needs a threat tests passed.");
