import assert from "node:assert/strict";
import { fightEventForMessage, fightEvents, invalidateFightMemory } from "../../rules/fight-memory.js";

// What a chat message says happened in the fight: who hurt, healed or controlled whom.
const combat = { id: "c1", round: 2, started: true };
const speaker = (name) => ({ token: name, actor: name, alias: name });
const taken = ({ victim = "ogre", by = null, hp = 14, temp = 0, isHealing = false, isReverted = false } = {}) => ({
  speaker: speaker(victim),
  actor: { uuid: `Actor.${victim}` },
  timestamp: 1000,
  flags: { pf2e: {
    context: { type: "damage-taken" },
    ...(by ? { origin: { actor: `Actor.${by}` } } : {}),
    appliedDamage: { isHealing, isReverted, updates: [
      { path: "system.attributes.hp.value", value: isHealing ? -hp : hp },
      ...(temp ? [{ path: "system.attributes.hp.temp", value: temp }] : []),
    ] },
  } },
});
const damageRoll = (by, target = null, timestamp = 900) => ({
  speaker: speaker(by),
  actor: { uuid: `Actor.${by}` },
  timestamp,
  flags: { pf2e: { context: { type: "damage-roll", ...(target ? { target: { token: `Scene.s.Token.${target}`, actor: `Actor.${target}` } } : {}) } } },
});

const hit = fightEventForMessage(taken({ by: "fighter", temp: 3 }), combat, []);
assert.deepEqual(hit, {
  combatId: "c1", round: 2, kind: "damage", amount: 17,
  source: { actorUuid: "Actor.fighter", tokenId: null },
  target: { actorUuid: "Actor.ogre", tokenId: "ogre" },
}, "HP and temporary HP lost, credited to the item's owner");

assert.equal(fightEventForMessage(taken({ victim: "fighter", by: "cleric", isHealing: true, hp: 20 }), combat, []).kind, "healing");
assert.equal(fightEventForMessage(taken({ by: "fighter" }), null, []), null, "outside a fight nothing is remembered");
assert.equal(fightEventForMessage(taken({ by: "ogre" }), combat, []), null, "hurting yourself threatens nobody");
assert.equal(fightEventForMessage(taken({ by: "fighter", hp: 0 }), combat, []), null);

// Damage applied without an item: the latest damage roll aimed at that creature.
const recent = [damageRoll("wizard", "ogre", 800), damageRoll("rogue", "goblin", 900)];
assert.equal(fightEventForMessage(taken(), combat, recent).source.actorUuid, "Actor.wizard");
assert.equal(fightEventForMessage(taken(), combat, [damageRoll("rogue", "goblin")]).source, null, "nobody is blamed for someone else's hit");
assert.equal(fightEventForMessage(taken(), combat, [damageRoll("wizard", "ogre", -500000)]).source, null, "nor for one from long ago");

// Control: a control spell cast, or a maneuver that worked.
const spell = { speaker: speaker("wizard"), actor: { uuid: "Actor.wizard" }, item: { type: "spell", name: "Slow", slug: "slow" }, flags: { pf2e: { casting: { id: "e" } } } };
assert.equal(fightEventForMessage(spell, combat, []).kind, "control");
assert.equal(fightEventForMessage({ ...spell, item: { type: "spell", name: "Fireball", slug: "fireball" } }, combat, []), null);
const trip = (outcome) => ({ speaker: speaker("monk"), actor: { uuid: "Actor.monk" }, flags: { pf2e: { context: { type: "skill-check", outcome, options: ["action:trip"] } } } });
assert.equal(fightEventForMessage(trip("success"), combat, []).kind, "control");
assert.equal(fightEventForMessage(trip("failure"), combat, []), null);

// The memory is the chat log: undone damage and other fights don't count.
const previousGame = globalThis.game;
try {
  const stamped = (event, extra = {}) => ({ flags: { "pf2e-combater": { fightEvent: event }, ...extra } });
  const contents = [
    stamped(hit),
    stamped({ ...hit, combatId: "old" }),
    stamped(hit, { pf2e: { appliedDamage: { isReverted: true } } }),
    { flags: {} },
  ];
  globalThis.game = { ...previousGame, messages: { contents } };
  invalidateFightMemory();
  assert.equal(fightEvents("c1").length, 1);
  contents.push(stamped(hit));
  assert.equal(fightEvents("c1").length, 1, "read once until a message changes");
  invalidateFightMemory();
  assert.equal(fightEvents("c1").length, 2);
  assert.deepEqual(fightEvents(null), []);
} finally {
  globalThis.game = previousGame;
  invalidateFightMemory();
}

console.log("Fight memory tests passed.");
