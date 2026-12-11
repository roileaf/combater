import assert from "node:assert/strict";
import { plannableOptions, serializeIntel, serializePlanDetails, serializePlanSteps, serializeVerdicts } from "../../api/hud.js";

// api.turn.verdicts / plan / intel: what another HUD (PF2e Docker) shows beside its own buttons.
const ogre = { id: "t-ogre", name: "Ogre", type: "enemy" };
const dagger = { source: "strike", item: { id: "dagger1" }, strike: { slug: "dagger" } };
const list = serializeVerdicts({
  candidates: [
    { ...dagger, id: "strike-dagger-thrown", altUsage: "thrown", range: { increment: 10 }, averageDamage: 2.5, suggestedTarget: ogre, reasons: ["a", "", "b", "c", "d"] },
    { id: "stride-strike-strike-dagger", source: "system-inferred", item: { id: "dagger1" }, suggestedTarget: ogre },
    { id: "spell-fear1-r3", source: "spell-curated", item: { id: "fear1" }, suggestedTarget: ogre, reasons: ["Fear can control Ogre."] },
    { id: "item-heal1", source: "system-inferred", item: { id: "heal1" }, suggestedTarget: { id: "a", name: "Ally", type: "ally" } },
  ],
  rejected: [
    { action: { ...dagger, id: "strike-dagger", altUsage: null, available: false }, reason: "No target in range." },
    { action: { id: "spell-fear1", source: "spell-curated", item: { id: "fear1" }, available: false }, reason: "Expended." },
    { action: { id: "take-cover", slug: "take-cover", source: "generic", available: true }, reason: "No cover." },
  ],
}, { battlefield: { enemies: [{ ...ogre, distance: 20 }] } });
assert.equal(list.length, 5, "one verdict per button; combined tactics belong to none");
const thrown = list.find((entry) => entry.altUsage === "thrown");
assert.equal(thrown.rangePenalty, 2, "one range increment past the first");
assert.deepEqual(thrown.target, { id: "t-ogre", name: "Ogre" });
assert.deepEqual(thrown.reasons, ["a", "b", "c"]);
const melee = list.find((entry) => entry.kind === "strike" && entry.altUsage === null);
assert.equal(melee.state, "no");
assert.deepEqual(melee.reasons, ["No target in range."]);
assert.equal(list.find((entry) => entry.itemId === "fear1").state, "yes", "a rank that works wins over an expended one");
assert.equal(list.find((entry) => entry.itemId === "heal1").target, null, "only enemies count as targets");
assert.equal(list.find((entry) => entry.slug === "take-cover").state, "poor");
assert.deepEqual(JSON.parse(JSON.stringify(list)), list, "plain JSON");

// An item with several activations has one button: the activation that works wins.
const helmet = { source: "system-inferred", item: { id: "helmet1" } };
assert.deepEqual(serializeVerdicts({
  candidates: [{ ...helmet, id: "item-helmet1-hunker-down", reasons: ["Enemies are close."] }],
  rejected: [{ action: { ...helmet, id: "item-helmet1-headbutt", available: false }, reason: "No target in range." }],
}).map(({ kind, itemId, state, reasons }) => ({ kind, itemId, state, reasons })), [{ kind: "item", itemId: "helmet1", state: "yes", reasons: ["Enemies are close."] }]);

assert.deepEqual(serializePlanSteps({ steps: [
  { instanceId: "s1", name: "Spout", actionCost: 2, targetLabel: "Target: Ogre", execution: { status: "done" } },
  { instanceId: "s2", name: "Step", actionCost: 1 },
  { name: "broken" },
] }), [
  { instanceId: "s1", label: "Spout", cost: 2, target: "Target: Ogre", status: "done" },
  { instanceId: "s2", label: "Step", cost: 1, target: "", status: "pending" },
]);
assert.deepEqual(serializePlanSteps(null), []);

// addOptions: which plannable actions a button stands for.
const plannable = [
  { key: "strike-dagger", source: "strike", item: { id: "dagger1" }, strike: { slug: "dagger" }, altUsage: null, name: "Dagger", actionCost: 1 },
  { key: "strike-dagger-thrown", source: "strike", item: { id: "dagger1" }, strike: { slug: "dagger" }, altUsage: "thrown", name: "Dagger", actionCost: 1 },
  { key: "sheathe-weapon-dagger1", source: "system-inferred", item: { id: "dagger1" }, name: "Sheathe" },
  { key: "spell-fb-1a", id: "spell-fb-1a", item: { id: "fb", rank: 1 }, name: "Force Barrage", actionCost: 1 },
  { key: "spell-fb-r3-2a", id: "spell-fb-r3-2a", item: { id: "fb", rank: 1 }, name: "Force Barrage (Rank 3)", actionCost: 2, overBudget: true },
  { key: "item-elixir1-activation", item: { id: "elixir1" }, name: "Elixir", actionCost: 1 },
];
const optionIds = (button) => plannableOptions([...plannable, ...plannable], button).map((option) => option.id);
assert.deepEqual(optionIds({ kind: "strike", itemId: "dagger1", slug: "dagger" }), ["strike-dagger"], "one entry though it sits in two tabs");
assert.deepEqual(optionIds({ kind: "strike", itemId: "dagger1", slug: "dagger", altUsage: "thrown" }), ["strike-dagger-thrown"]);
assert.deepEqual(optionIds({ kind: "weapon", itemId: "dagger1", slug: "sheathe" }), ["sheathe-weapon-dagger1"]);
assert.deepEqual(optionIds({ kind: "item", itemId: "fb", rank: 3 }), ["spell-fb-r3-2a"], "a slot's rank picks its own castings");
assert.deepEqual(optionIds({ kind: "item", itemId: "fb", rank: 5 }), ["spell-fb-1a", "spell-fb-r3-2a"]);
assert.deepEqual(optionIds({ kind: "item", itemId: "elixir1" }), ["item-elixir1-activation"]);
assert.deepEqual(optionIds({ kind: "weapon", itemId: "dagger1", slug: "" }), []);
const strideStrike = { key: "stride-strike-strike-dagger", source: "system-inferred", item: { id: "dagger1" }, name: "Stride -> Dagger", actionCost: 2 };
assert.deepEqual(optionIds({ kind: "strike", itemId: "dagger1", slug: "dagger" }), ["strike-dagger"], "in reach: just the Strike");
assert.deepEqual(plannableOptions([strideStrike, plannable[1]], { kind: "strike", itemId: "dagger1", slug: "dagger" }).map((option) => option.id), ["stride-strike-strike-dagger"], "out of reach: Stride first");

// planDetails: the minimal bar's chips, with the full row's tweaks before Remove.
const details = serializePlanDetails({
  planLayout: {
    steps: [{ instanceId: "s1", canCycleWeapon: true, weaponToolTip: "Other weapon", weaponToolLabel: "Fist" }, { isGroup: true, children: [{ instanceId: "g1", isExecutionDone: true, canCycleWeapon: true }] }],
    quickSteps: [
      { instanceId: "s1", attr: "choose-target", tooltip: "Run", isNext: true, tools: [{ attr: "execute-draft-step", run: true }, { attr: "remove-draft-step", danger: true }] },
      { isGroup: true, chips: [{ instanceId: "g1", attr: "revert-step", isDone: true, tools: [{ attr: "revert-step" }] }] },
    ],
  },
  showAutoFill: true,
  autoFillCycle: { canCycle: true, position: 2, total: 5 },
  turnIntent: { visible: true, label: "Intent" },
  loadoutAdvisor: { visible: false },
});
assert.deepEqual(details.steps.s1.tools.map((tool) => tool.id), ["execute-draft-step", "cycle-weapon", "remove-draft-step"]);
assert.equal(details.steps.s1.click, "choose-target");
assert.equal(details.steps.g1.click, "revert-step", "a done step undoes on click, also inside an activity");
assert.deepEqual(details.steps.g1.tools.map((tool) => tool.id), ["revert-step"], "no tweaks on a done step");
assert.deepEqual(details.cycle, { position: 2, total: 5 });
assert.deepEqual(details.setup.map((entry) => entry.id), ["intent"]);
assert.equal(serializePlanDetails(null), null);

// What can be stepped through both ways says where it is, so a HUD can offer arrows.
const spots = serializePlanDetails({ planLayout: {
  steps: [{
    instanceId: "s1",
    canChooseRecommendedArea: true, areaPlacementToolLabel: "AOE 3/3", areaPlacementChoices: { position: 3, total: 3, detail: "3 enemies, 0 allies" },
    canCycleDestination: true, movementAlternativeToolLabel: "SPOT 1/2", movementAlternativeChoices: { position: 1, total: 2 },
    canCycleWeapon: true, weaponToolLabel: "Fist",
  }],
  quickSteps: [{ instanceId: "s1", tools: [] }],
} }).steps.s1.tools;
assert.deepEqual(Object.fromEntries(spots.map((tool) => [tool.id, tool.choices])), {
  "choose-recommended-area": { position: 3, total: 3, detail: "3 enemies, 0 allies" },
  "cycle-destination": { position: 1, total: 2, detail: "" },
  "cycle-weapon": null,
});

const categories = [{ id: "saves", label: "Saves" }, { id: "weaknesses", label: "Weaknesses" }];
const entry = { hasRevealed: true, revealed: { weaknesses: ["Fire 5"], saves: [] }, details: { revealed: false, text: "GM secret" } };
assert.deepEqual(serializeIntel({ categories, entries: [entry] }), { facts: [{ id: "weaknesses", label: "Weaknesses", values: ["Fire 5"] }], note: "" }, "unrevealed facts and notes stay out");
assert.equal(serializeIntel({ categories, entries: [{ ...entry, hasRevealed: false }] }), null);
assert.equal(serializeIntel(null), null);

console.log("HUD API tests passed.");
