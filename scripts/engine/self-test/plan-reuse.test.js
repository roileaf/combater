import assert from "node:assert/strict";

// Asking what the planned steps offer keeps the plans already worked out: only Auto-fill, another
// plan, or a step being used plans the turn again. Planning every plan cost about 90 ms per question.
const globals = ["game", "canvas", "foundry", "localStorage"];
const previous = Object.fromEntries(globals.map((name) => [name, globalThis[name]]));
globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => class extends Base {} } } };
const { createTurnApi } = await import("../../api/turn.js");
const { preparePanelContext } = await import("../../ui/panel/context-workflow.js");

function actor(id, type = "character") {
  return { id, uuid: `Actor.${id}`, name: id, type, isOwner: id === "monk", items: [], flags: {},
    testUserPermission: () => id === "monk",
    itemTypes: { action: [], feat: [], feature: [], weapon: [], consumable: [], spell: [], condition: [], effect: [] },
    system: { attributes: { hp: { value: 40, max: 40 }, speed: { value: 25 }, reach: { base: 5, manipulate: 5 }, ac: { value: 20 } }, traits: { value: [], size: { value: "med" } }, actions: [] },
  };
}
function token(document, x, disposition) {
  const entry = { id: document.id, name: document.name, actor: document, center: { x: x + 50, y: 50 }, w: 100, h: 100, setTarget() {},
    document: { id: document.id, uuid: `Scene.scene.Token.${document.id}`, actor: document, disposition, x, y: 0, width: 1, height: 1 },
  };
  entry.document.object = entry;
  return entry;
}

try {
  const storage = new Map();
  globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  const monk = actor("monk");
  const fist = { id: "fist", uuid: "Actor.monk.Item.fist", type: "weapon", name: "Fist",
    system: { slug: "fist", category: "unarmed", traits: { value: ["unarmed", "agile", "finesse"] }, damage: { dice: 1, die: "d6", modifier: 4, damageType: "bludgeoning" } } };
  monk.items = [fist];
  monk.itemTypes.weapon = [fist];
  monk.system.actions = [{ slug: "fist", label: "Fist", name: "Fist", type: "strike", visible: true, ready: true, canAttack: true,
    item: fist, totalModifier: 11, variants: [0, 1, 2].map(() => ({ roll: async () => null })) }];
  const selected = token(monk, 100, 1);
  const enemy = token(actor("horse", "npc"), 200, -1);
  const combatant = { id: "monk-turn", actor: monk, tokenId: selected.id, token: selected.document, initiative: 20, flags: {} };
  const other = { id: "horse-turn", actor: enemy.actor, tokenId: enemy.id, token: enemy.document, initiative: 10, flags: {} };
  const combat = { id: "combat", started: true, round: 1, turn: 0, combatant, combatants: [combatant, other], turns: [combatant, other], flags: {} };
  const user = { id: "player", isGM: false, active: true, targets: new Set([enemy]) };
  globalThis.game = { user, users: { activeGM: null, get: () => user }, system: { id: "pf2e" }, combat, messages: [],
    modules: { get: () => null }, i18n: { localize: (key) => key }, settings: { get: () => undefined } };
  globalThis.canvas = { scene: { id: "scene", grid: { distance: 5, size: 100 } },
    grid: { size: 100, measurePath: ([from, to]) => ({ distance: Math.hypot(to.x - from.x, to.y - from.y) / 20 }) },
    tokens: { controlled: [selected], placeables: [selected, enemy] },
  };

  // The panel keeps its plans when asked to, and plans again otherwise.
  const panel = {
    _browser: null, _selectedCombatant: combatant, refreshSource: "api", activeTab: "one", searchQuery: "",
    _activeAutoFillPlans() { return this._autoFillPlans ?? []; }, _activePinnedPlanId: () => null,
    _actorForMovement: (ctx) => ctx.actor.document,
  };
  preparePanelContext(panel);
  const plans = panel._autoFillPlans;
  const targetKey = panel._autoFillTargetKey;
  assert.ok(plans.length > 0, "the turn has plans");

  user.targets = new Set();
  panel._autoFillPreparationCache = null;
  panel._keptAutoFillPlans = { plans, targetKey };
  preparePanelContext(panel);
  assert.equal(panel._autoFillPlans, plans, "kept plans are reused, not worked out again");
  assert.equal(panel._autoFillTargetKey, targetKey, "they still name the targets they were made for, so Auto-fill plans again");
  assert.equal(panel._keptAutoFillPlans, null, "kept for one refresh only");

  panel._autoFillPreparationCache = null;
  preparePanelContext(panel);
  assert.notEqual(panel._autoFillPlans, plans, "an ordinary refresh plans again");

  // The panel behind a HUD redraws at once: what it keeps is for that redraw, never left for the next one. It
  // was, and Auto-fill brought back Strikes at foes that had died since.
  const { HeadlessCombaterPanel } = await import("../../ui/CombaterPanel.js");
  const hidden = Object.create(HeadlessCombaterPanel.prototype);
  const seen = [];
  hidden.render = async () => { seen.push(hidden._keptAutoFillPlans?.plans ?? null); hidden._keptAutoFillPlans = null; };
  hidden._autoFillPreparationCache = { autoFillPlans: plans };
  await hidden.refreshKeepingPlans("api");
  assert.equal(hidden._keptAutoFillPlans, null);
  await hidden.refresh("api");
  assert.deepEqual(seen, [plans, null], "the question keeps the plans, the refresh after it doesn't");

  // The API: planDetails keeps the plans; using a step plans again.
  combat.combatants = new Map([[combatant.id, combatant], [other.id, other]]);
  globalThis.game.user = { ...user, isGM: true };
  globalThis.game.users.activeGM = globalThis.game.user;
  const calls = [];
  const spare = {
    _context: { combatant }, _headlessView: null, _viewContext: () => ({}), _findDraftStep: () => null,
    refresh: async (source) => { calls.push(["refresh", source]); },
    refreshKeepingPlans: async (source) => { calls.push(["keep", source]); },
  };
  const api = createTurnApi({ createPanel: () => spare });
  await api.planDetails("monk-turn");
  assert.deepEqual(calls, [["keep", "api"]], "planDetails reuses the plans");
  calls.length = 0;
  await api.runStep("monk-turn", "missing");
  assert.deepEqual(calls, [["refresh", "api"]], "using a step plans again");
} finally {
  for (const name of globals) globalThis[name] = previous[name];
}

console.log("Plan reuse tests passed.");
