import assert from "node:assert/strict";
import { extraReactionAllows, extraReactionFor, extraReactionStatus, parseExtraReactions } from "../../state/extra-reactions.js";
import { canUseReaction, handleTurnControl, reactionCardSpend, reactionUsed } from "../../state/turn-controls.js";
import { matchReactions } from "../../reactions/matcher.js";
import { EVENT_KIND } from "../../reactions/events.js";
import { trackerReactionView } from "../../ui/panel/action-tracker.js";
import { cardHtml, liveRowState } from "../../reactions/card.js";

// Feats and monster abilities that give a second reaction (Quick Shield Block, Tactical Reflexes...):
// it is spent before the ordinary one, and once that one is gone it still answers what it is for.

const reaction = (name, traits = []) => ({ id: name, name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), traits });
const only = (text) => {
  const grants = parseExtraReactions(text);
  assert.equal(grants.length, 1, text);
  return grants[0];
};
const allows = (text, name, traits) => extraReactionAllows(only(text), reaction(name, traits));

// --- the rules text -------------------------------------------------------------------------------
{
  const quick = "<p>You can bring your shield into place with hardly a thought. At the start of each of your turns, you gain an additional reaction that you can use only to @UUID[Compendium.pf2e.feats-srd.Item.jM72TjJ965jocBV8]{Shield Block}.</p>";
  assert.equal(only(quick).count, 1);
  assert.equal(only(quick).each, "round");
  assert.equal(allows(quick, "Shield Block"), true);
  assert.equal(allows(quick, "Reactive Strike"), false);

  const tactical = "<p>At the start of each of your turns when you regain your actions, you gain an additional reaction that can be used only to make a @UUID[x]{Reactive Strike}.</p>";
  assert.equal(allows(tactical, "Reactive Strike"), true);
  assert.equal(allows(tactical, "Attack of Opportunity"), true, "the same reaction under its older name");
  assert.equal(allows(tactical, "Attack of Opportunity (Jaws Only)"), true);
  assert.equal(allows(tactical, "Shield Block"), false);

  assert.equal(allows("<p>At the start of each of your turns, you gain an additional reaction that can only be used to Absorb Magic.</p>", "Absorb Magic"), true);
  const champion = "<p>At the start of each of your turns, you gain an additional reaction that you can use only for your champion's reaction.</p>";
  assert.equal(allows(champion, "Retributive Strike", ["champion"]), true);
  assert.equal(allows(champion, "Shield of Reckoning", ["champion"]), true, "its Special entry says so");
  assert.equal(allows(champion, "Divine Wall", ["champion"]), false, "a champion feat is not the champion's reaction");
  const implement = "<p>At the start of your turn, you gain an additional reaction, which you can use for only reactions granted by your implements.</p>";
  assert.equal(allows(implement, "Implement's Interruption", ["thaumaturge"]), true);
  assert.equal(allows(implement, "Reactive Strike"), false);
  const retort = "<p>At the start of each of your turns, you gain an additional reaction that you can use only for @UUID[a]{Aldori Riposte}, @UUID[b]{Saving Slash}, or any dueling action.</p>";
  assert.equal(allows(retort, "Saving Slash"), true);
  assert.equal(allows(retort, "Dueling Riposte"), true);
  assert.equal(allows(retort, "Twin Riposte"), false);

  const slinger = "<p>At the start of each creature's turn, you gain an additional reaction you can use on only that turn to use a gunslinger reaction.</p>";
  assert.equal(only(slinger).each, "creature");
  assert.equal(allows(slinger, "Fake Out", ["gunslinger", "visual"]), true);
  assert.equal(allows(slinger, "Reactive Strike"), false);
  const counter = "<p>At the start of each enemy's turn, you gain an extra reaction you can use only during that turn to perform an @UUID[x]{Opportune Riposte}, or an @UUID[y]{Reactive Strike} if you have that reaction.</p>";
  assert.equal(only(counter).each, "enemy");
  assert.equal(allows(counter, "Opportune Riposte"), true);
  const boundless = "<p><strong>Fighter</strong> At the start of each enemy's turn, you gain a reaction you can use only during that turn for any reaction from a fighter feat or class feature.</p><p><strong>Guardian</strong> At the start of each enemy's turn, you gain a reaction you can use only during that turn for any reaction from a guardian feat or class feature.</p>";
  assert.deepEqual(parseExtraReactions(boundless).map((entry) => entry.each), ["enemy", "enemy"]);
  assert.equal(extraReactionAllows(parseExtraReactions(boundless)[0], reaction("Reactive Strike")), true, "a fighter's class feature");

  // Monsters.
  assert.equal(only("<p>The lusca gains 2 extra reactions at the start of each of its turns that it can use only to make an Attack of Opportunity with its jaws.</p>").count, 2);
  assert.equal(only("<p>At the start of each of Seldeg's turns, he gains two additional reactions he can use only to perform a Shield Block.</p>").count, 2);
  assert.equal(allows("<p>A shadow drake gains an additional reaction each round, but it can use this reaction only for Shadow Evade.</p>", "Shadow Evade"), true);
  assert.equal(allows("<p>Ghiasi gains an additional reaction each turn that she can only use to Slip.</p>", "Slip"), true);
  assert.equal(allows("<p>A thorn guardian gains an additional reaction each turn but can use this extra reaction only to Retaliate.</p>", "Retaliate"), true);
  const either = "<p>At the start of each of their turns, the deific champion gains an additional reaction they can only use to make a Reactive Strike or to Shield Block.</p>";
  assert.equal(allows(either, "Reactive Strike") && allows(either, "Shield Block"), true);
  const hydra = "<p>A hydra gains an extra reaction per round for each of its heads beyond the first, which it can use only to make Attacks of Opportunity.</p><p>Whenever one of the hydra's heads is severed, the hydra loses 1 of its extra reactions per round.</p>";
  assert.equal(only(hydra).count, Infinity, "only the table knows how many heads are left");
  assert.equal(allows(hydra, "Attack of Opportunity"), true);
  assert.equal(allows("<p>The Ashen Man's untethered relationship with time gives him an additional reaction each round, though he still can't use more than one reaction on the same triggering action.</p>", "Reactive Strike"), true, "any reaction");

  const tarrasque = only("<p>Tarrasque gains 3 reactions each round. It can still use only one reaction per trigger.</p>");
  assert.deepEqual([tarrasque.count, tarrasque.any], [2, true], "three in all: the ordinary one and two more");
  const inizra = only("<p>Inizra gains a reaction at the start of each enemy's turn that she can use only during that turn.</p>");
  assert.deepEqual([inizra.each, inizra.any], ["enemy", true], "any reaction, on that turn");
  assert.equal(only("<p>Tino gains a reaction at the start of each enemy's turn that he can use only during that enemy's turn.</p>").any, true);
  // Shield of Reckoning: "an additional reaction you can use to Shield Block or use your champion's reaction".
  assert.equal(allows(quick, "Shield of Reckoning"), true);

  // Not always there, or not theirs.
  for (const text of [
    "As critical success, but the creature wearing the polished armor doesn't gain an additional reaction at the start of each of their turns.",
    "Once per round when you use a tactic, you can grant one ally of your choice benefiting from that tactic an extra reaction.",
    "During his rage, Armag gains an additional reaction at the start of his turn, but he can only use this additional reaction for Reactive Strike.",
    "In addition, while in moon frenzy, at the start of his turn, Kundal gains an additional reaction that can be used only to make an Attack of Opportunity.",
    "The wolf gains an additional reaction each round they can use only for Run If You Can against their prey.",
    "Leiko gains a second reaction until the start of her next turn, though she still can't use more than one reaction on the same triggering action.",
    "You gain one additional reaction, which you can use before the beginning of your next turn for any rogue reaction.",
    "For the next minute, you gain an extra reaction at the start of each of your turns.",
    "The Lantern King gains an additional reaction at the start of his turn, but he can use this additional reaction only to take a reaction he hasn't already taken since the end of his previous turn.",
    "You do not gain a reaction when you regain actions at the start of your next turn.",
  ]) assert.deepEqual(parseExtraReactions(text).filter((grant) => extraReactionAllows(grant, reaction("Reactive Strike")) || grant.any), [], text);
}

// --- who has one now ------------------------------------------------------------------------------
const feat = (id, name, text, actionType = "passive") => ({ id, name, type: "feat", system: { actionType: { value: actionType }, traits: { value: [] }, description: { value: text } } });
const quickBlock = feat("qsb", "Quick Shield Block", "<p>At the start of each of your turns, you gain an additional reaction that you can use only to @UUID[x]{Shield Block}.</p>");
const slingers = feat("sr", "Slinger's Reflexes", "<p>At the start of each creature's turn, you gain an additional reaction you can use on only that turn to use a gunslinger reaction.</p>");
const reactionItem = (id, name, traits = []) => ({ id, name, type: "action", system: { actionType: { value: "reaction" }, traits: { value: traits }, description: { value: "" } } });
const shieldBlock = reactionItem("sb", "Shield Block");
const reactive = reactionItem("rs", "Reactive Strike");

const apply = (holder) => async (changes) => {
  for (const [key, value] of Object.entries(changes)) {
    const path = key.split(".");
    let at = holder;
    for (const part of path.slice(0, -1)) at = at[part] ??= {};
    if (path.at(-1).startsWith("-=")) delete at[path.at(-1).slice(2)];
    else at[path.at(-1)] = value;
  }
};
const scene = { grid: { size: 100, distance: 5 } };
const token = (id, x) => ({ id, x, y: 0, width: 1, height: 1, elevation: 0, parent: scene });
const creature = (id, alliance, items, x) => {
  const list = Object.assign([...items], { get: (itemId) => items.find((item) => item.id === itemId) ?? null });
  const actor = { id, uuid: `Actor.${id}`, alliance, items: list, itemTypes: { effect: [], condition: [] }, getReach: () => 5,
    attributes: { shield: { raised: true, itemId: "sh", hardness: 5 } }, system: { attributes: { hp: { value: 20 } } }, testUserPermission: () => true };
  const entry = { id, tokenId: `t-${id}`, actorId: id, flags: {}, actor, token: token(`t-${id}`, x) };
  entry.update = apply(entry);
  return entry;
};

const saved = { game: globalThis.game, Hooks: globalThis.Hooks };
try {
  const fighter = creature("fighter", "party", [quickBlock, slingers, shieldBlock, reactive, reactionItem("fo", "Fake Out", ["gunslinger"])], 0);
  const ogre = creature("ogre", "opposition", [], 100);
  const combatants = Object.assign([fighter, ogre], { get: (id) => [fighter, ogre].find((entry) => entry.id === id) ?? null });
  const combat = { id: "k", started: true, round: 2, turn: 1, turns: [fighter, ogre], combatants, combatant: ogre, flags: {} };
  const gm = { id: "gm", isGM: true, active: true };
  let modules = new Map();
  globalThis.game = {
    user: gm, users: { activeGM: gm, get: () => gm }, system: { id: "pf2e" }, combat,
    combats: { get: (id) => (id === "k" ? combat : null) }, modules: { get: (id) => modules.get(id) },
    settings: { get: () => undefined }, i18n: { localize: (key) => key },
  };
  const spend = (extra = {}) => handleTurnControl.call({ socketdata: { userId: "gm" } }, { combatId: "k", action: "reaction", reactionId: "fighter", used: true, ...extra });

  assert.deepEqual(extraReactionStatus(fighter, combat).map((entry) => [entry.name, entry.left]), [["Quick Shield Block", 1], ["Slinger's Reflexes", 1]]);
  assert.equal(extraReactionFor(fighter, reaction("Shield Block"), combat)?.name, "Quick Shield Block");
  assert.equal(extraReactionFor(fighter, reaction("Reactive Strike"), combat), null);

  // The tracker names each one beside the ordinary reaction.
  const shown = () => trackerReactionView({ combatant: fighter, actor: { document: fighter.actor } });
  assert.deepEqual(shown().extras.map((entry) => [entry.id, entry.used, entry.spent]), [["qsb", false, 0], ["sr", false, 0]]);
  assert.match(shown().extras[0].label, /Quick Shield Block/);

  // The extra goes first; the ordinary reaction stays for something else.
  await spend({ reactionItemId: "sb" });
  assert.equal(reactionUsed(fighter), false, "Quick Shield Block paid for the Shield Block");
  assert.equal(extraReactionStatus(fighter, combat)[0].left, 0);
  assert.equal(shown().used, false);
  assert.deepEqual([shown().extras[0].used, shown().extras[0].spent], [true, 1]);
  await spend({ reactionItemId: "rs" });
  assert.equal(reactionUsed(fighter), true, "the Reactive Strike took the ordinary one");
  assert.equal(canUseReaction(fighter, reaction("Shield Block"), combat), false, "both are gone");
  // Given back one by one from the tracker's glyphs.
  await spend({ extraId: extraReactionStatus(fighter, combat)[0].id, used: false });
  assert.equal(extraReactionStatus(fighter, combat)[0].left, 1);
  assert.equal(reactionUsed(fighter), true, "the ordinary one stays spent");
  assert.equal(canUseReaction(fighter, reaction("Shield Block"), combat), true);
  assert.equal(canUseReaction(fighter, reaction("Reactive Strike"), combat), false);

  // Still prompted for what the extra pays for, and for nothing else.
  const damage = { id: "e", kind: EVENT_KIND.DAMAGE_ROLL, combatId: "k", stamp: "k:2:1", source: { tokenId: "t-ogre" }, targets: [{ tokenId: "t-fighter" }],
    outcome: null, traits: [], options: [], amount: 9, damageTypes: ["slashing"], path: [] };
  const provoke = { ...damage, kind: EVENT_KIND.ACTION_USED, targets: [], traits: ["manipulate"], amount: null, damageTypes: [] };
  const list = [{ ...reaction("Shield Block"), id: "sb", trigger: "" }, { ...reaction("Reactive Strike"), id: "rs", trigger: "" }];
  const deps = { reactionBlock: () => null, awaitingFirstTurn: () => false, reactionsBeforeFirstTurn: true, actorReactions: (who) => (who.id === "fighter" ? list : []), strikesFor: () => [{ id: "s", label: "Sword" }] };
  assert.deepEqual(matchReactions(damage, combat, deps).map((match) => match.slug), ["shield-block"], "a second Shield Block is still offered");
  assert.deepEqual(matchReactions(provoke, combat, deps), [], "a second Reactive Strike is not");

  // The card: a row lives while one of its reactions can be paid for, and shows only those.
  const row = { combatantId: "fighter", state: "pending", name: "Fighter", options: [{ reactionId: "sb", slug: "shield-block", name: "Shield Block", confidence: "certain" }, { reactionId: "rs", slug: "reactive-strike", name: "Reactive Strike", confidence: "certain" }] };
  const flag = { combatId: "k", stamp: "k:2:1", rows: [row] };
  assert.equal(liveRowState(flag, row), "pending");
  assert.equal(liveRowState(flag, { ...row, options: [row.options[1]] }), "expired");
  const html = cardHtml(flag, { unpaid: { fighter: new Set(["rs"]) } });
  assert.match(html, /Shield Block/);
  assert.doesNotMatch(html, /Reactive Strike/);

  // From the sheet: the card says which reaction it was.
  const card = (item) => ({ speaker: { token: "t-fighter" }, item: { id: item.id, name: item.name, actionCost: { type: "reaction" } } });
  assert.equal(reactionCardSpend(card(shieldBlock), combat)?.reactionItemId, "sb");
  assert.equal(reactionCardSpend(card(reactive), combat), null, "nothing left to spend on it");
  // PF2e Reaction Checker counts the ordinary reaction from item cards itself; Combater only adds the second.
  modules = new Map([["pf2e-reaction", { active: true }]]);
  assert.equal(reactionCardSpend(card(shieldBlock), combat)?.reactionItemId, "sb", "their one is spent: this is the extra");
  delete fighter.flags["pf2e-combater"].reactionUsed;
  assert.equal(reactionCardSpend(card(shieldBlock), combat), null, "theirs to count");
  modules = new Map();

  // Slinger's Reflexes comes back every turn; Quick Shield Block only when the fighter's turn starts.
  await spend({ reactionItemId: "sb" });
  await spend({ reactionItemId: "fo" });
  assert.deepEqual(extraReactionStatus(fighter, combat).map((entry) => entry.left), [0, 0]);
  combat.round = 3;
  assert.deepEqual(extraReactionStatus(fighter, combat).map((entry) => entry.left), [0, 1], "a new turn");

  // "At the start of each of your turns": there is none before the first.
  const early = { ...combat, round: 1, turn: 0, turns: [ogre, fighter], combatant: ogre };
  fighter.flags = {};
  assert.deepEqual(extraReactionStatus(fighter, early).map((entry) => [entry.name, entry.left]), [["Slinger's Reflexes", 1]]);

  // A guardian's extra reactions are PF2e Guarder's to count.
  modules = new Map([["pf2e-guarder", { active: true, api: { isGuardian: () => true, reactions: () => ({ general: 1, guardian: 1 }) } }]]);
  assert.deepEqual(extraReactionStatus(fighter, combat), []);
  modules = new Map();

  // A stance's extra reaction, only in the stance.
  const stance = { ...feat("cs", "Cenotaph Stance", "<p>Finally, you gain an additional reaction at the start of each of your turns that can be used only for Shield Block.</p>", "action"), system: { actionType: { value: "action" }, traits: { value: ["stance"] }, description: { value: "<p>Finally, you gain an additional reaction at the start of each of your turns that can be used only for Shield Block.</p>" } } };
  const monk = creature("monk", "party", [stance, shieldBlock], 0);
  assert.deepEqual(extraReactionStatus(monk, combat), []);
  monk.actor.itemTypes.effect = [{ name: "Stance: Cenotaph Stance", system: {} }];
  assert.equal(extraReactionStatus(monk, combat).length, 1);
} finally {
  globalThis.game = saved.game;
  globalThis.Hooks = saved.Hooks;
}

console.log("Extra reaction tests passed.");
