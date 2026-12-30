import assert from "node:assert/strict";
import { fallenSteps } from "../../api/fallen-step.js";

const hp = (value, more = {}) => ({ actor: { type: "npc", system: { attributes: { hp: { value } } }, ...more } });
const tokens = { goblin: hp(0, { isDead: true }), crocodile: hp(30, { isDead: false }), scout: hp(0), valeros: hp(0, { type: "character", isDead: false }), hero: hp(0, { type: "character" }) };
const tokenById = (id) => tokens[id] ?? null;
const step = (instanceId, target, { groupId, status = "pending" } = {}) => ({ instanceId, groupId, targetTokenIds: target ? [target, `Scene.s.Token.${target}.Actor.a`] : [], execution: { status } });
const fallen = (steps, open = []) => fallenSteps(steps, (id) => !open.includes(id), tokenById);

const slice = { groupId: "double-slice" };
const reversal = { groupId: "quick-reversal" };
assert.deepEqual(fallen([step("a", "goblin", { ...slice, status: "done" }), step("b", "goblin", slice)]), ["b"], "Double Slice under way: only its other Strike");
assert.deepEqual(fallen([step("a", "goblin", reversal), step("b", "crocodile", reversal)]), ["a", "b"], "an activity not begun goes as a whole");
assert.deepEqual(fallen([step("a", "goblin", { ...slice, status: "done" }), step("b", "goblin", slice), step("c", "goblin", reversal), step("d", "goblin", reversal)]), ["b", "c", "d"], "all of them at once");
assert.deepEqual(fallen([step("s", "goblin")]), ["s"], "a Strike of its own");
assert.deepEqual(fallen([step("s", "goblin")], ["s"]), [], "another foe is in reach: it can still be made");
assert.deepEqual(fallen([step("s", "crocodile")]), [], "the target still stands");
assert.deepEqual(fallen([step("s", null), step("t", "gone")]), [], "no target, or a token that isn't there, says nothing");
assert.deepEqual(fallen([step("s", "scout")]), ["s"], "a system without isDead: no hit points left");
assert.deepEqual(fallen([step("s", "valeros"), step("t", "hero")]), [], "a dying hero is still there");
