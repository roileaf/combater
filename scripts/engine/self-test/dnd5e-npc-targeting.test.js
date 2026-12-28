import assert from "node:assert/strict";
import { buildDnd5eCandidates, scoreDnd5eAction } from "../../systems/dnd5e/actions.js";
import { fightEventForMessage, fightEvents, invalidateFightMemory } from "../../rules/fight-memory.js";
import { hpFightEvent, hpFightEvents, noteDamageSource, passDamageSource } from "../../systems/dnd5e/fight-memory.js";
import { foeDanger, npcSmarts } from "../../rules/npc-targeting.js";

// D&D 5e: an NPC picks its target by the fight, like on PF2e.
const previousGame = globalThis.game;
const activities = (list) => Object.assign(new Map(list.map((entry) => [entry.id, entry])), { contents: list });
const weapon = (name, { toHit = 6, damage = "1d8 + 4", ranged = false } = {}) => ({
  id: name, name, type: "weapon", img: "",
  system: {
    equipped: true, range: { value: ranged ? 80 : null, reach: ranged ? null : 5, units: "ft" },
    activities: activities([{
      id: `${name}-attack`, type: "attack", activation: { type: "action" },
      attack: { type: { value: ranged ? "ranged" : "melee", classification: "weapon" } },
      range: { value: ranged ? 80 : 5, units: "ft", reach: ranged ? null : 5 },
      labels: { toHit: `+${toHit}`, damages: [{ formula: damage }] },
      target: { affects: { type: "" }, template: { type: "" } },
    }]),
  },
});
const classItem = (identifier, progression = "none") => ({ id: `c-${identifier}`, type: "class", name: identifier, system: { identifier, levels: 5, spellcasting: { progression } } });
const pc = (id, items, { ac = 15, distance = 20, ...extra } = {}) => ({
  id, name: id, type: "enemy", distance, hpPercent: 1, ac, conditions: { slugs: [] },
  actor: { document: { id, uuid: `Actor.${id}`, type: "character", items, system: { details: { level: 5 }, attributes: { ac: { value: ac }, hp: { value: 38, max: 38 } }, abilities: {} } } },
  ...extra,
});
const wizard = (extra) => pc("wizard", [classItem("wizard", "full"), weapon("Staff")], extra);
const cleric = (extra) => pc("cleric", [classItem("cleric", "full"), weapon("Mace")], extra);
const fighter = (extra) => pc("fighter", [classItem("fighter"), weapon("Greatsword")], extra);
const paladin = (extra) => pc("paladin", [classItem("paladin", "half"), weapon("Longsword")], extra);
const event = (kind, source, target, amount, round = 1) => ({
  combatId: "c1", round, kind, amount,
  source: { actorUuid: `Actor.${source}`, tokenId: source }, target: { actorUuid: `Actor.${target}`, tokenId: target },
});
const bow = weapon("Longbow", { ranged: true });
const claw = weapon("Claw");
const npc = (enemies, { items = [bow], int = 0, type = "humanoid", round = 2, fight = [], isGM = true, actorType = "npc" } = {}) => ({
  isGM, combat: { id: "c1", round, turn: 0, started: true }, fightEvents: fight, token: { id: "ogre" },
  actor: { document: { id: "ogre", uuid: "Actor.ogre", name: "Ogre", type: actorType, items, system: { abilities: { int: { mod: int } }, details: { cr: 2, level: 3, type: { value: type } }, attributes: {} } } },
  profile: { actorType, speed: 30, hp: { percent: 1 }, conditions: { slugs: [] } },
  enemies, allies: [],
});
const all = (context) => { const built = buildDnd5eCandidates(context); return [...built.candidates, ...built.approachable]; };
const attack = (context, name = "Longbow") => all(context).find((candidate) => candidate.name === name);
const pick = (context, name) => attack(context, name)?.preferredTarget?.id;

try {
  globalThis.game = { system: { id: "dnd5e" }, user: { isGM: true }, messages: { contents: [] }, combats: new Map() };

  // --- Who is chosen --------------------------------------------------------------------------------
  const fought = npc([paladin(), cleric(), wizard(), fighter()], { fight: [event("damage", "fighter", "goblin", 47), event("damage", "wizard", "goblin", 9)] });
  assert.equal(pick(fought), "fighter", "the one dealing the damage");
  assert.ok(attack(fought).reasons.includes("Dealt 47 damage this fight."), attack(fought).reasons.join(" | "));
  const healed = npc([paladin(), cleric(), fighter()], { fight: [event("healing", "cleric", "fighter", 45), event("damage", "fighter", "goblin", 12)] });
  assert.equal(pick(healed), "cleric", "or the one keeping them up");
  assert.equal(pick(npc([fighter({ ac: 20 }), fighter({ id: "duelist", name: "duelist", ac: 13 })])), "duelist", "equal danger: the easier one to hit");
  assert.equal(pick(npc([wizard(), fighter()], { fight: [event("damage", "wizard", "goblin", 20), event("damage", "fighter", "ogre", 20)] })), "fighter", "a grudge settles it");

  // --- Smarts ---------------------------------------------------------------------------------------
  assert.equal(npcSmarts(npc([], { type: "undead", int: -4 })), "mindless", "a zombie");
  assert.equal(npcSmarts(npc([], { type: "beast", int: -4 })), "animal", "a wolf");
  assert.equal(npcSmarts(npc([], { type: "beast", int: -1 })), "animal");
  assert.equal(npcSmarts(npc([], { type: "giant", int: -3 })), "average", "an ogre");
  assert.equal(npcSmarts(npc([], { type: "humanoid", int: 3 })), "clever");
  const spread = () => [wizard({ distance: 40 }), fighter({ distance: 10 })];
  assert.equal(pick(npc(spread(), { type: "undead", int: -4, fight: [event("damage", "wizard", "goblin", 90)] })), "fighter", "mindless: the nearest");
  assert.equal(pick(npc([wizard(), fighter()], { type: "beast", int: -4, fight: [event("damage", "wizard", "goblin", 90), event("damage", "fighter", "ogre", 5)] })), "fighter", "an animal bites back");
  assert.equal(pick(npc([fighter(), wizard()], { int: 3 })), "wizard", "clever: the caster");
  const clever = npc([fighter(), paladin(), wizard()], { int: 3 });
  assert.equal(foeDanger(clever, clever.enemies[0]), foeDanger(clever, clever.enemies[1]), "a paladin's few slots don't make a caster");

  // --- Walking to it --------------------------------------------------------------------------------
  const melee = { items: [claw], fight: [event("damage", "wizard", "goblin", 60)] };
  assert.equal(pick(npc([fighter({ distance: 15 }), wizard({ distance: 30 })], melee), "Claw"), "wizard", "it walks to the foe it wants, not the closest");
  assert.equal(pick(npc([fighter({ distance: 15 }), wizard({ distance: 90 })], melee), "Claw"), "fighter", "unless that one is too far");
  // Someone worse in front of it is still worth hitting.
  const alone = attack(npc([fighter({ distance: 5 })], melee), "Claw").score;
  const tempted = attack(npc([fighter({ distance: 5 }), wizard({ distance: 30 })], melee), "Claw");
  assert.equal(tempted.preferredTarget.id, "fighter");
  assert.ok(tempted.score < alone && tempted.score >= alone * 0.7, `${tempted.score} vs ${alone}`);
  assert.equal(scoreDnd5eAction(npc([fighter({ distance: 5 })], melee), tempted).preferredTarget.id, "fighter", "re-scored the same way on a projected board");

  // A Move is offered beside the foe it wants, unless it fights better from where it stands.
  const canvas = globalThis.canvas;
  try {
    globalThis.canvas = { scene: { grid: { distance: 5 } }, grid: { size: 100, distance: 5 }, tokens: { placeables: [], get: () => null } };
    const at = (id, x, y) => ({ center: { x, y }, token: { id, center: { x, y } } });
    const board = (items, extra = {}) => ({ ...npc([fighter({ distance: 5, ...at("fighter", 150, 50) }), wizard({ distance: 20, ...at("wizard", 50, 450) })], { ...melee, items, ...extra }), token: { id: "ogre", center: { x: 50, y: 50 } } });
    const toward = (context) => all(context).filter((candidate) => candidate.id.startsWith("dnd5e-toward-"));
    const [move] = toward(board([claw]));
    assert.equal(move?.preferredTarget.id, "wizard");
    assert.equal(Math.max(Math.abs(move.destination.x - 50), Math.abs(move.destination.y - 450)), 100, "next to it");
    assert.equal(scoreDnd5eAction(board([claw]), move).score, 0, "moving is free");
    assert.equal(toward(board([claw, weapon("Longbow", { ranged: true, damage: "4d8 + 4" })])).length, 0, "an archer doesn't walk into melee");
    assert.equal(toward(board([claw], { actorType: "character", isGM: false })).length, 0, "nor is a player told to");
  } finally {
    globalThis.canvas = canvas;
  }

  // --- Everyone else is unchanged -------------------------------------------------------------------
  const player = npc([wizard({ ac: 17 }), fighter()], { actorType: "character", isGM: false, fight: [event("damage", "wizard", "goblin", 90)] });
  assert.equal(pick(player), "fighter");
  assert.ok(!attack(player).reasons.some((reason) => /this fight/.test(reason)));

  // --- Memory: hit points -----------------------------------------------------------------------------
  const combat = { id: "c1", round: 2, started: true, combatants: [{ id: "x", tokenId: "ogre", actorId: "ogre" }, { id: "y", tokenId: "fighter", actorId: "fighter" }] };
  const actor = (id, value, temp = 0) => ({ id, uuid: `Actor.${id}`, token: { id }, system: { attributes: { hp: { value, temp } } } });
  const options = (value, temp = 0, extra = {}) => ({ dnd5e: { hp: { value, temp } }, ...extra });
  const by = (name) => ({ actorUuid: `Actor.${name}`, tokenId: name });
  const message = (type, name, targets = [], timestamp = 1000) => ({ type, timestamp, speaker: { token: name, actor: name }, system: { targets: targets.map((id) => ({ token: `Scene.s.Token.${id}`, actor: `Actor.${id}` })) }, rolls: [] });
  const fightersHit = (combats) => hpFightEvents(combats, { actor: actor("fighter", 20), options: options(30), source: by("ogre"), recent: [], now: 1000 });
  const drop = (input) => hpFightEvent({ combat, recent: [], now: 1000, ...input });

  assert.deepEqual(drop({ actor: actor("ogre", 40), options: options(50, 5), source: by("fighter") }), {
    combatId: "c1", round: 2, kind: "damage", amount: 15, source: by("fighter"), target: by("ogre"), at: 1000,
  }, "hit points and temporary hit points lost");
  const heal = drop({ actor: actor("fighter", 30), options: options(20), source: by("cleric") });
  assert.deepEqual([heal.kind, heal.amount, heal.source.tokenId], ["healing", 10, "cleric"]);
  assert.equal(drop({ actor: actor("fighter", 20, 8), options: options(20), source: by("cleric") }), null, "temporary hit points aren't healing");
  assert.equal(drop({ actor: actor("ogre", 40), options: options(50), source: by("ogre") }), null, "hurting yourself threatens nobody");
  assert.equal(drop({ actor: actor("fighter", 38), options: options(5, 0, { isRest: true }), source: null }), null, "a rest isn't healing");
  assert.equal(drop({ actor: actor("stranger", 1), options: options(9), source: by("fighter") }), null, "not in this fight");
  // Typed into the sheet or the token bar: the latest damage roll aimed at it.
  assert.equal(drop({ actor: actor("ogre", 40), options: options(50), recent: [message("damage", "wizard", ["ogre"]), message("damage", "rogue", ["goblin"])] }).source.tokenId, "wizard");
  assert.equal(drop({ actor: actor("ogre", 40), options: options(50), recent: [message("damage", "rogue", ["goblin"])] }).source, null, "nobody is blamed for someone else's hit");
  assert.equal(drop({ actor: actor("ogre", 40), options: options(50), recent: [message("damage", "wizard", ["ogre"], -500000)] }).source, null);
  assert.equal(drop({ actor: actor("fighter", 30), options: options(20), recent: [message("damage", "wizard", ["fighter"])] }), null, "hit points put back by hand are nobody's healing");

  // A linked character can be in two running encounters.
  const both = fightersHit([{ ...combat, id: "c0", started: false }, combat, { ...combat, id: "c2" }]);
  assert.deepEqual(both.map(([entry]) => entry.id), ["c1", "c2"], "each running encounter remembers it");

  // The client that applies it knows whose roll it was, and passes that along with the update.
  noteDamageSource(actor("ogre", 50), { originatingMessage: message("damage", "fighter") });
  const update = {};
  passDamageSource(actor("ogre", 50), { system: { attributes: { hp: { value: 40 } } } }, update);
  assert.equal(update["pf2e-combater"].damageSource.tokenId, "fighter");
  const next = {};
  passDamageSource(actor("ogre", 40), { system: { attributes: { hp: { value: 30 } } } }, next);
  assert.equal(next["pf2e-combater"], undefined, "used once");

  // --- Memory: control ----------------------------------------------------------------------------------
  const cast = (name, type = "spell") => ({ type: "usage", speaker: { token: "wizard", actor: "wizard" }, system: { item: { name, type }, targets: [] } });
  assert.equal(fightEventForMessage(cast("Hold Person"), combat, []).kind, "control");
  assert.equal(fightEventForMessage(cast("Fireball"), combat, []), null);

  // --- Read back from the encounter ----------------------------------------------------------------------
  const stored = { a: { ...event("damage", "fighter", "ogre", 5), at: 20 }, b: { ...event("damage", "wizard", "ogre", 5), at: 10 } };
  globalThis.game.combats = { contents: [{ id: "c1", flags: { "pf2e-combater": { fightEvents: stored } } }] };
  globalThis.game.messages = { contents: [{ timestamp: 15, flags: { "pf2e-combater": { fightEvent: event("control", "cleric", "ogre", 0) } } }] };
  invalidateFightMemory();
  assert.deepEqual(fightEvents("c1").map((entry) => entry.source.tokenId), ["wizard", "cleric", "fighter"], "in the order they happened");
} finally {
  globalThis.game = previousGame;
  invalidateFightMemory();
}

console.log("D&D 5e NPC targeting tests passed.");
