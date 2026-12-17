import assert from "node:assert/strict";
import { parseHp } from "../../dev/outcome/hp-text.js";

// Snapshot HP texts, as the pilot logs wrote them. "N HP left (P%)" (player-side views of wounded
// foes) and decimals were unreadable, so replays rebuilt those creatures at full HP.
assert.deepEqual(parseHp("18/18", 18), { value: 18, estimated: false });
assert.deepEqual(parseHp("9/18", 18), { value: 9, estimated: false });
assert.deepEqual(parseHp("25.5/52", 52), { value: 26, estimated: false }, "decimal HP rounds");
assert.deepEqual(parseHp("131 HP left (75%)", 175), { value: 131, estimated: false }, "HP left is exact");
assert.deepEqual(parseHp("20.5 HP left (11%)", 175), { value: 21, estimated: false });
assert.deepEqual(parseHp("100% (unhurt or HP unknown)", 40), { value: 40, estimated: true });
assert.deepEqual(parseHp("50%", 40), { value: 20, estimated: true });
assert.equal(parseHp("", 40), null);
assert.equal(parseHp(undefined, 40), null);

console.log("Replay HP text tests passed.");
