import assert from "node:assert/strict";
import { reactiveStrikeKnown } from "../scoring/rk-warnings.js";

// An NPC's Stride should steer around every player reaction that Strikes a creature moving in reach,
// not only Reactive Strike: a Monk's Stand Still punishes any move action in reach (live report). Stand
// Still doesn't answer a manipulate action, Reactive Strike does. A Step provokes neither (PF2e Step).
const gm = { isGM: true };
const reaction = (name, slug, extra = {}) => ({ name, slug, type: "action", system: { slug, actionType: { value: "reaction" }, ...extra } });
const pc = (...items) => ({ name: "Monk", distance: 5, hpPercent: 1, actor: { items } });

const standStill = pc(reaction("Stand Still", "stand-still", {
  trigger: { value: "A creature within your reach uses a move action or leaves a square during a move action it's using." },
  description: { value: "<p>You strike out when your foe tries to flee. Make a melee Strike against the triggering creature.</p>" },
}));
assert.equal(reactiveStrikeKnown(gm, standStill, "move"), true, "Stand Still punishes a Stride in reach");
assert.equal(reactiveStrikeKnown(gm, standStill, "manipulate"), false, "Stand Still ignores a manipulate action");

const reactive = pc(reaction("Reactive Strike", "reactive-strike"));
assert.equal(reactiveStrikeKnown(gm, reactive, "move"), true);
assert.equal(reactiveStrikeKnown(gm, reactive, "manipulate"), true, "Reactive Strike answers a manipulate action too");

// Any other reaction read from its trigger: Strikes a creature leaving a square in reach.
const swipe = pc(reaction("Tail Lash", "tail-lash", {
  trigger: { value: "A creature within your reach leaves a square during a move action it's using." },
  description: { value: "<p>Make a tail Strike against the triggering creature.</p>" },
}));
assert.equal(reactiveStrikeKnown(gm, swipe, "move"), true, "a parsed move trigger with a Strike counts");

// A move trigger that doesn't Strike (a defensive reaction) doesn't make moving dangerous.
const nimble = pc(reaction("Nimble Dodge", "nimble-dodge", {
  trigger: { value: "A creature within your reach uses a move action." },
  description: { value: "<p>You gain a +2 circumstance bonus to AC.</p>" },
}));
assert.equal(reactiveStrikeKnown(gm, nimble, "move"), false, "no Strike, no danger");

// In Foundry an actor's items are a Collection (contents), and Stand Still is a feat there.
const collected = { ...standStill, actor: { items: { contents: standStill.actor.items } } };
assert.equal(reactiveStrikeKnown(gm, collected, "move"), true, "reaction feats are read from the items Collection");

// Player plans keep using only what the party learned.
assert.equal(reactiveStrikeKnown({ isGM: false }, standStill, "move"), false, "a player's plan doesn't see an unlearned reaction");
assert.equal(reactiveStrikeKnown(gm, { ...standStill, reactionBlocked: true }, "move"), false, "a creature that can't react provokes nothing");

console.log("Movement reaction tests passed.");
