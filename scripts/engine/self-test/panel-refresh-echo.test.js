import assert from "node:assert/strict";
import { combatantChangeIsTurnBookkeeping, queuedRefreshAlreadyCovered } from "../../state/panel-refresh-gate.js";
import { upcomingTurnChange } from "../../ui/panel/upcoming-turns.js";

// A step writes its own flags, then refreshes the panel. The debounced echo of those writes is
// already covered by that refresh render and must not rebuild the plan again.
assert.equal(queuedRefreshAlreadyCovered({ _refreshRenderStartedAt: 200 }, 150), true);
// A change that arrived after the render began still needs its own refresh.
assert.equal(queuedRefreshAlreadyCovered({ _refreshRenderStartedAt: 200 }, 250), false);
assert.equal(queuedRefreshAlreadyCovered({ _refreshRenderStartedAt: 200 }, 200), false);
// No refresh render yet (only direct draft renders, which reuse cached preparation).
assert.equal(queuedRefreshAlreadyCovered({}, 150), false);
assert.equal(queuedRefreshAlreadyCovered(null, 150), false);
assert.equal(queuedRefreshAlreadyCovered({ _refreshRenderStartedAt: 200 }, null), false);

// PF2e's per-turn combatant stamps don't change anything the panel shows.
assert.equal(combatantChangeIsTurnBookkeeping({ _id: "c1", "flags.pf2e.roundOfLastTurn": 3, _stats: { modifiedTime: 1 } }), true);
assert.equal(combatantChangeIsTurnBookkeeping({ flags: { pf2e: { roundOfLastTurnEnd: 3 } } }), true);
assert.equal(combatantChangeIsTurnBookkeeping({ flags: { pf2e: { roundOfLastTurn: 3, roundOfLastTurnEnd: 3 } }, _stats: {} }), true);
// Anything else on the combatant still refreshes: initiative, defeat, Delay, other pf2e flags.
assert.equal(combatantChangeIsTurnBookkeeping({ initiative: 14 }), false);
assert.equal(combatantChangeIsTurnBookkeeping({ "flags.pf2e.roundOfLastTurn": 3, defeated: true }), false);
assert.equal(combatantChangeIsTurnBookkeeping({ flags: { "pf2e-combater": { delayedTurn: {} } } }), false);
assert.equal(combatantChangeIsTurnBookkeeping({ flags: { pf2e: { overridePriority: { 1: 2 } } } }), false);
assert.equal(combatantChangeIsTurnBookkeeping({ "flags.pf2e.overridePriority": 1 }), false);
assert.equal(combatantChangeIsTurnBookkeeping({ _stats: {} }), false);
assert.equal(combatantChangeIsTurnBookkeeping(undefined), false);

// Combater's own actor/token flags never change the upcoming-turn cards.
assert.equal(upcomingTurnChange({ "flags.pf2e-combater.actionReceipts.entries.x.cost": 1, _stats: {} }), false);
assert.equal(upcomingTurnChange({ flags: { "pf2e-combater": { sharedDraftPlans: {} } } }), false);
assert.equal(upcomingTurnChange({ flags: { "pf2e-combater": { "-=sharedDraftPlans": null } } }), false);
// Names, portraits, visibility and system flags still do.
assert.equal(upcomingTurnChange({ name: "Renamed" }), true);
assert.equal(upcomingTurnChange({ hidden: true }), true);
assert.equal(upcomingTurnChange({ flags: { pf2e: { linkToActorSize: false } } }), true);
assert.equal(upcomingTurnChange({ flags: { "pf2e-combater": {}, pf2e: {} } }), true);
assert.equal(upcomingTurnChange({ "flags.pf2e-combater.tactic": 1, img: "a.webp" }), true);

console.log("panel refresh echo: ok");
