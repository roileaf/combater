// Monster Hunter (ranger 1): Recall Knowledge about the prey as part of Hunt Prey, and the +1
// circumstance bonus on a critical success (a success too with Master Monster Hunter), once per
// day per creature.
import assert from "node:assert/strict";
import {
  hasMonsterHunter,
  monsterHunterBonus,
  nextMonsterHunterBonuses,
} from "../../rules/monster-hunter.js";

const feat = (slug) => ({ slug, type: "feat" });
const ranger = { items: [feat("hunt-prey"), feat("monster-hunter")] };
const master = { items: [feat("hunt-prey"), feat("monster-hunter"), feat("master-monster-hunter")] };
const plain = { items: [feat("hunt-prey")] };

assert.equal(hasMonsterHunter(ranger), true);
assert.equal(hasMonsterHunter(plain), false);

const goblinBase = { uuid: "Actor.goblin" };
const goblinToken = (id) => ({ uuid: `Scene.s1.Token.${id}.Actor.goblin`, isToken: true, token: { baseActor: goblinBase } });
const goblinA = goblinToken("gobA");
const goblinB = goblinToken("gobB");

// Only Monster Hunter's own prey, only a good enough result.
assert.equal(monsterHunterBonus({ actor: ranger, target: goblinA, outcome: "criticalsuccess", prey: true, now: 0 }).grant, true);
assert.equal(monsterHunterBonus({ actor: ranger, target: goblinA, outcome: "success", prey: true, now: 0 }).grant, false, "a plain success needs Master Monster Hunter");
assert.equal(monsterHunterBonus({ actor: master, target: goblinA, outcome: "success", prey: true, now: 0 }).grant, true, "Master Monster Hunter: a success is enough");
assert.equal(monsterHunterBonus({ actor: ranger, target: goblinA, outcome: "criticalsuccess", prey: false, now: 0 }).grant, false, "not the hunted prey");
assert.equal(monsterHunterBonus({ actor: plain, target: goblinA, outcome: "criticalsuccess", prey: true, now: 0 }).grant, false, "no Monster Hunter feat");
assert.equal(monsterHunterBonus({ actor: ranger, target: goblinA, outcome: "failure", prey: true, now: 0 }).grant, false);

// Once per day against a creature: every token of that creature counts, and a day later it's back.
const used = nextMonsterHunterBonuses({}, goblinA, 1000);
const usedRanger = { ...ranger, getFlag: () => used };
assert.equal(monsterHunterBonus({ actor: usedRanger, target: goblinB, outcome: "criticalsuccess", prey: true, now: 2000 }).grant, false, "already given against this creature today");
assert.equal(monsterHunterBonus({ actor: usedRanger, target: goblinB, outcome: "criticalsuccess", prey: true, now: 2000 }).reason, "used-today");
assert.equal(monsterHunterBonus({ actor: usedRanger, target: goblinB, outcome: "criticalsuccess", prey: true, now: 1000 + 86400 }).grant, true, "a day later");
assert.equal(monsterHunterBonus({ actor: usedRanger, target: { uuid: "Actor.orc" }, outcome: "criticalsuccess", prey: true, now: 2000 }).grant, true, "another creature");
