import assert from "node:assert/strict";
import { classifySpell } from "../spell/classifier.js";

// Run 7/8 L1 Cleric: Guidance and Shield ("until the start of your next turn") got "Duration can persist
// beyond this turn" (+8) on top of buffTactic's one-round charge, and beat Divine Lance. A duration that
// ends by your next turn is not lasting; a minute (Bless) or a sustained spell is.
const spell = (name, duration, extra = {}) => ({
  name, type: "spell", slug: name.toLowerCase(),
  system: {
    slug: name.toLowerCase(), level: { value: 1 }, time: { value: "1" }, traits: { value: ["cantrip", "concentrate"] },
    duration: { value: duration, sustained: false, ...extra }, range: { value: "30 feet" }, target: { value: "1 creature" },
    description: { value: "<p>You grant a +1 status bonus to the next check.</p>" },
  },
});
const lasting = (item) => classifySpell(item)?.activityProfile?.lastingDuration;
assert.equal(lasting(spell("Guidance", "until the start of your next turn")), false, "Guidance lasts one round");
assert.equal(lasting(spell("Shield", "until the start of your next turn")), false, "Shield lasts one round");
assert.equal(lasting(spell("Bless", "1 minute")), true, "Bless lasts the fight");
assert.equal(lasting(spell("Spirit Link", "until the start of your next turn", { sustained: true })), true, "a sustained spell keeps going");
console.log("one-round-duration.test.js passed");
