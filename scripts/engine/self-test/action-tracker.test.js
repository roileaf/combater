import assert from "node:assert/strict";
import { actionBudget, quickenedEligible } from "../action/budget.js";
import { adjustTrackedActions, beginTrackedExecution, chatActionEntry, createTurnSnapshot, recordTrackedExecution, refundTrackedExecution, registerActionTrackerHooks, setQuickenedAllowance, trackedActionContext } from "../../state/action-tracker.js";
import { buildActionBuilderModel } from "../action/builder/model.js";
import { fighterContext, fixtureCandidates } from "../fixtures.js";
import { buildTurnPlans } from "../planner.js";
import { actionTrackerView, activateActionTrackerBindings } from "../../ui/panel/action-tracker.js";
import { markMovementActionSpent } from "../../state/token-refresh.js";

const actor = { id: "actor", uuid: "Actor.actor", itemTypes: { condition: [], effect: [] }, flags: {} };
const combatant = { id: "combatant", actor, tokenId: "token", sceneId: "scene" };
const combat = { id: "combat", started: true, round: 1, turn: 0, combatant, turns: [combatant], flags: {} };
const snapshot = createTurnSnapshot(combat, { key: "turn-one" });
combat.flags["pf2e-combater"] = { actionTurn: snapshot };
const context = { combat: { id: combat.id, started: true }, combatant, actor: { document: actor, profile: {} }, actionsSpent: { movement: 0 } };
const message = (id, cost, extra = {}) => ({ id, speaker: { actor: "actor", token: "token", scene: "scene" }, flags: { pf2e: { origin: { uuid: "Actor.actor.Item.spell" } } }, content: `<header class="card-header"><h3>Spell <span class="action-glyph">${cost}</span></h3></header>`, ...extra });
const card = message("card", "D");
assert.equal(chatActionEntry(card, combat).cost, 2);
assert.equal(chatActionEntry(message("reaction", "R"), combat), null);
assert.equal(chatActionEntry(message("free", "F"), combat), null);
// Kip Up (a free action: "You stand up.") is the Stand behind the Prone removal that follows.
const kipUpItem = { name: "Kip Up", slug: "kip-up", actionCost: { type: "free", value: null }, system: { description: { value: "<p>You stand up.</p>" } } };
assert.deepEqual(chatActionEntry(message("kip-up", "F", { item: kipUpItem }), combat)?.slug, "stand", "Kip Up's card counts as a free Stand");
assert.equal(chatActionEntry(message("kip-up", "F", { item: kipUpItem }), combat)?.cost, 0);
assert.equal(chatActionEntry(message("other-free", "F", { item: { name: "Fist Stance", actionCost: { type: "free" }, system: { description: { value: "<p>You enter a stance.</p>" } } } }), combat), null, "other free actions still aren't tracked");
assert.equal(chatActionEntry(message("description", "", { content: '<p>Description <span class="action-glyph">T</span></p>' }), combat), null);
assert.equal(chatActionEntry(message("wrong-token", "A", { speaker: { actor: "actor", token: "another", scene: "scene" } }), combat), null);
assert.equal(chatActionEntry(message("damage", "D", { flags: { pf2e: { context: { type: "damage-roll" } } } }), combat), null);
assert.equal(chatActionEntry(message("reroll", "A", { flags: { pf2e: { context: { type: "attack-roll", isReroll: true } } } }), combat), null);
card.flags["pf2e-combater"] = { actionSpend: chatActionEntry(card, combat) };
let tracked = trackedActionContext(context, { combat, messages: [card] });
assert.equal(actionBudget(tracked).normalActions, 1);
assert.equal(actionBudget(trackedActionContext(context, { combat, messages: [card, card] })).normalActions, 1);
assert.equal(actionBudget(trackedActionContext(context, { combat, messages: [] })).normalActions, 3, "deleting a card refunds it");
assert.equal(actionBudget({ profile: { conditions: { slugs: ["slowed", "stunned"], values: { slowed: 2, stunned: 1 } } } }).totalActions, 1);
const spellRoll = message("spell-roll", "D", { flags: { pf2e: { origin: { uuid: "Actor.actor.Item.spell" }, context: { type: "spell-attack-roll" } } } });
spellRoll.flags["pf2e-combater"] = { actionSpend: chatActionEntry(spellRoll, combat) };
assert.equal(actionBudget(trackedActionContext(context, { combat, messages: [card, spellRoll] })).normalActions, 1, "card and follow-up roll count once");
const anotherCard = { ...card, id: "second-card" };
assert.equal(actionBudget(trackedActionContext(context, { combat, messages: [card, anotherCard] })).normalActions, 0, "separate posts each spend actions");
const attack = message("strike", "", { flags: { pf2e: { context: { type: "attack-roll", options: ["action:strike"] } } } });
assert.equal(chatActionEntry(attack, combat).cost, 1);
assert.equal(chatActionEntry(attack, combat).slug, "strike");
const check = (options) => chatActionEntry(message("check", "A", { flags: { pf2e: { context: { type: "skill-check", options } } } }), combat);
assert.equal(check(["action:trip", "attack"]).attack, true, "Trip has the attack trait");
assert.equal(check(["action:demoralize"]).attack, undefined);
assert.equal(chatActionEntry(spellRoll, combat).attack, true);
const castCard = (item) => chatActionEntry(message("cast", "D", { item: { type: "spell", name: "Spell", ...item } }), combat);
assert.equal(castCard({ isAttack: true }).attack, true, "the card of a spell attack is the attack");
assert.equal(castCard({ isAttack: false }).attack, undefined);
assert.equal(chatActionEntry(message("save", "A", { flags: { pf2e: { context: { type: "saving-throw" } } } }), combat), null);
assert.equal(chatActionEntry(message("explicit-zero", "A", { flags: { pf2e: { context: { options: ["self:action:cost:0"] } } } }), combat), null);
assert.equal(chatActionEntry(message("variable", "A to T"), combat), null);
assert.equal(chatActionEntry(message("other-scene", "A", { speaker: { actor: "actor", token: "token", scene: "different" } }), combat), null);
assert.equal(chatActionEntry(card, { ...combat, started: false }), null);
assert.equal(trackedActionContext({ ...context, combatant: { id: "other" } }, { combat, messages: [card] }).actionTracker.forecast, true, "another combatant gets a forecast instead of this turn's spending");
// An action that has its own Stride (Doctor's Visitation: "You Stride, then use Battle Medicine"):
// the token's move after its card is that Stride, not another action.
const visitationItem = { name: "Doctor's Visitation", slug: "doctors-visitation", actionCost: { type: "action", value: 1 },
  system: { description: { value: "<p>You @UUID[Compendium.pf2e.actionspf2e.Item.Stride]{Stride}, then use @UUID[Compendium.pf2e.feats-srd.Item.BattleMedicine]{Battle Medicine}. You can spend 2 actions to instead Stride and then use Administer First Aid.</p>" } } };
const visitation = message("visitation", "A", { item: visitationItem });
visitation.flags["pf2e-combater"] = { actionSpend: chatActionEntry(visitation, combat) };
assert.equal(actionBudget(trackedActionContext({ ...context, actionsSpent: { movement: 1 } }, { combat, messages: [visitation] })).normalActions, 2,
  "the Stride inside Doctor's Visitation is not a second action");
assert.equal(actionBudget(trackedActionContext({ ...context, actionsSpent: { movement: 2 } }, { combat, messages: [visitation] })).normalActions, 1,
  "a second move after it is its own Stride");
const charge = message("charge", "D", { item: { name: "Sudden Charge", slug: "sudden-charge", actionCost: { type: "action", value: 2 },
  system: { description: { value: "<p>With a quick sprint, you dash up to your foe and swing. @UUID[Compendium.pf2e.actionspf2e.Item.Stride]{Stride} twice. If you end your movement within melee reach of at least one enemy, you can make a melee Strike against that enemy.</p>" } } } });
charge.flags["pf2e-combater"] = { actionSpend: chatActionEntry(charge, combat) };
assert.equal(actionBudget(trackedActionContext({ ...context, actionsSpent: { movement: 2 } }, { combat, messages: [charge] })).normalActions, 1,
  "Sudden Charge's two Strides are part of its 2 actions");
const mentions = message("mentions", "A", { item: { name: "Feint", slug: "feint", actionCost: { type: "action", value: 1 },
  system: { description: { value: "<p>If your target Strides away before your next turn, it is off-guard.</p>" } } } });
mentions.flags["pf2e-combater"] = { actionSpend: chatActionEntry(mentions, combat) };
assert.equal(actionBudget(trackedActionContext({ ...context, actionsSpent: { movement: 1 } }, { combat, messages: [mentions] })).normalActions, 1,
  "a description that only mentions striding includes no Stride");

// What else an action includes: using it right after the action is no second action.
{
  let n = 0;
  const post = (entry) => { const made = message(`inc-${n++}`, entry.cost ?? "A", entry); made.flags = { pf2e: entry.pf2e ?? {} }; const spend = chatActionEntry(made, combat); made.flags["pf2e-combater"] = { actionSpend: spend }; return made; };
  const feat = (name, slug, cost, text, type = "action") => post({ cost: { 1: "A", 2: "D" }[cost] ?? "F", item: { name, slug, actionCost: { type, value: cost }, system: { description: { value: text } } } });
  const roll = (slug, type = "skill-check", more = {}) => post({ pf2e: { origin: { uuid: `x.${slug}` }, context: { type, options: [`action:${slug}`], ...more } } });
  const spent = (messages, movement = 0) => trackedActionContext({ ...context, actionsSpent: { movement } }, { combat, messages }).actionsSpent.total;
  const slam = feat("Slam Down", "slam-down", 2, "<p>Make a melee Strike. If it hits and deals damage, you can attempt an Athletics check to Trip the creature you hit.</p>");
  const strike = roll("strike", "attack-roll");
  assert.equal(spent([slam, strike, roll("trip")]), 2, "Slam Down's Strike and Trip are its 2 actions");
  assert.equal(spent([slam, strike, roll("trip"), roll("trip")]), 3, "a second Trip is another action");
  assert.equal(spent([slam, roll("demoralize"), strike]), 4, "another action in between ends what was left");
  assert.equal(spent([strike, slam]), 3, "a Strike before it isn't part of it");
  assert.equal(trackedActionContext(context, { combat, messages: [slam, strike] }).actionTracker.entries.filter((entry) => entry.slug === "strike").length, 1, "the Strike inside still counts as an attack");
  // Strikes another module rolls for an activity say so themselves: Duo Dragon Kick's text names no Strike to include.
  const kick = feat("Duo Dragon Kick", "duo-dragon-kick", 2, "<p>You both Leap in the same direction.</p>");
  const part = (...options) => post({ pf2e: { origin: { uuid: "x.strike" }, context: { type: "attack-roll", options: ["action:strike", ...options] } } });
  const attacksOf = (messages) => trackedActionContext(context, { combat, messages }).actionTracker.entries.reduce((sum, entry) => sum + (entry.attacks ?? 0), 0);
  assert.equal(spent([kick, part()]), 3, "a Strike of its own");
  assert.equal(spent([kick, part("combater:included")]), 2, "one the activity has paid for");
  assert.equal(attacksOf([kick, part("combater:included"), part("combater:included")]), 2);
  assert.equal(attacksOf([part("combater:included"), part("combater:included", "combater:no-map")]), 1, "Bullet Split is one attack");
  assert.equal(part("combater:no-map").flags["pf2e-combater"].actionSpend.noMap, true);
  const visit = feat("Doctor's Visitation", "doctors-visitation", 1, visitationItem.system.description.value);
  assert.equal(spent([visit, roll("battle-medicine")], 1), 1, "the Stride and the Battle Medicine are Doctor's Visitation");
  const aid = post({ cost: "D", pf2e: { origin: { uuid: "x.aid" }, context: { type: "skill-check", options: ["action:administer-first-aid"] } } });
  assert.equal(spent([visit, aid], 1), 2, "with Administer First Aid it takes 2 actions");
  const free = feat("Free Hit", "free-hit", null, "<p>You make a melee Strike.</p>", "free");
  assert.equal(spent([free, strike]), 0, "a Strike a free action gives is free");
  assert.equal(spent([roll("tumble-through")], 1), 1, "moving is part of Tumble Through");
  assert.equal(spent([roll("shove", "skill-check", { outcome: "success" })], 1), 1, "following the target is part of the Shove");
  assert.equal(spent([roll("shove", "skill-check", { outcome: "failure" })], 1), 2, "but only when it moved");
  // Channel Elements includes one of two things: a 1-action blast or a 1-action stance impulse.
  const channel = feat("Channel Elements", "channel-elements", 1, "<p>Your kinetic aura activates, and as a part of this action, you can use a 1-action @UUID[Compendium.pf2e.actionspf2e.Item.Elemental Blast]{Elemental Blast} or a 1-action stance impulse.</p>");
  const stance = (cost = 1, traits = ["impulse", "stance"]) => post({ cost: { 1: "A", 2: "D" }[cost], item: { name: "Winter Sleet", slug: "winter-sleet", actionCost: { type: "action", value: cost }, system: { traits: { value: traits }, description: { value: "<p>Ice covers the ground.</p>" } } } });
  const blast = roll("elemental-blast", "attack-roll", { });
  blast.flags["pf2e-combater"].actionSpend.cost = 1;
  assert.equal(spent([channel, blast]), 1);
  assert.equal(spent([channel, stance()]), 1, "the stance impulse is part of Channel Elements");
  assert.equal(spent([channel, stance(), blast]), 2, "one or the other: a blast after the stance is another action");
  assert.equal(spent([channel, blast, stance()]), 2, "and so is a stance after the blast");
  assert.equal(spent([channel, stance(), stance()]), 2);
  assert.equal(spent([channel, stance(1, ["stance"])]), 2, "a stance that isn't an impulse is its own action");
  assert.equal(spent([channel, stance(2)]), 3, "only a 1-action one is included");
  assert.equal(spent([stance()]), 1);
  const tracker = trackedActionContext(context, { combat, messages: [slam, strike] }).actionTracker;
  assert.equal(tracker.included, 1);
  assert.deepEqual(tracker.covers.left, { strike: 0, trip: 1 });
}

const condition = (slug, value = 1) => ({ slug, system: { value: { value, isValued: true } } });
actor.itemTypes.condition = [condition("quickened")];
const newlyQuickened = trackedActionContext(context, { combat, messages: [] });
assert.equal(createTurnSnapshot(combat).pool.quickenedActions, 1, "the condition reader detects newly applied quickened");
assert.equal(actionBudget(newlyQuickened).totalActions, 3, "gaining quickened during a turn does not grant an action immediately");
assert.equal(actionTrackerView(newlyQuickened).quickened, true, "newly applied quickened appears immediately in the refreshed tracker");
assert.equal(actionTrackerView(newlyQuickened).quickenedPending, true, "newly applied quickened is marked for next turn");
assert.equal(actionTrackerView(newlyQuickened).canSpendQuickened, false);
assert.equal(actionTrackerView(newlyQuickened).canRefundQuickened, false);
assert.equal(actionBudget(trackedActionContext(context, { combat, messages: [card] })).totalActions, 1, "pending quickened does not refund actions already spent");
actor.itemTypes.condition = [];
assert.equal(actionTrackerView(trackedActionContext(context, { combat, messages: [] })).quickened, false, "removing pending quickened removes its indicator");
actor.itemTypes.condition = [condition("slowed", 1)];
const newlySlowed = actionTrackerView(trackedActionContext(context, { combat, messages: [] }));
assert.equal(newlySlowed.conditions, "", "slowed gained mid-turn does not change this turn's conditions");
assert.equal(newlySlowed.pendingConditions, "Slowed 1 · next turn", "slowed gained mid-turn shows as a next-turn chip");
assert.deepEqual(newlySlowed.conditionIcons.map(({ slug, value, pending }) => ({ slug, value, pending })),
  [{ slug: "slowed", value: 1, pending: true }], "the minimal bar shows a pending slowed icon");
const slowedForecast = actionTrackerView(trackedActionContext({ ...context, combatant: { id: "other", actor } }, { combat, messages: [] }));
assert.equal(slowedForecast.forecast, true);
assert.deepEqual(slowedForecast.conditionIcons.map(({ slug, value, pending }) => ({ slug, value, pending })),
  [{ slug: "slowed", value: 1, pending: false }], "the minimal bar's next-turn forecast shows the slowed icon");
const slowedTurn = combat.flags["pf2e-combater"].actionTurn;
combat.flags["pf2e-combater"].actionTurn = createTurnSnapshot(combat, { key: "slowed-turn" });
actor.itemTypes.condition = [];
const slowedRemoved = actionTrackerView(trackedActionContext(context, { combat, messages: [] }));
assert.equal(slowedRemoved.conditions, "", "slowed removed mid-turn leaves the conditions line");
assert.deepEqual(slowedRemoved.conditionIcons, [], "slowed removed mid-turn leaves the minimal bar");
combat.flags["pf2e-combater"].actionTurn = slowedTurn;
actor.itemTypes.condition = [condition("stunned", 2)];
assert.equal(actionTrackerView(trackedActionContext(context, { combat, messages: [] })).pendingConditions, "Stunned 2 · next turn");
actor.itemTypes.condition = [];
assert.equal(actionTrackerView(trackedActionContext(context, { combat, messages: [] })).pendingConditions, "", "no pending chip without a new condition");
actor.itemTypes.condition = [{ ...condition("quickened"), active: false }];
assert.equal(actionTrackerView(trackedActionContext(context, { combat, messages: [] })).quickened, false, "inactive quickened is not shown as pending");
actor.itemTypes.condition = [condition("slowed", 2), condition("stunned", 1), condition("quickened")];
let pool = createTurnSnapshot(combat).pool;
assert.equal(pool.normalActions, 2, "stunned and slowed overlap; lose quickened first");
assert.equal(pool.quickenedActions, 0);
actor.itemTypes.condition = [{ slug: "stunned", system: { value: { isValued: false, value: null } } }];
assert.equal(createTurnSnapshot(combat).pool.totalActions, 0, "duration-based stunned loses every action");
actor.itemTypes.condition = [condition("quickened")];
actor.itemTypes.effect = [{ slug: "spell-effect-haste" }];
combat.flags["pf2e-combater"].actionTurn = createTurnSnapshot(combat, { key: "quick-turn" });
const stride = message("stride", "A", { item: { slug: "stride", actionCost: { type: "action", value: 1 } } });
stride.flags["pf2e-combater"] = { actionSpend: chatActionEntry(stride, combat) };
tracked = trackedActionContext(context, { combat, messages: [stride] });
assert.equal(actionBudget(tracked).normalActions, 3);
assert.equal(actionBudget(tracked).quickenedActions, 0);
assert.equal(quickenedEligible({ slug: "step" }, 1, tracked), false);
assert.equal(quickenedEligible({ slug: "strike" }, 2, tracked), false);
actor.flags["pf2e-combater"] = { actionReceipts: { turnKey: "quick-turn", entries: { "done-stride": { cost: 1, slug: "stride" } } } };
const completedQuickened = trackedActionContext(context, { combat, messages: [] });
assert.deepEqual(completedQuickened.actionTracker.quickenedExecutionIds, ["done-stride"]);
const quickenedRows = [{ id: "stride", slug: "stride", name: "Stride", actionCost: 1 }, { id: "strike", slug: "strike", name: "Strike", actionCost: 1 }];
const completedModel = buildActionBuilderModel({ context: completedQuickened, candidates: quickenedRows, draft: { steps: [
  { instanceId: "done-stride", actionKey: "stride", actionCost: 1, execution: { status: "done" } },
  { instanceId: "later-strike", actionKey: "strike", actionCost: 1 },
] } });
assert.deepEqual(completedModel.draft.steps.filter((step) => step.usesQuickened).map((step) => step.instanceId), ["done-stride"],
  "completed Quickened action keeps its marker without marking another planned action");
actor.flags["pf2e-combater"].actionReceipts.entries["done-stride"].reverted = true;
assert.deepEqual(trackedActionContext(context, { combat, messages: [] }).actionTracker.quickenedExecutionIds, [], "undo clears the spent Quickened marker");
actor.flags = {};
actor.itemTypes.condition = [condition("slowed", 3)];
assert.equal(actionBudget(trackedActionContext(context, { combat, messages: [] })).totalActions, 4, "mid-turn condition changes do not alter regained pool");
actor.itemTypes.condition = [];

const globals = { game: globalThis.game, Hooks: globalThis.Hooks, foundry: globalThis.foundry };
const callbacks = new Map();
const updates = [];
const assignPath = (object, path, value) => {
  const parts = path.split(".");
  for (const part of parts.slice(0, -1)) object = object[part] ??= {};
  if (parts.at(-1).startsWith("-=")) delete object[parts.at(-1).slice(2)];
  else object[parts.at(-1)] = value;
};
actor.update = async (changes) => { updates.push(changes); for (const [key, value] of Object.entries(changes)) assignPath(actor, key, value); };
try {
  globalThis.game = { combat, messages: [], user: { id: "gm", isGM: true }, users: { activeGM: { id: "gm" } } };
  globalThis.Hooks = { on: (event, fn) => { const handlers = callbacks.get(event) ?? []; handlers.push(fn); callbacks.set(event, handlers); } };
  registerActionTrackerHooks(() => {});
  await adjustTrackedActions(trackedActionContext(context), "quickened", 1);
  let manualQuickened = trackedActionContext(context, { combat, messages: [stride] });
  assert.equal(actionBudget(manualQuickened).normalActions, 2, "a manually spent quickened action cannot pay for a later Stride");
  await adjustTrackedActions(manualQuickened, "quickened", -1);
  await adjustTrackedActions(trackedActionContext(context, { combat, messages: [stride] }), "quickened", -1);
  manualQuickened = trackedActionContext(context, { combat, messages: [stride, { ...stride, id: "stride-again" }] });
  assert.equal(actionBudget(manualQuickened).normalActions, 3);
  assert.equal(actionBudget(manualQuickened).quickenedActions, 0, "a refunded quickened action can be spent once more");
  actor.flags = {};
  updates.length = 0;
  const end = beginTrackedExecution(context, { instanceId: "execute" });
  const posted = message("executed-message", "D");
  posted.updateSource = (changes) => { for (const [key, value] of Object.entries(changes)) assignPath(posted, key, value); };
  callbacks.get("preCreateChatMessage")[0](posted);
  end();
  assert.equal(posted.flags["pf2e-combater"].actionSpend.executionId, "execute");
  globalThis.game.messages = [posted];
  const step = { instanceId: "execute", actionCost: 2, action: { slug: "spell", name: "Spell" } };
  const result = { status: "done", patch: { execution: { status: "done", revert: { ops: [{ kind: "chat", messageId: posted.id }] } } } };
  await recordTrackedExecution(context, step, result);
  await recordTrackedExecution(context, step, result);
  assert.equal(updates.length, 1, "duplicate completion does not write twice");
  tracked = trackedActionContext(context);
  assert.equal(tracked.actionsSpent.normal, 2, "execution and its chat charge once");
  let model = buildActionBuilderModel({ context: tracked, candidates: [{ id: "spell", slug: "spell", actionCost: 2 }], draft: { steps: [{ ...step, actionKey: "spell", execution: result.patch.execution }] } });
  assert.equal(model.usage.normal, 0, "completed draft action is already in the tracker");
  assert.equal(model.remainingNormalActions, 1);
  await refundTrackedExecution(context, step);
  assert.equal(actionBudget(trackedActionContext(context)).normalActions, 3, "execution refund also suppresses any retained chat");
  assert.equal(trackedActionContext(context).actionTracker.executionIds.length, 0, "refunded step is pending again");
  await recordTrackedExecution(context, step, result);
  assert.equal(actionBudget(trackedActionContext(context)).normalActions, 1, "re-execution charges again");
  await adjustTrackedActions(trackedActionContext(context), "normal", -1);
  assert.equal(actionBudget(trackedActionContext(context)).normalActions, 2);
  await setQuickenedAllowance(trackedActionContext(context), ["step"]);
  assert.deepEqual(trackedActionContext(context).quickenedAllowed, ["step"]);
  assert.equal(actionTrackerView(trackedActionContext(context)).editable, true);
  globalThis.game.user = { id: "player", isGM: false };
  actor.isOwner = true;
  assert.equal(actionTrackerView(trackedActionContext(context)).editable, true);
  actor.isOwner = false;
  assert.equal(actionTrackerView(trackedActionContext(context)).editable, false);
  globalThis.game.user = { id: "gm", isGM: true };
  // PF2e deletes a rolled Strike and posts its reroll: still one Strike.
  {
    const strikeRoll = (id, context = {}) => {
      const made = message(id, "", { flags: { pf2e: { context: { type: "attack-roll", identifier: "sword.x.melee", options: ["action:strike"], ...context } } } });
      made.updateSource = (changes) => { for (const [key, value] of Object.entries(changes)) assignPath(made, key, value); };
      callbacks.get("preCreateChatMessage")[0](made);
      return made;
    };
    const drop = (made, options = {}, user = "gm") => callbacks.get("deleteChatMessage")[0](made, options, user);
    const count = (made) => { const { entries, actionsSpent } = (({ actionTracker, actionsSpent }) => ({ entries: actionTracker.entries, actionsSpent }))(trackedActionContext({ ...context, actor: { document: { ...actor, flags: {} }, profile: {} } }, { combat, messages: [made] })); return [actionsSpent.total, entries.filter(({ slug }) => slug === "strike").length]; };
    const first = strikeRoll("first-roll");
    assert.deepEqual(count(first), [1, 1]);
    drop(first);
    const again = strikeRoll("reroll", { isReroll: true });
    assert.deepEqual(count(again), [1, 1], "the reroll is the same Strike");
    assert.equal(again.flags["pf2e-combater"].actionSpend.rerollOf, "first-roll");
    assert.equal(strikeRoll("reroll-2", { isReroll: true }).flags["pf2e-combater"], undefined, "carried over once");
    drop(first);
    assert.equal(strikeRoll("other", { isReroll: true, identifier: "bow.x.ranged" }).flags["pf2e-combater"], undefined, "another weapon's");
    drop(first, { deleteAll: true });
    drop(first, {}, "someone-else");
  }
  const changed = { round: 2, turn: 0 };
  callbacks.get("preUpdateCombat")[0](combat, changed);
  combat.round = 2;
  combat.flags["pf2e-combater"].actionTurn = changed["flags.pf2e-combater.actionTurn"];
  assert.equal(actionBudget(trackedActionContext(context)).normalActions, 3, "new turn ignores all old receipts and messages");
  assert.equal(trackedActionContext(context).actionsSpent.total, 0);
  const fresh = trackedActionContext(context);
  const plannerContext = { ...fighterContext, ...fresh, actor: fighterContext.actor };
  const plans = buildTurnPlans({ ...plannerContext, actionsSpent: { normal: 2 } }, fixtureCandidates);
  assert.ok(plans.every((plan) => plan.totalCost <= 1), "planner honors remaining tracker budget");
  const onlyQuickened = { ...plannerContext, turnActionPool: { normalActions: 3, quickenedActions: 1 }, actionsSpent: { normal: 3 }, quickenedAllowed: ["strike"] };
  assert.ok(buildTurnPlans(onlyQuickened, fixtureCandidates).some((plan) => plan.totalCost === 1), "only quickened remaining still yields legal plans");
  assert.ok(buildTurnPlans({ ...onlyQuickened, quickenedAllowed: [] }, fixtureCandidates).every((plan) => plan.totalCost === 0), "unknown quickened restriction never funds Auto-fill");
  const updatedCard = { content: '<h4 class="action">Spell <span class="action-glyph">T</span></h4>' };
  callbacks.get("preUpdateChatMessage")[0](card, updatedCard);
  assert.equal(updatedCard["flags.pf2e-combater.actionSpend"].cost, 3);
  assert.equal(updatedCard["flags.pf2e-combater.actionSpend"].turnKey, "turn-one", "editing old chat does not move it into this turn");
  const movementStep = { instanceId: "move", actionCost: 1, action: { slug: "stride", requiresDestination: true } };
  await recordTrackedExecution(fresh, movementStep, { status: "done" });
  assert.equal(actionBudget(trackedActionContext({ ...context, actionsSpent: { movement: 1 } })).normalActions, 1, "manual movement after a managed Stride is separate spending");
  assert.equal(markMovementActionSpent({ id: "token" }, { combat, changed: { x: 100 }, options: { combaterActionSpend: true } }), false);
  assert.equal(markMovementActionSpent({ id: "token" }, { combat, changed: { x: 100 }, options: { isUndo: true } }), false);
  await refundTrackedExecution(fresh, movementStep);
  assert.equal(actionBudget(trackedActionContext(context)).normalActions, 3, "undoing managed movement refunds its action");
  const visitationStep = { instanceId: "visit", actionCost: 1, action: { slug: "doctors-visitation", name: "Doctor's Visitation", item: visitationItem } };
  await recordTrackedExecution(fresh, visitationStep, { status: "done" });
  assert.equal(actionBudget(trackedActionContext({ ...context, actionsSpent: { movement: 1 } })).normalActions, 2,
    "the Stride after a panel-run Doctor's Visitation is part of it");
  await refundTrackedExecution(fresh, visitationStep);
  const stunned = { ...condition("stunned", 2), actor };
  actor.itemTypes.condition = [stunned];
  callbacks.get("createItem")[0](stunned, {}, "gm");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(actionBudget(trackedActionContext(context)).normalActions, 1, "mid-turn stunned spends remaining actions");
  actor.itemTypes.condition = [];
  for (const fn of callbacks.get("deleteItem")) fn(stunned, {}, "gm");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(actionBudget(trackedActionContext(context)).normalActions, 1, "removing stunned does not regain spent actions");
  // Standing up takes an action, however Prone is removed (token HUD, sheet).
  const spentBeforeStand = trackedActionContext(context).actionsSpent.total;
  const prone = { ...condition("prone"), type: "condition", id: "prone-1", actor };
  for (const fn of callbacks.get("deleteItem")) fn(prone, {}, "gm");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(trackedActionContext(context).actionsSpent.total, spentBeforeStand + 1, "removing Prone on your turn spends a Stand");
  assert.ok(trackedActionContext(context).actionTracker.entries.some((entry) => entry.slug === "stand"));
  await recordTrackedExecution(trackedActionContext(context), { instanceId: "stand-step", actionCost: 1, action: { slug: "stand", name: "Stand" } }, { status: "done" });
  assert.equal(trackedActionContext(context).actionsSpent.total, spentBeforeStand + 1, "Combater's own Stand and the Prone it removes count once");
  const offTurnProne = { ...condition("prone"), type: "condition", id: "prone-2", actor: { id: "someone-else" } };
  for (const fn of callbacks.get("deleteItem")) fn(offTurnProne, {}, "gm");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(trackedActionContext(context).actionsSpent.total, spentBeforeStand + 1, "another creature standing up costs this creature nothing");
  const kipUp = { ...message("kip-up-card", "F", { item: kipUpItem }), flags: { pf2e: {}, "pf2e-combater": { actionSpend: { ...chatActionEntry(message("kip-up-card", "F", { item: kipUpItem }), combat) } } } };
  const proneAgain = { ...condition("prone"), type: "condition", id: "prone-3", actor };
  for (const fn of callbacks.get("deleteItem")) fn(proneAgain, {}, "gm");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(trackedActionContext(context, { combat, messages: [kipUp] }).actionsSpent.total, spentBeforeStand + 1, "standing up with Kip Up costs no action");
  assert.equal(trackedActionContext(context, { combat, messages: [] }).actionsSpent.total, spentBeforeStand + 2, "without Kip Up the same removal is a Stand");
  // Live (Kimerus): a 30 ft Stride run by Combater cost 2 actions when Foundry committed the move
  // under another id than the one Combater asked for: the receipt, plus the move counted again.
  combatant.token = { movementHistory: [] };
  const spentBeforeStride = trackedActionContext(context, { combat, messages: [] }).actionsSpent.total;
  const endStride = beginTrackedExecution(context, { instanceId: "skink-stride" });
  combatant.token.movementHistory.push({ movementId: "committed-by-foundry", cost: 30, action: "walk" });
  await recordTrackedExecution(trackedActionContext(context, { combat, messages: [] }),
    { instanceId: "skink-stride", actionCost: 1, action: { slug: "stride", requiresDestination: true } },
    { status: "done", patch: { execution: { revert: { ops: [{ kind: "movement", movementId: "requested-id" }] } } } });
  endStride();
  assert.equal(trackedActionContext(context, { combat, messages: [] }).actionsSpent.total, spentBeforeStride + 1,
    "a Stride Combater ran costs one action, whatever id Foundry gave the move");
  // The panel records the same result again after the step ends (scope gone). That second write
  // must keep the move ids the first one captured, or the Stride counts twice again (2.5.10 live).
  await recordTrackedExecution(trackedActionContext(context, { combat, messages: [] }),
    { instanceId: "skink-stride", actionCost: 1, action: { slug: "stride", requiresDestination: true } },
    { status: "done", patch: { execution: { revert: { ops: [{ kind: "movement", movementId: "requested-id" }] } } } });
  assert.equal(trackedActionContext(context, { combat, messages: [] }).actionsSpent.total, spentBeforeStride + 1,
    "recording the Stride again after it ends still costs one action");
  combatant.token.movementHistory.push({ movementId: "dragged-later", cost: 10, action: "walk" });
  assert.equal(trackedActionContext(context, { combat, messages: [] }).actionsSpent.total, spentBeforeStride + 2,
    "a later move by hand still counts");
  delete combatant.token;
  actor.itemTypes.condition = [condition("quickened")];
  globalThis.game.user = { id: "player", isGM: false };
  const pendingView = actionTrackerView(trackedActionContext(context));
  assert.equal(pendingView.quickenedPending, true, "non-GM viewers see pending quickened without GM flag writes");
  assert.equal(pendingView.canSpendQuickened, false);
  const nextTurn = { round: 3, turn: 0 };
  // Turn changes are written by the GM (a player's are forwarded there; see turn-controls.js).
  const viewer = globalThis.game.user;
  globalThis.game.user = { id: "gm", isGM: true };
  callbacks.get("preUpdateCombat")[0](combat, nextTurn);
  globalThis.game.user = viewer;
  combat.round = 3;
  combat.flags["pf2e-combater"].actionTurn = nextTurn["flags.pf2e-combater.actionTurn"];
  const nextTurnContext = trackedActionContext(context);
  assert.equal(actionTrackerView(nextTurnContext).quickenedPending, false, "next turn converts pending quickened to the normal counter");
  assert.equal(actionTrackerView(nextTurnContext).quickenedLeft, 1);
  assert.equal(actionBudget(nextTurnContext).totalActions, 4);

  // A HUD-applied condition has no source restrictions: the GM configures it once.
  globalThis.game.user = { id: "gm", isGM: true };
  actor.itemTypes.effect = [];
  const manualCondition = { ...condition("quickened"), id: "manual-quickened", flags: {} };
  actor.itemTypes.condition = [manualCondition];
  actor.updateEmbeddedDocuments = async (type, changes) => {
    assert.equal(type, "Item");
    for (const patch of changes) {
      const item = actor.itemTypes.condition.find((entry) => entry.id === patch._id);
      for (const [path, value] of Object.entries(patch)) if (path !== "_id") assignPath(item, path, value);
    }
  };
  combat.flags["pf2e-combater"].actionTurn = createTurnSnapshot(combat, { key: "manual-quickened-turn" });
  let manualContext = trackedActionContext(context);
  assert.equal(actionTrackerView(manualContext).quickenedNeedsConfiguration, true, "unknown restrictions are visible instead of silently skipping the extra action");
  assert.equal(actionTrackerView(manualContext).canConfigureQuickened, true);
  const supportCandidates = [
    { id: "demoralize", slug: "demoralize", source: "skill", score: 109 },
    { id: "seek", slug: "seek", source: "action", score: 96 },
    { id: "recall-knowledge", slug: "recall-knowledge", source: "skill", score: 66 },
    { id: "strike", slug: "strike", source: "strike", score: 55 },
  ].map((candidate) => ({ ...candidate, name: candidate.id, actionCost: 1, confidence: "high" }));
  const supportPlans = () => buildTurnPlans({ ...fighterContext, ...trackedActionContext(context) }, supportCandidates);
  assert.equal(supportPlans()[0].totalCost, 3, "unknown quickened does not pay for arbitrary support actions");
  let configureClick;
  let dialogCount = 0;
  let refreshed = false;
  globalThis.foundry = {
    utils: { escapeHTML: (value) => value },
    applications: { api: { DialogV2: { prompt: async () => { dialogCount += 1; return " Strike , Stride "; } } } },
  };
  activateActionTrackerBindings({ _context: manualContext, refresh: async () => { refreshed = true; } }, {
    querySelectorAll: (selector) => (selector === "[data-quickened-allowance]"
      ? [{ addEventListener: (_event, callback) => { configureClick = callback; } }] : []),
  });
  await configureClick();
  assert.equal(dialogCount, 1);
  assert.equal(refreshed, true, "saving GM restrictions refreshes Auto-fill preparation");
  assert.deepEqual(manualCondition.flags["pf2e-combater"]?.quickenedAllowed, ["strike", "stride"], "GM restriction is saved on this condition instance");
  assert.equal(supportPlans()[0].totalCost, 4, "configured quickened fills the support plan with a legal fourth action");
  assert.ok(supportPlans()[0].steps.some((entry) => entry.slug === "strike"));
  combat.round += 1;
  combat.flags["pf2e-combater"].actionTurn = createTurnSnapshot(combat, { key: "manual-quickened-next-turn" });
  manualContext = trackedActionContext(context);
  assert.deepEqual(manualContext.quickenedAllowed, ["strike", "stride"], "restriction survives subsequent turns while the condition remains");
  assert.equal(supportPlans()[0].totalCost, 4);
  assert.equal(actionTrackerView(manualContext).quickenedNeedsConfiguration, false);
  actor.isOwner = true;
  globalThis.game.user = { id: "player", isGM: false };
  assert.equal(actionTrackerView(manualContext).canConfigureQuickened, false);
  await configureClick();
  assert.equal(dialogCount, 1, "player clicks cannot open GM configuration");
  await setQuickenedAllowance(manualContext, ["seek"]);
  assert.deepEqual(trackedActionContext(context).quickenedAllowed, ["strike", "stride"], "players may track spending but cannot redefine restrictions");
  globalThis.game.user = { id: "gm", isGM: true };
  actor.itemTypes.condition = [{ ...condition("quickened"), id: "new-quickened", flags: {} }];
  combat.round += 1;
  combat.flags["pf2e-combater"].actionTurn = createTurnSnapshot(combat);
  assert.deepEqual(trackedActionContext(context).quickenedAllowed, [], "a different Quickened application does not inherit old restrictions");
  actor.itemTypes.effect = [{ slug: "spell-effect-haste", isExpired: true }];
  assert.deepEqual(createTurnSnapshot(combat).quickenedAllowed, [], "expired Haste does not grant restrictions");
  actor.itemTypes.effect = [{ slug: "spell-effect-haste", isExpired: false }];
  assert.deepEqual(trackedActionContext(context).quickenedAllowed, ["strike", "stride"], "recognizing an active Haste effect fills in missing restrictions immediately");
  assert.equal(supportPlans()[0].totalCost, 4);
  await setQuickenedAllowance(trackedActionContext(context), [" Recall Knowledge ", "recall-knowledge"]);
  const customContext = trackedActionContext(context);
  assert.deepEqual(customContext.quickenedAllowed, ["recall-knowledge"], "GM can enter multi-word action names");
  const customPlans = buildTurnPlans({ ...fighterContext, ...customContext, actionsSpent: { normal: 3 } }, supportCandidates);
  assert.equal(customPlans[0].totalCost, 1);
  assert.equal(customPlans[0].steps[0].slug, "recall-knowledge", "a custom Quickened restriction can fund only the GM's permitted action");
} finally {
  globalThis.game = globals.game;
  globalThis.Hooks = globals.Hooks;
  globalThis.foundry = globals.foundry;
}
console.log("action tracker tests passed");

// Can't react: blocking conditions and spell effects (matched by slug or name) strike out the reaction.
{
  const { reactionBlock } = await import("../../rules/reaction-block.js");
  const { reactiveStrikeKnown } = await import("../scoring/rk-warnings.js");
  const blocked = (conditions = [], effects = []) => reactionBlock({ itemTypes: { condition: conditions, effect: effects } });
  assert.equal(blocked(), null, "nothing blocks a plain creature's reaction");
  assert.equal(blocked([{ slug: "paralyzed", name: "Paralyzed" }])?.slug, "paralyzed");
  assert.equal(blocked([{ slug: "unconscious", active: false }]), null, "an inactive condition does not block");
  assert.equal(blocked([], [{ name: "Spell Effect: Laughing Fit" }])?.name, "Spell Effect: Laughing Fit", "a GM-made effect is matched by name");
  assert.equal(blocked([], [{ slug: "spell-effect-faerie-dust-failure", name: "Faerie Dust" }])?.slug, "spell-effect-faerie-dust-failure");
  assert.equal(blocked([], [{ name: "Spell Effect: Hideous Laughter", isExpired: true }]), null, "an expired effect does not block");
  assert.equal(blocked([{ slug: "frightened" }], [{ name: "Spell Effect: Bless" }]), null);

  // The caster only carries a marker for sustaining the spell; the target's effect is what stops reactions.
  const { buildAreaTimerEffectData, buildSustainedSpellEffectData } = await import("../area/duration.js");
  const applause = { name: "Roaring Applause", slug: "roaring-applause" };
  const oneMinute = { value: 1, unit: "minutes", sustained: true };
  const ownMarker = buildSustainedSpellEffectData({ action: applause, duration: oneMinute });
  const reminderMarker = { name: "Sustaining: Roaring Applause", slug: "sustaining-effect-roaring-applause", system: { duration: { sustained: true } } };
  const areaTimer = buildAreaTimerEffectData({ action: { name: "Phantasmagoria" }, regionId: "r1", duration: oneMinute });
  const extempore = { name: "Effect: Roaring Applause", slug: "temporary-effect-roaring-applause", system: { duration: { sustained: true } } };
  assert.equal(blocked([], [ownMarker]), null, "Combater's sustain marker leaves the caster's reaction");
  assert.equal(blocked([], [reminderMarker]), null, "so does PF2e Sustain Reminder's");
  assert.equal(blocked([], [{ name: "Sustaining: Roaring Applause" }]), null, "with or without its slug");
  assert.equal(blocked([], [areaTimer]), null, "and the caster's timer for an area spell");
  assert.equal(blocked([], [extempore])?.name, "Effect: Roaring Applause", "an Extempore Effect on the target still blocks, sustained or not");
  assert.equal(blocked([], [ownMarker, extempore])?.name, "Effect: Roaring Applause", "a caster who is also a target is blocked");
  const reactingActor = { ...actor, itemTypes: { condition: [], effect: [{ name: "Spell Effect: Laughing Fit" }] } };
  const view = actionTrackerView(trackedActionContext({ ...context, combatant: { ...combatant, actor: reactingActor } }, { combat, messages: [] }));
  assert.equal(view.reaction.blocked, true, "the tracker glyph shows the reaction as blocked");
  assert.equal(view.reaction.label, "Can't use reactions (Spell Effect: Laughing Fit)");
  const gm = { isGM: true };
  assert.equal(reactiveStrikeKnown(gm, { reactiveStrike: true }), true);
  assert.equal(reactiveStrikeKnown(gm, { reactiveStrike: true, reactionBlocked: true }), false, "an enemy that can't react provokes nothing");
}
