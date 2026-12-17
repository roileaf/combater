import assert from "node:assert/strict";
import { readActionSources } from "../../readers/action/reader.js";

// Apparition's Enhancement (AoN Feats ID 7127) and Foretell Harm are curated free actions whose
// Requirement is "Your most recent action was to cast a non-cantrip spell." Curated entries skip
// the classifier, so the requirement was lost and run7 Animist boards opened the turn with it.
const feat = (id, name, slug, traits, html) => ({
  id, name, slug, type: "feat",
  system: { slug, actionType: { value: "free" }, actions: { value: null }, traits: { value: traits }, description: { value: html } },
});
const items = [
  feat("ae", "Apparition's Enhancement", "apparitions-enhancement", ["animist"],
    "<p><strong>Frequency</strong> once per turn</p><p><strong>Requirements</strong> Your most recent action was to cast a non-cantrip spell.</p><hr /><p>One weapon or unarmed attack you wield gains an extra 1d6 spirit damage and the divine trait until the end of your turn.</p>"),
];
const context = {
  actor: { document: { system: { actions: [] }, itemTypes: { action: [], feat: items, feature: [], consumable: [], spell: [], weapon: [] }, items } },
  profile: { speed: 25, conditions: { slugs: [], values: {} }, skills: {} },
  token: { id: "animist", name: "Animist", center: { x: 0, y: 0 } },
  battlefield: { targets: [], enemies: [], allies: [] },
};
const enhancement = readActionSources(context).find((action) => action.slug === "apparitions-enhancement");
assert.ok(enhancement, "Apparition's Enhancement is read");
assert.equal(enhancement.source, "custom-curated");
assert.deepEqual(enhancement.gatingProfile?.previousActionRequirements, ["non-cantrip-spell"], "keeps the item's spell requirement");

console.log("Curated previous-action tests passed.");
