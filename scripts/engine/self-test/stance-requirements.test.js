import assert from "node:assert/strict";
import { missingStanceRequirement } from "../scoring/stance-requirements.js";

const stance = (requirement) => ({ item: { system: { description: { value: requirement ? `<p><strong>Requirements</strong> ${requirement}</p><hr /><p>You enter a stance. The only Strikes you can make are with a longbow.</p>` : "<p>You enter a stance.</p>" } } } });
const archer = stance("You are unarmored and wielding a longbow, shortbow, or a bow with the monk trait.");
const strike = (group, ready = true) => ({ type: "strike", ready, item: { group } });
const actor = (category, ...actions) => ({ wornArmor: category ? { category } : null, system: { actions } });

assert.match(missingStanceRequirement(archer, actor("heavy", strike("bow"))), /unarmored/);
assert.match(missingStanceRequirement(archer, actor(null, strike("sword"))), /bow/);
assert.match(missingStanceRequirement(archer, actor(null, strike("bow", false))), /bow/, "a bow on the back is not wielded");
assert.equal(missingStanceRequirement(archer, actor("unarmored", strike("bow"))), null, "explorer's clothing is unarmored");
assert.match(missingStanceRequirement(stance("You are unarmored."), actor("light")), /unarmored/);
assert.equal(missingStanceRequirement(stance("You are unarmored."), actor(null)), null);
assert.equal(missingStanceRequirement(stance("You are wielding a crossbow."), actor("heavy", strike("sword"))), null, "a crossbow is no bow");
assert.equal(missingStanceRequirement(stance(null), actor("heavy")), null, "no Requirements: open to all");
assert.equal(missingStanceRequirement(archer, null), null);
