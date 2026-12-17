import assert from "node:assert/strict";
import { lastingBuffValue } from "../scoring/role-tactics.js";

// Sure Strike lasts "until the end of your turn": one attack this turn, not a buff for the whole
// fight. Mage for Hire and Omen Dragons cast it every turn as if it were Heroism.
const pc = { id: "pc", name: "Fighter", type: "enemy", distance: 30, hpPercent: 1, level: 9 };
const profile = { actorType: "npc", level: 9, hpPercent: 1, conditions: { slugs: [], values: {} } };
const context = { profile, actor: { profile }, combat: { round: 1 }, battlefield: { targets: [pc], enemies: [pc], allies: [] } };
const buff = (name, duration) => ({
  id: name, name, slug: name.toLowerCase().replace(/ /g, "-"), role: "buff", actionCost: 1,
  activityProfile: { attackBuff: true }, item: { system: { duration: { value: duration, sustained: false } } },
});
const recipient = { type: "self", entity: null, value: 40 };
assert.ok(lastingBuffValue(context, buff("Heroism", "10 minutes"), recipient) > 0, "a 10-minute buff lasts the fight");
assert.equal(lastingBuffValue(context, buff("Sure Strike", "until the end of your turn"), recipient), 0,
  "a buff gone at the end of this turn does not last the fight");

console.log("One-turn buff tests passed.");
