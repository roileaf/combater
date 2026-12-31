import assert from "node:assert/strict";
import { SETTINGS } from "../../settings.js";
import { setSocket } from "../../socket.js";
import { chatActionEntry, trackedActionContext } from "../../state/action-tracker.js";

// api.turn.recallOffer / recall: Recall Knowledge run by Combater for another HUD (PF2e Docker), and
// the panel step that shares its flow.
const HERO = "Actor.hero";
const OGRE_TOKEN = "Scene.s.Token.ogre";
const OGRE_ACTOR = `${OGRE_TOKEN}.Actor.ogre`;
const HERO_SYNTHETIC = "Scene.s.Token.hero.Actor.hero";
const NO_GM = "Recall Knowledge requires an active GM.";
const WAITING = "Roll sent. Waiting for the GM to adjudicate Recall Knowledge.";

const globals = ["game", "ui", "Hooks", "foundry", "fromUuid", "fromUuidSync", "Roll", "ChatMessage", "getDocumentClass"];
const previous = Object.fromEntries(globals.map((name) => [name, globalThis[name]]));
// Combater's windows extend ApplicationV2 at import time.
globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => class extends Base {} } } };
const { createTurnApi } = await import("../../api/turn.js");
const { resolvePanelRecallKnowledge } = await import("../../ui/panel/execution-workflow.js");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function setup({ isGM = false, activeGM = true, system = "pf2e", settings = {}, owner = true, targetType = "npc", attempts = null, answer = "weaknesses", nameVisibility = false } = {}) {
  const log = { notices: [], dialogs: [], requests: [], messages: [], writes: [], hooks: [] };
  const ruling = deferred();
  const user = { id: "me", isGM };
  const actorNamed = (uuid) => ({
    documentName: "Actor", id: "hero", uuid, name: "Hero", type: "character", flags: {}, itemTypes: {}, items: [],
    testUserPermission: () => owner,
    getStatistic: (slug) => (slug === "religion" ? { label: "Religion", mod: 9, rank: 1 } : null),
    getFlag: (_module, flag) => (flag === "recallKnowledgeAttempts" && attempts ? { [OGRE_ACTOR]: attempts } : undefined),
    setFlag: async (...args) => { log.writes.push(args); },
    update: async (...args) => { log.writes.push(args); },
  });
  const hero = actorNamed(HERO);
  const ogre = { documentName: "Actor", id: "ogre", uuid: OGRE_ACTOR, name: "Ogre", type: targetType, flags: {}, getFlag: () => undefined };
  const ogreToken = { documentName: "Token", id: "ogre", uuid: OGRE_TOKEN, name: "Ogre Boss", actor: ogre, playersCanSeeName: !nameVisibility };
  const documents = { [HERO]: hero, [HERO_SYNTHETIC]: actorNamed(HERO_SYNTHETIC), [OGRE_TOKEN]: ogreToken, [OGRE_ACTOR]: ogre, "Compendium.x.y.Actor.z": { _id: "z", name: "An index entry" } };
  globalThis.fromUuidSync = (uuid) => {
    if (uuid === "Compendium.x.y.Actor.z.Item.i") throw new Error("cannot be retrieved synchronously");
    return documents[uuid] ?? null;
  };
  globalThis.fromUuid = async (uuid) => documents[uuid] ?? null;
  const notify = (level) => (text) => { log.notices.push([level, text]); };
  globalThis.ui = { notifications: { info: notify("info"), warn: notify("warn"), error: notify("error") } };
  globalThis.Hooks = { on: () => {}, callAll: (name) => { log.hooks.push(name); } };
  globalThis.game = {
    system: { id: system }, user, users: { activeGM: activeGM ? { id: "gm" } : null, get: () => user },
    i18n: { localize: (key) => key }, settings: { get: (_module, key) => settings[key] },
    messages: { get: (id) => log.messages.find((message) => message.id === id) ?? null },
    pf2e: { settings: { tokens: { nameVisibility } } },
    combat: null,
  };
  globalThis.foundry = { applications: { api: { DialogV2: { wait: async (options) => {
    log.dialogs.push(options);
    return typeof answer === "function" ? answer(options) : answer;
  } } } } };
  globalThis.Roll = class { async evaluate() { return Object.assign(this, { total: 12, dice: [{ total: 12, results: [{ result: 12 }] }] }); } };
  globalThis.ChatMessage = class {
    static getWhisperRecipients() { return [{ id: "gm" }]; }
    static getSpeaker({ actor }) { return { actor: actor.id }; }
    static async create(data) {
      const message = { id: `m${log.messages.length}`, documentName: "ChatMessage", author: user, ...data };
      log.messages.push(message);
      return message;
    }
  };
  globalThis.getDocumentClass = () => globalThis.ChatMessage;
  setSocket({ executeAsGM: (name, args) => { log.requests.push([name, args]); return ruling.promise; } });
  return { api: createTurnApi(), log, ruling, hero, ogre, ogreToken };
}

try {
  // The panel step: waits for the GM with its "awaiting GM" state on, then records the step.
  {
    const { log, ruling, hero, ogre, ogreToken } = setup();
    const saved = [];
    const step = { instanceId: "s1", targetTokenIds: ["ogre"], targetSelection: "manual" };
    const token = { id: "ogre", name: "Ogre Boss", actor: ogre, document: ogreToken };
    globalThis.game.user.targets = new Set([token]);
    const panel = {
      _context: { actor: { document: hero } }, _awaitingGm: new Set(), _contextForDraftStep: () => null, _findActiveStep: () => step,
      _persistActiveDraftStep: async (next) => { saved.push(next); }, render: async () => {}, refresh: async () => {},
    };
    const running = resolvePanelRecallKnowledge(panel, step, { slug: "recall-knowledge" });
    await settle();
    assert.deepEqual([...panel._awaitingGm], ["s1"], "the step shows it waits for the GM");
    assert.deepEqual(saved, [], "and is not done before the ruling");
    assert.deepEqual(log.requests[0][1], { actorUuid: HERO, actorName: "Hero", targetActorUuid: OGRE_ACTOR, targetTokenUuid: "Scene.s.Token.ogre", targetName: "Ogre", question: "weaknesses", messageId: "m0" });
    ruling.resolve({ completed: true, revealed: 2 });
    await running;
    assert.deepEqual([...panel._awaitingGm], []);
    assert.equal(saved[0].execution.status, "done");
    assert.deepEqual(log.notices, [["info", WAITING], ["info", "GM added 2 Recall Knowledge fact(s) to Intel."]]);
  }
  {
    const { log, hero, ogre } = setup({ activeGM: false });
    globalThis.game.user.targets = new Set([{ id: "ogre", actor: ogre }]);
    await resolvePanelRecallKnowledge({ _context: { actor: { document: hero } }, _contextForDraftStep: () => null }, { instanceId: "s1", targetTokenIds: ["ogre"], targetSelection: "manual" }, {});
    assert.deepEqual([log.notices, log.dialogs.length], [[["warn", NO_GM]], 0], "the panel asks nothing without a GM");
  }

  // recallOffer
  {
    const { api, log } = setup({ attempts: { attempts: 2, blocked: false } });
    assert.deepEqual(api.recallOffer(HERO, OGRE_TOKEN), { blocked: false, attempts: 2, hint: "" });
    assert.deepEqual(api.recallOffer(HERO_SYNTHETIC, OGRE_TOKEN), { blocked: false, attempts: 2, hint: "" }, "an unlinked token's actor");
    assert.equal(api.recallOffer("Actor.gone", OGRE_TOKEN), null);
    assert.equal(api.recallOffer(HERO, "Scene.s.Token.gone"), null);
    assert.equal(api.recallOffer(undefined, undefined), null);
    assert.equal(api.recallOffer("Compendium.x.y.Actor.z.Item.i", OGRE_TOKEN), null, "a document that can't be read now");
    assert.deepEqual([log.notices, log.dialogs, log.writes, log.hooks], [[], [], [], []], "no side effects");
  }
  // A failure is the GM's to tell: the offer, the question and the notices are those after a success.
  {
    const after = async (attempts) => {
      const { api, log } = setup({ attempts });
      const offer = api.recallOffer(HERO, OGRE_TOKEN);
      return { offer, rolled: await api.recall(HERO, OGRE_TOKEN), notices: log.notices, asked: log.dialogs.map(({ content }) => content), requests: log.requests };
    };
    const failed = await after({ attempts: 1, blocked: true, lastOutcome: "failure" });
    assert.deepEqual(failed, await after({ attempts: 1, blocked: false, lastOutcome: "success" }));
    assert.deepEqual([failed.offer, failed.rolled], [{ blocked: false, attempts: 1, hint: "" }, true]);
  }
  // Combater disabled for players keeps Intel and Recall Knowledge: some tables use it only for that.
  assert.deepEqual(setup({ settings: { [SETTINGS.disableForPlayers]: true } }).api.recallOffer(HERO, OGRE_TOKEN), { blocked: false, attempts: 0, hint: "" });
  assert.equal(setup({ isGM: true, owner: false }).api.recallOffer("Compendium.x.y.Actor.z", OGRE_TOKEN), null, "a compendium index entry is no actor");
  for (const [why, options] of Object.entries({
    "D&D 5e": { system: "dnd5e" },
    "intel switched off": { settings: { [SETTINGS.componentIntel]: false } },
    "someone else's actor": { owner: false },
    "not an NPC": { targetType: "character" },
  })) {
    const { api, log } = setup(options);
    assert.equal(api.recallOffer(HERO, OGRE_TOKEN), null, why);
    assert.equal(await api.recall(HERO, OGRE_TOKEN), false, why);
    assert.deepEqual([log.dialogs, log.messages], [[], []], why);
  }

  // recall, as a player
  {
    const { api, log, ruling } = setup({ attempts: { attempts: 1, blocked: false } });
    assert.equal(await api.recall(HERO, OGRE_TOKEN), true, "resolves with the roll posted, before the GM ruled");
    assert.equal(log.messages.length, 1);
    assert.match(log.dialogs[0].content, /Ogre Boss[\s\S]*Attempt 2/);
    assert.deepEqual(log.requests, [["resolveRecallKnowledge", { actorUuid: HERO, actorName: "Hero", targetActorUuid: OGRE_ACTOR, targetTokenUuid: "Scene.s.Token.ogre", targetName: "Ogre", question: "weaknesses", messageId: "m0" }]]);
    assert.deepEqual(log.notices, [["info", WAITING]]);
    ruling.resolve({ completed: true, revealed: 1 });
    await settle();
    assert.deepEqual(log.notices.at(-1), ["info", "GM added 1 Recall Knowledge fact(s) to Intel."]);
    assert.deepEqual(log.hooks, ["pf2e-combater.turnStateChanged"], "the offer may have changed");
    assert.deepEqual(log.writes, [], "Combater spends nothing itself");
  }
  {
    const { api, log, ruling } = setup();
    assert.equal(await api.recall(HERO, OGRE_TOKEN), true);
    ruling.resolve({ completed: false, reason: "GM did not select a Recall Knowledge outcome." });
    await settle();
    assert.deepEqual(log.notices.at(-1), ["warn", "GM did not select a Recall Knowledge outcome."]);
  }
  {
    const { api, log } = setup({ nameVisibility: true });
    await api.recall(HERO, OGRE_TOKEN);
    assert.doesNotMatch(log.dialogs[0].content, /Ogre/, "a hidden name stays hidden");
  }

  // Nothing rolled: false
  for (const [why, options, notice] of [
    ["the question was closed", { answer: "cancel" }, []],
    ["no GM", { activeGM: false }, [["warn", NO_GM]]],
  ]) {
    const { api, log } = setup(options);
    assert.equal(await api.recall(HERO, OGRE_TOKEN), false, why);
    assert.deepEqual([log.notices, log.messages, log.requests], [notice, [], []], why);
  }
  {
    const { api, log } = setup();
    globalThis.Roll = null;
    assert.equal(await api.recall(HERO, OGRE_TOKEN), false);
    assert.deepEqual([log.notices, log.requests], [[["warn", "Foundry Recall Knowledge roll is unavailable."]], []]);
  }

  const previousError = console.error;
  console.error = () => {};
  try {
    {
      const { api, log } = setup();
      globalThis.ChatMessage.create = async () => { throw new Error("no permission"); };
      assert.equal(await api.recall(HERO, OGRE_TOKEN), false, "a card that could not be posted");
      assert.deepEqual([log.notices.map(([level]) => level), log.requests], [["error"], []]);
    }
    {
      const { api, log } = setup();
      globalThis.ChatMessage.create = async () => undefined;
      assert.equal(await api.recall(HERO, OGRE_TOKEN), false, "a card another module kept from being posted");
      assert.deepEqual([log.notices.map(([level]) => level), log.requests], [["warn"], []]);
    }
    {
      // A GM rules locally; the ruling breaking must not become an unhandled rejection.
      const { api, log } = setup({ isGM: true });
      globalThis.fromUuid = async () => { throw new Error("broken"); };
      assert.equal(await api.recall(HERO, OGRE_TOKEN), true);
      await settle();
      assert.deepEqual(log.notices.map(([level]) => level), ["error"]);
      assert.deepEqual(log.requests, [], "the GM asks nobody");
    }
  } finally {
    console.error = previousError;
  }

  // A double click
  {
    const answer = deferred();
    const { api, log } = setup({ answer: () => answer.promise });
    const first = api.recall(HERO, OGRE_TOKEN);
    assert.equal(await api.recall(HERO, OGRE_TOKEN), false);
    answer.resolve("weaknesses");
    assert.equal(await first, true);
    assert.equal(log.dialogs.length, 1, "one question");
    assert.equal(await api.recall(HERO, OGRE_TOKEN), true, "and it can be asked again afterwards");
  }

  // The roll's card costs nothing in Combater's own count, in the running turn: the caller spends the action.
  {
    const { api, log, hero } = setup();
    await api.recall(HERO, OGRE_TOKEN);
    const combatant = { id: "c1", tokenId: "hero", actorId: "hero", actor: hero };
    const pool = { totalActions: 3, normalActions: 3, quickenedActions: 0 };
    const combat = { id: "k", started: true, round: 1, turn: 0, turns: [combatant], combatant, flags: { "pf2e-combater": { actionTurn: { key: "t1", round: 1, turn: 0, combatantId: "c1", actorId: "hero", tokenId: "hero", pool } } } };
    assert.equal(chatActionEntry(log.messages[0], combat), null, "no action cost is read from it");
    globalThis.game.combat = combat;
    const tracked = trackedActionContext({ combat, combatant, actor: { document: hero } }, { combat, messages: log.messages });
    assert.equal(tracked.actionsSpent.total, 0);
  }
  // showIntel opens nothing about a creature the player has learned nothing about, nor under D&D 5e.
  {
    const { api, ogreToken } = setup({ settings: { intelEnabled: true } });
    assert.equal(await api.showIntel(ogreToken), false);
    assert.equal(await setup({ system: "dnd5e" }).api.showIntel(ogreToken), false);
  }
  // The Intel editor is the GM's, for NPCs, while Intel is on.
  {
    const can = (options) => { const { api, ogreToken } = setup({ isGM: true, ...options }); return api.canEditIntel(ogreToken.actor); };
    assert.equal(can({}), true);
    assert.equal(can({ isGM: false }), false, "a player");
    assert.equal(can({ targetType: "character" }), false, "not an NPC");
    assert.equal(can({ system: "dnd5e" }), false);
    assert.equal(can({ settings: { [SETTINGS.componentIntel]: false } }), false, "Intel switched off");
    assert.equal(setup({ isGM: true }).api.canEditIntel(null), false);
    const { api, ogreToken } = setup();
    assert.equal(await api.editIntel(ogreToken.actor), false, "opens nothing for a player");
  }
} finally {
  setSocket(null);
  for (const name of globals) globalThis[name] = previous[name];
}

console.log("Recall Knowledge API tests passed.");
