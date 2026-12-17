import assert from "node:assert/strict";
import { readStrideStrikeActivities } from "../../readers/positional/stride-reader.js";

// Stride -> Strike composites were built for the three cheapest approaches only, so a foe at 7% HP one
// Stride away never got one while three healthy foes a Step away did (run7 L17-horde Exemplar_17-r2/r3).
const context = {
  actor: { profile: { speed: 30, reach: 5 } },
  profile: { speed: 30, reach: 5 },
  token: {},
  targets: [],
  enemies: [
    { id: "a", name: "A", distance: 10, disposition: -1, hpValue: 132 },
    { id: "b", name: "B", distance: 10, disposition: -1, hpValue: 150 },
    { id: "c", name: "C", distance: 10, disposition: -1, hpValue: 240 },
    { id: "low", name: "Low", distance: 25, disposition: -1, hpValue: 16 },
  ],
};
const sword = { id: "sword", name: "Longsword", actionCost: 1, range: { max: 5 }, averageDamage: 20 };
const approaches = readStrideStrikeActivities(context, [sword]);
assert.ok(approaches.some((action) => action.preferredTarget?.id === "low"), "the foe this turn's Strikes drop gets an approach");
assert.equal(approaches.filter((action) => action.preferredTarget?.id !== "low").length, 3, "the three cheapest approaches stay");

const healthy = readStrideStrikeActivities({ ...context, enemies: context.enemies.map((enemy) => enemy.id === "low" ? { ...enemy, hpValue: 200 } : enemy) }, [sword]);
assert.equal(healthy.length, 3, "a healthy far foe adds nothing");

console.log("Finisher approach tests passed.");
