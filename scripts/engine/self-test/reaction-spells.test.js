import assert from "node:assert/strict";
import { actorReactions, castableReactions, clearReactionCache } from "../../reactions/catalog.js";
import { reactionSpellCast } from "../../readers/spell-reader.js";
import { matchReactions } from "../../reactions/matcher.js";
import { reactionListFlag } from "../../reactions/manual.js";
import { EVENT_KIND, moveTriggerEvent } from "../../reactions/events.js";
import { reactionCardSpend } from "../../state/turn-controls.js";

// Spells cast as a reaction (Blood Vendetta, Hidebound...) are prompted like any other reaction, while
// the creature can still cast them.

const spell = (id, name, { trigger, range = "", target = "", rank = 1, location = "slots", time = "reaction", traits = [] }) => ({
  id, name, type: "spell",
  system: {
    time: { value: time }, level: { value: rank }, range: { value: range }, target: { value: target }, traits: { value: traits },
    location: { value: location }, description: { value: trigger ? `<p><strong>Trigger</strong> ${trigger}</p><hr /><p>Something.</p>` : "" },
  },
});
const vendetta = spell("bv", "Blood Vendetta", { rank: 2, range: "30 feet", target: "The triggering creature", trigger: "A creature deals piercing, slashing, or persistent bleed damage to you." });
const hidebound = spell("hb", "Hidebound", { rank: 2, location: "prep", range: "60 feet", target: "1 creature", trigger: "A creature within range is hit with a Strike that deals physical damage." });
const retort = spell("fs", "Retributive Pain", { rank: 1, location: "focus", range: "30 feet", target: "the triggering creature", trigger: "A creature in range damages you.", traits: ["focus"] });
const fireball = spell("fb", "Fireball", { rank: 3, time: "2", range: "500 feet" });

const scene = { grid: { size: 100, distance: 5 } };
const token = (id, x) => ({ id, x, y: 0, width: 1, height: 1, elevation: 0, parent: scene });
const slots = { id: "slots", system: { prepared: { value: "spontaneous" }, slots: { slot2: { value: 1, max: 3 }, slot3: { value: 2, max: 2 } } } };
const prep = { id: "prep", system: { prepared: { value: "prepared" }, slots: { slot3: { max: 1, prepared: [{ id: "hb", expended: false }] } } } };
const focus = { id: "focus", system: { prepared: { value: "focus" }, slots: {} } };
const spells = [vendetta, hidebound, retort, fireball];
const caster = {
  id: "caster", uuid: "Actor.caster", alliance: "party", getReach: () => 5,
  items: Object.assign([...spells], { get: (id) => spells.find((item) => item.id === id) ?? null }),
  itemTypes: { spell: spells, spellcastingEntry: [slots, prep, focus], effect: [], condition: [] },
  system: { attributes: { hp: { value: 20 } }, resources: { focus: { value: 1, max: 1 } } },
};
const plain = (id, alliance) => ({ id, uuid: `Actor.${id}`, alliance, items: [], itemTypes: {}, getReach: () => 5, system: { attributes: { hp: { value: 20 } } } });
const entry = (actor, x) => ({ id: actor.id, actorId: actor.id, tokenId: `t-${actor.id}`, actor, token: token(`t-${actor.id}`, x), flags: {} });

clearReactionCache();
{
  const listed = actorReactions(caster);
  assert.deepEqual(listed.map((item) => item.name), ["Blood Vendetta", "Hidebound", "Retributive Pain"], "every spell with a reaction casting time, and no other");
  assert.match(listed[1].trigger, /within range/, "the card shows the spell's own words");
}

{
  assert.equal(reactionSpellCast(caster, vendetta).castRank, 2, "the lowest slot that can cast it");
  assert.equal(reactionSpellCast(caster, hidebound).castRank, 3, "prepared higher than its own rank");
  assert.ok(reactionSpellCast(caster, retort), "a Focus Point is left");
}

const saved = globalThis.game;
try {
  globalThis.game = { system: { id: "pf2e" }, modules: { get: () => null }, i18n: { localize: (key) => key } };
  const fight = (foeX = 100, allyX = 200) => {
    const combatants = [entry(caster, 0), entry(plain("ally", "party"), allyX), entry(plain("foe", "opposition"), foeX)];
    return { id: "k", round: 2, turn: 2, started: true, combatants, combatant: combatants[2] };
  };
  const deps = { reactionUsed: () => false, reactionBlock: () => null, awaitingFirstTurn: () => false, reactionsBeforeFirstTurn: true, strikesFor: () => [] };
  const event = (kind, target, extra = {}) => ({ id: "e", kind, combatId: "k", stamp: "k:2:2", source: { tokenId: "t-foe" }, targets: [{ tokenId: `t-${target}` }],
    outcome: null, traits: [], options: [], amount: null, damageTypes: [], path: [], ...extra });
  const slash = event(EVENT_KIND.DAMAGE_ROLL, "caster", { amount: 9, damageTypes: ["slashing"] });
  const names = (happening, board = fight()) => matchReactions(happening, board, deps).map((match) => match.name);

  const matches = matchReactions(slash, fight(), deps);
  assert.deepEqual(matches.map((match) => match.name), ["Blood Vendetta", "Hidebound", "Retributive Pain"], "the caster is a creature within range too");
  assert.equal(matches[0].castTargetTokenId, "t-foe", "aimed at whoever triggered it");
  assert.match(matches[0].note, /2/, "says the rank it is cast at");
  assert.deepEqual(names({ ...slash, damageTypes: ["fire"] }), ["Retributive Pain"], "not piercing or slashing");
  assert.deepEqual(names(slash, fight(1000)), ["Hidebound"], "the foe is 50 feet away: out of range of the two aimed at it, not of the one on the caster");

  // "Within range" is the spell's range.
  const onAlly = event(EVENT_KIND.STRIKE, "ally", { outcome: "success" });
  const ward = matchReactions(onAlly, fight(), deps);
  assert.deepEqual(ward.map((match) => match.name), ["Hidebound"]);
  assert.equal(ward[0].castTargetTokenId, "t-ally", "aimed at the creature that was hit");
  assert.deepEqual(names(onAlly, fight(100, 2000)), [], "the ally is 100 feet away");

  // "Strides" on its own: seen as the end of that move, within the spell's range.
  const lost = spell("lp", "Lose the Path", { rank: 1, location: "focus", range: "60 feet", target: "1 creature", trigger: "A creature in range Strides." });
  spells.push(lost);
  clearReactionCache();
  const strides = (index, from, to) => {
    const board = fight(to);
    return matchReactions(moveTriggerEvent({ token: board.combatants[index].token, path: [{ x: from, y: 0 }, { x: to, y: 0 }], combat: board }), board, deps).map((match) => match.name);
  };
  assert.deepEqual(strides(2, 800, 500), ["Lose the Path"]);
  assert.deepEqual(strides(2, 500, 2500), [], "it ended out of range");
  spells.pop();
  clearReactionCache();

  // Nothing left to cast it with.
  prep.system.slots.slot3.prepared[0].expended = true;
  assert.deepEqual(names(onAlly), []);
  slots.system.slots.slot2.value = 0;
  caster.system.resources.focus.value = 0;
  assert.equal(reactionSpellCast(caster, retort), null);
  assert.deepEqual(names(slash), [], "no slot and no Focus Point");

  // The reactions list leaves out what can't be cast, too.
  const board = fight();
  slots.system.slots.slot2.value = 1;
  const offered = castableReactions(caster, actorReactions(caster));
  assert.deepEqual(offered.map((item) => item.name), ["Blood Vendetta"]);
  assert.equal(reactionListFlag({ combat: board, combatant: board.combatants[0], reactions: offered }).rows[0].options.length, 1);

  // Cast from the sheet, it spends the reaction; the spell's card shown without casting it does not.
  const card = { speaker: { token: "t-caster" }, item: vendetta, flags: { pf2e: { casting: { id: "slots" } } } };
  assert.equal(reactionCardSpend(card, board)?.reactionItemId, "bv");
  assert.equal(reactionCardSpend({ ...card, flags: { pf2e: {} } }, board), null);
  assert.equal(reactionCardSpend({ ...card, item: fireball }, board), null, "an ordinary spell");
  slots.system.slots.slot2.value = 0;
} finally {
  globalThis.game = saved;
}

{
  assert.equal(reactionSpellCast(caster, vendetta), null, "its only rank has no slot left");
  vendetta.system.location.signature = true;
  assert.equal(reactionSpellCast(caster, vendetta).castRank, 3, "a signature spell goes up a rank");
  delete vendetta.system.location.signature;
}

console.log("Reaction spell tests passed.");
