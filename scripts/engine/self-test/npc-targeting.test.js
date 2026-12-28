import assert from "node:assert/strict";
import { aggroProfile } from "../../rules/aggro.js";
import { foeDanger } from "../../rules/npc-targeting.js";
import { bestTargetForAction, targetChoiceGap, targetRankingReasons } from "../scoring/targets.js";

// An NPC picks whoever it helps most to attack, judged by the fight rather than by sheets.
const item = (type, name, system = {}) => ({ type, name, slug: name.toLowerCase().replace(/[^a-z]+/g, "-"), system: { traits: { value: [] }, ...system } });
const held = (name) => item("weapon", name, { equipped: { handsHeld: 1 } });
const slots = item("spellcastingEntry", "Arcane Spells", { prepared: { value: "prepared" } });
const focus = item("spellcastingEntry", "Devotion Spells", { prepared: { value: "focus" } });
const pc = (id, items, { ac = 21, ...extra } = {}) => ({
  id, name: id, type: "enemy", distance: 20, hpPercent: 1, ac, conditions: { slugs: [] },
  actor: { document: { id, uuid: `Actor.${id}`, type: "character", level: 5, items, system: { attributes: { ac: { value: ac } } } } },
  ...extra,
});
const wizard = (extra) => pc("wizard", [slots, item("spell", "Fireball"), held("Staff")], extra);
const cleric = (extra) => pc("cleric", [slots, item("spell", "Heal"), held("Mace")], extra);
const fighter = (extra) => pc("fighter", [held("Greatsword"), item("feat", "Vicious Swing")], extra);
const champion = (extra) => pc("champion", [focus, item("spell", "Lay on Hands"), held("Longsword"), item("feat", "Shield Block")], extra);

const event = (kind, source, target, amount, round = 1) => ({
  combatId: "c1", round, kind, amount,
  source: { actorUuid: `Actor.${source}`, tokenId: source }, target: { actorUuid: `Actor.${target}`, tokenId: target },
});
const npc = (enemies, { int = 0, traits = [], round = 2, fight = [], actor = {} } = {}) => ({
  isGM: true,
  combat: { id: "c1", round, turn: 0, started: true },
  fightEvents: fight,
  token: { id: "ogre" },
  actor: { document: { uuid: "Actor.ogre", type: "npc", items: [], system: { abilities: { int: { mod: int } }, traits: { value: traits } }, ...actor } },
  profile: { actorType: "npc", level: 5, hpPercent: 1, traits },
  battlefield: { enemies, targets: enemies.slice(0, 1), allies: [] },
});
const bow = { id: "bow", slug: "longbow", name: "Longbow", source: "strike", role: "damage", range: { max: 100 }, traits: ["attack"], attackTrait: true, attackModifier: 13, damageProfile: { average: 12, types: ["piercing"] } };
const curse = { id: "curse", slug: "curse", name: "Curse", source: "spell-inferred", role: "debuff", targetingProfile: { enemy: true, maxRange: 60 } };
const pick = (context, action = bow, role = "damage") => bestTargetForAction(context, action, role)?.id;

// A cleric who never heals and a champion with an unused Lay on Hands are no healers.
const quiet = npc([cleric(), champion(), wizard(), fighter()]);
for (const enemy of quiet.battlefield.enemies) assert.ok(!aggroProfile(quiet, enemy).roles.includes("healer"), `${enemy.id} hasn't healed anyone`);
assert.ok(!aggroProfile(quiet, champion()).roles.includes("caster"), "focus spells don't make a champion a caster");
assert.ok(aggroProfile(quiet, wizard()).roles.includes("caster"));

// Whoever swings the fight is the target: by damage, or by healing.
assert.equal(pick(npc([champion(), cleric(), wizard(), fighter()], { fight: [event("damage", "fighter", "goblin", 47), event("damage", "wizard", "goblin", 9)] })), "fighter");
const healed = npc([champion(), cleric(), wizard(), fighter()], { fight: [event("healing", "cleric", "fighter", 60), event("damage", "fighter", "goblin", 20)] });
assert.equal(pick(healed), "cleric");
assert.ok(aggroProfile(healed, healed.battlefield.enemies[1]).roles.includes("healer"));
assert.equal(pick(healed, curse, "debuff"), "cleric", "debuffs go to the biggest danger too");

// Before anyone has done anything, all look alike, whatever the round or the turn order.
for (const round of [1, 4]) {
  const early = npc([wizard(), fighter()], { round });
  assert.equal(targetChoiceGap(early, curse, "debuff", early.battlefield.enemies[0]), 0);
  assert.equal(targetChoiceGap(early, curse, "debuff", early.battlefield.enemies[1]), 0);
}
// One good hit fades when nothing follows it.
const share = (round) => foeDanger(npc([wizard(), fighter()], { round, fight: [event("damage", "wizard", "goblin", 40)] }), wizard());
assert.ok(share(1) > share(2) && share(2) > share(4));

// Recent rounds count more than the first one.
assert.equal(pick(npc([fighter(), wizard()], { round: 5, fight: [event("damage", "wizard", "goblin", 40, 1), event("damage", "fighter", "goblin", 40, 4)] })), "fighter");

// Equal danger: the easier one to drop.
assert.equal(pick(npc([fighter({ ac: 24 }), fighter({ id: "duelist", name: "duelist", ac: 18 })])), "duelist");
assert.equal(pick(npc([fighter(), fighter({ id: "hurt", name: "hurt", hpPercent: 0.3 })])), "hurt");
// A dying creature is hardly a danger.
assert.equal(pick(npc([fighter({ hpPercent: 0.1, conditions: { slugs: ["dying"] } }), wizard()])), "wizard");

// Equal danger: a grudge settles it.
const grudge = [event("damage", "wizard", "goblin", 20), event("damage", "fighter", "ogre", 20)];
assert.equal(pick(npc([wizard(), fighter()], { fight: grudge })), "fighter");

// Mindless: the nearest, or whoever hurt it last. No thought for the fight.
const undead = { traits: ["mindless", "undead"], int: -5 };
const spread = () => [wizard({ distance: 40 }), fighter({ distance: 10 })];
assert.equal(pick(npc(spread(), { ...undead, fight: [event("damage", "wizard", "goblin", 90)] })), "fighter");
assert.equal(pick(npc([wizard({ distance: 20 }), fighter({ distance: 10 })], { ...undead, fight: [event("damage", "wizard", "ogre", 5)] })), "wizard");
// An animal bites back, whatever its foes did to others.
const beast = { traits: ["animal"], int: -4 };
assert.equal(pick(npc([wizard(), fighter()], { ...beast, fight: [event("damage", "wizard", "goblin", 90), event("damage", "fighter", "ogre", 5)] })), "fighter");
// Clever: with nothing seen yet it goes for the caster; an average one has no such preference.
const danger = (context, id) => targetChoiceGap(context, bow, "damage", context.battlefield.enemies.find((enemy) => enemy.id === id));
assert.equal(pick(npc([fighter(), wizard()], { int: 3 })), "wizard");
assert.ok(danger(npc([fighter(), wizard()], { int: 3 }), "fighter") < danger(npc([fighter(), wizard()]), "fighter"));

// Walking to a target is weighed by danger as well: this used to leave it out.
const walk = npc([fighter({ distance: 30 }), wizard({ distance: 30 })], { fight: [event("damage", "wizard", "goblin", 60)] });
assert.ok(danger(walk, "fighter") < -15, "the fighter clearly trails the wizard");
assert.equal(danger(walk, "wizard"), 0);

// Out of reach this turn, a juicier foe is no reason to spare the one at hand.
const far = [event("damage", "wizard", "goblin", 60)];
const claw = { id: "claw", slug: "claw", name: "Claw", source: "strike", role: "damage", range: { max: 5 }, traits: ["attack"], attackTrait: true, attackModifier: 13, damageProfile: { average: 12, types: ["slashing"] } };
const gapFor = (distance, spent) => {
  const context = { ...npc([fighter({ distance: 5 }), wizard({ distance })], { fight: far }), actionsSpent: { total: spent } };
  return targetChoiceGap(context, claw, "damage", context.battlefield.enemies[0]);
};
assert.equal(gapFor(80, 0), 0, "too far to walk to");
assert.equal(gapFor(25, 2), 0, "one action left: no time to walk");
assert.equal(gapFor(25, 0), -30, "in walking distance it counts, up to a limit");

// The reason is what happened.
const reasons = targetRankingReasons(healed, bow, "damage", healed.battlefield.enemies[1]);
assert.ok(reasons.includes("Healed 60 HP this fight."), reasons.join(" | "));
const hurt = npc([wizard(), fighter()], { fight: grudge });
const why = targetRankingReasons(hurt, bow, "damage", hurt.battlefield.enemies[1]);
assert.ok(why.includes("Dealt 20 damage this fight.") && why.includes("Hurt this creature."), why.join(" | "));

// Nobody else changes: players' plans never see the memory.
const player = { ...npc([wizard(), fighter()], { fight: grudge }), isGM: false, profile: { actorType: "character" } };
assert.ok(!targetRankingReasons(player, bow, "damage", player.battlefield.enemies[1]).some((reason) => /this fight|this creature/.test(reason)));

console.log("NPC targeting tests passed.");
