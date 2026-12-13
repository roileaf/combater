import assert from "node:assert/strict";
import { createCombaterApi } from "../../api/index.js";
import { MODULE_ID } from "../../constants.js";
import { scoreCuratedRoleTactics } from "../scoring/role-tactics.js";
import { scoreRoleTactics } from "../scoring/tactics.js";

// Issue #22's smaller findings, seen while a script ran a Giant Rat's turns.
const enemy = { id: "t-fighter", name: "Fighter", distance: 15, hpPercent: 1, token: { id: "t-fighter" } };
function ratContext({ temperament = "coward", hp = 0.125 } = {}) {
  const profile = { actorType: "npc", name: "Giant Rat", hp: { percent: hp }, reach: 5, speed: 30 };
  const token = { id: "t-rat", flags: { [MODULE_ID]: { tacticPersonalityOverride: { role: "auto", temperament } } } };
  return {
    profile,
    actor: { name: "Giant Rat", type: "npc", profile, document: { type: "npc", items: [], system: {} } },
    token,
    battlefield: { enemies: [enemy], targets: [enemy], allies: [] },
    combat: { round: 2 },
  };
}

// 1. Stride Away is a plain action: its reasons never claim a defensive reaction is waiting.
const strideAway = {
  id: "retreat-stride", name: "Stride Away", slug: "stride", actionCost: 1, actionType: "action", source: "system-inferred",
  role: "defense", curated: { role: "defense" }, activityProfile: { includes: ["stride"], retreat: true, threatsEscaped: 1 },
};
const context = ratContext();
const retreat = scoreCuratedRoleTactics(context, strideAway, { role: "defense", profile: context.profile, reasons: [], score: 0, pressure: {} });
assert.equal(retreat.reasons.some((reason) => /reaction/i.test(reason)), false, `Stride Away gave a reaction reason: ${retreat.reasons}`);
assert.ok(retreat.score > 0, "backing off is still worth it");
const shieldBlock = { name: "Shield Block", slug: "shield-block", actionType: "reaction", actionCost: "reaction", source: "system-inferred", role: "defense", curated: { role: "defense" } };
assert.ok(
  scoreCuratedRoleTactics(context, shieldBlock, { role: "defense", profile: context.profile, reasons: [], score: 0, pressure: {} }).reasons
    .includes("Defensive reaction is available for the trigger."),
  "a real defensive reaction keeps its reason",
);
const raiseShield = { name: "Raise a Shield", slug: "raise-a-shield", actionType: "action", actionCost: 1, source: "system-inferred", role: "defense", curated: { role: "defense" } };
assert.equal(
  scoreCuratedRoleTactics(context, raiseShield, { role: "defense", profile: context.profile, reasons: [], score: 0, pressure: {} }).reasons
    .some((reason) => /reaction/i.test(reason)),
  false,
  "a defensive action that is not a reaction does not mention one",
);

// 2. Planning again from the square it backed off to, the wounded coward does not Step back in.
const step = { id: "step", name: "Step", slug: "step", source: "generic", actionCost: 1, actionType: "action", role: "mobility" };
const backIn = scoreRoleTactics(context, step, { role: "mobility", profile: context.profile, target: enemy });
assert.ok(backIn.score < 0, `a wounded coward scored a Step back toward the enemy at ${backIn.score}`);
assert.equal(backIn.reasons.includes("Closes distance toward the target."), false);
const brave = ratContext({ temperament: "aggressive" });
const approach = scoreRoleTactics(brave, step, { role: "mobility", profile: brave.profile, target: enemy });
assert.ok(approach.score > 0 && approach.reasons.includes("Closes distance toward the target."), "an aggressive creature still closes in");
const healthy = ratContext({ hp: 1 });
assert.ok(scoreRoleTactics(healthy, step, { role: "mobility", profile: healthy.profile, target: enemy }).score > 0, "an unhurt coward still closes in");

// 3. A script's endTurn lets the window move on to the next creature.
const saved = globalThis.game;
try {
  const rat = { id: "c-rat", name: "Giant Rat" };
  const combat = { started: true, round: 1, combatant: rat, combatants: { get: (id) => (id === rat.id ? rat : null) } };
  rat.combat = combat;
  globalThis.game = { user: { isGM: true }, combat, combats: { contents: [combat] } };
  const followed = [];
  const api = createCombaterApi({
    panelFor: async () => null,
    turnControl: async () => { combat.combatant = { id: "c-fighter" }; },
    identity: () => ({}),
    afterTurnEnd: async (endedId, active) => followed.push([endedId, active.combatant.id]),
  });
  assert.equal((await api.endTurn({ combatantId: "c-rat" })).status, "ended");
  assert.deepEqual(followed, [["c-rat", "c-fighter"]], "the window is told whose turn ended");

  combat.combatant = rat;
  const stubborn = createCombaterApi({
    panelFor: async () => null,
    turnControl: async () => { combat.combatant = { id: "c-fighter" }; },
    identity: () => ({}),
    afterTurnEnd: async () => { throw new Error("window gone"); },
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await stubborn.endTurn({ combatantId: "c-rat" })).status, "ended", "the turn still ended when the window cannot follow");
  } finally {
    console.warn = warn;
  }
} finally {
  if (saved === undefined) delete globalThis.game;
  else globalThis.game = saved;
}

console.log("Retreat and turn-follow tests passed.");
