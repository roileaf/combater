import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";
import { findCustomAction } from "../../catalog/custom-actions.js";
import { HARD_BLOCK_SCORE } from "../scoring/weights.js";

// Act Together (AoN Classes 18, Summoner tandem actions): "you and your eidolon act as one" -- with no eidolon
// manifested it does nothing. run8 L17-horde Summoner_Beast_17-r1 opened with it, no eidolon on the board.
const enemy = { id: "thief", name: "Flamboyant Thief 1", distance: 30, hpValue: 225, hpMax: 225, hostile: true, disposition: -1, level: 17 };
function context({ eidolons = [], combatState = {} } = {}) {
  return {
    profile: { classSlug: "summoner", classSlugs: ["summoner"], level: 17, speed: 25, combatState, conditions: { slugs: [], values: {} }, hp: { value: 200, max: 200 } },
    token: { id: "summoner", name: "Summoner Beast 17" },
    targets: [enemy],
    battlefield: { enemies: [enemy], allies: [], targets: [enemy] },
    eidolons,
  };
}
const actTogether = { id: "act-together", name: "Act Together", source: "custom-curated", ...findCustomAction("act-together"), slug: "act-together", actionCost: 1 };

assert.equal(scoreCandidate(context(), actTogether).score, HARD_BLOCK_SCORE, "Act Together is blocked with no eidolon");
assert.notEqual(scoreCandidate(context({ combatState: { eidolonManifested: true } }), actTogether).score, HARD_BLOCK_SCORE, "a manifested eidolon keeps it");
assert.notEqual(scoreCandidate(context({ eidolons: [{ id: "eid", name: "Eidolon" }] }), actTogether).score, HARD_BLOCK_SCORE, "an eidolon on the board keeps it");

console.log("Tandem needs eidolon tests passed.");
