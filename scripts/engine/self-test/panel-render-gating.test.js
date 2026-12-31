import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  changeOnlyTouchesForeignFlags,
  createFrameCoalescer,
  nextAnimationFrame,
  panelRefreshDeferred,
} from "../../state/panel-refresh-gate.js";
import { captureUpcomingTurns, activateUpcomingTurnBindings, registerUpcomingTurnHooks } from "../../ui/panel/upcoming-turns.js";

assert.equal(changeOnlyTouchesForeignFlags({ flags: { "pf2e-visioner": { visibility: {} } } }), true,
  "another module's flag bookkeeping is not a plan change");
assert.equal(changeOnlyTouchesForeignFlags({ _id: "a", _stats: {}, flags: { "pf2e-visioner": {} } }), true,
  "document bookkeeping keys do not make a foreign flag write relevant");
assert.equal(changeOnlyTouchesForeignFlags({ "flags.pf2e-visioner.visibility": {} }), true,
  "dotted foreign flag keys are foreign too");
assert.equal(changeOnlyTouchesForeignFlags({ flags: { "-=pf2e-visioner": null } }), true,
  "removing a foreign flag scope is foreign");
assert.equal(changeOnlyTouchesForeignFlags({ flags: { "pf2e-combater": { intelLedger: {} } } }), false,
  "Combater's own flags still refresh the panel");
assert.equal(changeOnlyTouchesForeignFlags({ flags: { pf2e: { rollOptions: {} } } }), false,
  "system flags still refresh the panel");
assert.equal(changeOnlyTouchesForeignFlags({ flags: { "pf2e-summons-assistant": {} } }), false,
  "flags of integrated modules still refresh the panel");
assert.equal(changeOnlyTouchesForeignFlags({ flags: { "pf2e-visioner": {} }, system: { hp: 3 } }), false,
  "a real data change next to a foreign flag still refreshes");
assert.equal(changeOnlyTouchesForeignFlags({ flags: {} }), false, "an empty flags object is not skipped");
assert.equal(changeOnlyTouchesForeignFlags({ _stats: {} }), false, "bookkeeping-only changes keep the old behavior");
assert.equal(changeOnlyTouchesForeignFlags(null), false, "create/delete hooks without a diff are never skipped");

assert.equal(panelRefreshDeferred({ minimized: true }), true, "a minimized panel defers background refreshes");
assert.equal(panelRefreshDeferred({ minimized: false }), false);
assert.equal(panelRefreshDeferred(null), false);

{
  const frames = [];
  const host = {
    requestAnimationFrame: (callback) => frames.push(callback),
    setTimeout: () => {},
  };
  let resolved = false;
  const frame = nextAnimationFrame(host).then(() => { resolved = true; });
  await Promise.resolve();
  assert.equal(resolved, false, "the frame promise waits for the animation frame");
  frames[0]();
  await frame;
  assert.equal(resolved, true);

  const timers = [];
  const hidden = { requestAnimationFrame: () => {}, setTimeout: (callback, delay) => timers.push({ callback, delay }) };
  const fallback = nextAnimationFrame(hidden);
  assert.equal(timers[0].delay, 50, "a background tab without frames still renders after a short fallback");
  timers[0].callback();
  await fallback;
}

{
  let release;
  const frame = () => new Promise((resolve) => { release = resolve; });
  const runs = [];
  const request = createFrameCoalescer((options) => { runs.push(options); return runs.length; }, { frame });
  const first = request({ background: true });
  const second = request({ background: true });
  const third = request({ background: true });
  assert.equal(first, second, "requests in one frame share a single render");
  assert.equal(second, third);
  release();
  assert.equal(await first, 1);
  assert.deepEqual(runs, [{ background: true }], "a burst of background refreshes renders once in the background");

  const mixed = request({ background: true });
  request({});
  release();
  await mixed;
  assert.deepEqual(runs.at(-1), { background: false }, "one foreground request makes the shared render a foreground one");

  const after = request({ background: true });
  release();
  await after;
  assert.equal(runs.length, 3, "a request after the frame schedules a new render");
  assert.deepEqual(runs.at(-1), { background: true }, "background state resets between frames");
}

function rectElement(dataset, rect, log) {
  return {
    dataset,
    isConnected: true,
    getBoundingClientRect() {
      log.push(`read:${dataset.upcomingCombatant ?? "track"}`);
      return rect;
    },
    animate() {
      log.push(`animate:${dataset.upcomingCombatant}`);
      return null;
    },
    addEventListener() {},
    querySelector: () => ({ textContent: dataset.upcomingCombatant }),
    cloneNode() { return this; },
  };
}

{
  const log = [];
  const cards = ["b", "c"].map((id, index) => rectElement(
    { upcomingCombatant: id, upcomingRound: "1" },
    { left: index * 50, top: 0, width: 40, height: 40 },
    log,
  ));
  const track = rectElement({ combatId: "fight", turnKey: "1:0:a" }, { left: 0, top: 0, width: 200, height: 40 }, log);
  track.querySelectorAll = () => cards;
  const element = { querySelector: () => track };

  assert.equal(captureUpcomingTurns(element, { visible: true, combatId: "fight", turnKey: "1:0:a" }), null,
    "an unchanged turn skips measuring the carousel before render");
  assert.equal(captureUpcomingTurns(element, { visible: false, entries: [] }), null,
    "a hidden carousel is not measured");
  assert.equal(captureUpcomingTurns(element, { visible: true, combatId: "other", turnKey: "1:1:b" }), null,
    "a different encounter does not slide, so it is not measured");
  assert.equal(captureUpcomingTurns(element, undefined), null, "no upcoming view means no slide");
  assert.deepEqual(log, [], "skipped captures never force a layout");

  const captured = captureUpcomingTurns(element, { visible: true, combatId: "fight", turnKey: "1:1:b" });
  assert.equal(captured.entries.length, 2, "a turn change measures the carousel for the slide");

  log.length = 0;
  track.dataset.turnKey = "1:1:b";
  const panel = { _upcomingBeforeRender: captured, expanded: true };
  const previousMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: false });
  try {
    activateUpcomingTurnBindings(panel, element);
  } finally {
    globalThis.matchMedia = previousMatchMedia;
  }
  const firstAnimation = log.findIndex((entry) => entry.startsWith("animate:"));
  const lastRead = log.findLastIndex((entry) => entry.startsWith("read:"));
  assert.ok(firstAnimation > lastRead, `every layout read happens before the first animation: ${log.join(", ")}`);
}

{
  const previousHooks = globalThis.Hooks;
  const previousGame = globalThis.game;
  const handlers = new Map();
  const refreshes = [];
  const actor = { id: "actor-a" };
  try {
    globalThis.Hooks = { on: (event, fn) => handlers.set(event, fn) };
    globalThis.game = { combat: { id: "fight", started: true, turns: [{ id: "a", actor }] } };
    registerUpcomingTurnHooks((reason) => refreshes.push(reason));
    handlers.get("updateActor")(actor, { flags: { "pf2e-visioner": { visibility: {} } } });
    assert.equal(refreshes.length, 0, "another module's flag bookkeeping does not refresh the upcoming-turns preview");
    handlers.get("updateActor")(actor, { flags: { "pf2e-combater": { actionReceipts: {}, sharedDraftPlans: {} } } });
    assert.equal(refreshes.length, 0, "Combater's own step bookkeeping on the actor does not refresh the preview");
    handlers.get("updateActor")(actor, { flags: { pf2e: { rollOptions: {} } } });
    handlers.get("updateActor")(actor, { img: "new.webp" });
    assert.deepEqual(refreshes, ["upcoming-turns", "upcoming-turns"], "system flags and portraits still refresh the preview");
    handlers.get("updateCombatant")({ parent: globalThis.game.combat }, { "flags.pf2e.roundOfLastTurn": 2 });
    assert.equal(refreshes.length, 2, "PF2e's per-turn combatant stamp does not refresh the preview");
    handlers.get("updateCombatant")({ parent: globalThis.game.combat }, { flags: { "pf2e-combater": { delayedTurn: {} } } });
    assert.equal(refreshes.length, 3, "a Delay on the combatant still refreshes the preview");
  } finally {
    globalThis.Hooks = previousHooks;
    globalThis.game = previousGame;
  }
}

class FakeApplication {
  constructor(options = {}) {
    this.options = options;
    this.renderCalls = [];
    this.replaceCalls = 0;
    this.rendered = false;
    this.minimized = false;
    this.maximizeCalls = 0;
  }

  async render(options) {
    this.renderCalls.push(options);
    this.rendered = true;
    return this;
  }

  async maximize() {
    this.maximizeCalls += 1;
    this.minimized = false;
  }

  _replaceHTML() {
    this.replaceCalls += 1;
  }

  _onRender() {}
}

const previous = { foundry: globalThis.foundry, game: globalThis.game, localStorage: globalThis.localStorage };
try {
  globalThis.foundry = {
    applications: { api: { ApplicationV2: FakeApplication, HandlebarsApplicationMixin: (Base) => Base } },
    utils: { randomID: () => "panel-test" },
  };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  globalThis.game = { user: { isGM: true }, settings: { get: () => undefined }, combat: null };
  const { openPanelForCurrentCombatant } = await import("../../ui/CombaterPanel.js");
  const panel = await openPanelForCurrentCombatant(null, "test");
  assert.equal(panel.renderCalls.length, 1, "opening renders once");

  // The opener knows the panel before its first draw ends, so nothing that happens meanwhile is lost.
  const originalRender = FakeApplication.prototype.render;
  try {
    let finishDraw;
    FakeApplication.prototype.render = async function (options) {
      await new Promise((resolve) => { finishDraw = resolve; });
      return originalRender.call(this, options);
    };
    let created = null;
    const opening = openPanelForCurrentCombatant(null, "test", { onCreate: (value) => { created = value; } });
    await Promise.resolve();
    assert.ok(created, "the panel is handed over while it is still being drawn");
    finishDraw();
    assert.equal(await opening, created);

    // A first draw that fails once the window is up keeps the panel tracked; one that never showed lets go.
    for (const shown of [true, false]) {
      FakeApplication.prototype.render = async function () {
        this.rendered = shown;
        throw new Error("draw failed");
      };
      const closed = [];
      await assert.rejects(openPanelForCurrentCombatant(null, "test", { onClose: (value) => closed.push(value) }), /draw failed/);
      assert.equal(closed.length, shown ? 0 : 1, shown ? "a visible panel stays tracked" : "a panel that never showed is dropped");
    }
  } finally {
    FakeApplication.prototype.render = originalRender;
  }

  await Promise.all([
    panel.refreshInBackground("actor-update"),
    panel.refreshInBackground("item-update"),
    panel.refreshInBackground("effect-update"),
  ]);
  assert.equal(panel.renderCalls.length, 2, "a burst of hook refreshes renders the panel once");
  assert.deepEqual(panel.renderCalls.at(-1), { force: false, combaterBackground: true },
    "background refreshes neither re-maximize nor pull the open panel to the front");
  assert.equal(panel.refreshSource, "effect-update", "the coalesced render uses the latest refresh source");

  await panel.refresh("button");
  assert.deepEqual(panel.renderCalls.at(-1), { force: true, combaterBackground: false },
    "user refreshes keep forcing the panel forward");

  panel.minimized = true;
  panel.deferRefresh("actor-update");
  assert.equal(panel.renderCalls.length, 3, "a deferred refresh does not render while minimized");
  await panel.maximize();
  assert.equal(panel.renderCalls.length, 4, "restoring the panel runs the deferred refresh");
  await panel.maximize();
  assert.equal(panel.renderCalls.length, 4, "a deferred refresh runs only once");

  const main = { outerHTML: "<section data-application-part=\"main\">same</section>" };
  const content = { querySelector: () => ({}) };
  panel._replaceHTML({ main }, content, { combaterBackground: false });
  const replaced = panel.replaceCalls;
  panel._replaceHTML({ main }, content, { combaterBackground: true });
  assert.equal(panel.replaceCalls, replaced, "a background render with identical markup leaves the DOM alone");
  assert.equal(panel._renderUnchanged, true);
  panel._upcomingBeforeRender = { entries: [] };
  panel._onRender({}, {});
  assert.equal(panel._upcomingBeforeRender, null, "an unchanged render drops the stale carousel capture");

  panel._replaceHTML({ main }, content, { combaterBackground: false });
  assert.equal(panel.replaceCalls, replaced + 1, "a foreground render always replaces the markup");
  panel._replaceHTML({ main: { outerHTML: "<section>changed</section>" } }, content, { combaterBackground: true });
  assert.equal(panel.replaceCalls, replaced + 2, "changed markup is replaced even in the background");
  panel._replaceHTML({ main }, { querySelector: () => null }, { combaterBackground: true });
  assert.equal(panel.replaceCalls, replaced + 3, "markup missing from the DOM is always inserted");
} finally {
  globalThis.foundry = previous.foundry;
  globalThis.game = previous.game;
  globalThis.localStorage = previous.localStorage;
}

const mainSource = readFileSync(new URL("../../main.js", import.meta.url), "utf8");
assert.equal(mainSource.match(/(?:open|toggle)PanelForCurrentCombatant\(activePanel/g).length, mainSource.match(/onCreate: /g)?.length,
  "every way of opening the panel tracks it from the start");
const documentRefresh = mainSource.match(/function scheduleDocumentRefresh\([^)]*\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
assert.ok(documentRefresh.includes("changeOnlyTouchesForeignFlags(changes)"),
  "document refreshes skip changes that only write other modules' flags");
for (const hook of ["updateActor", "updateItem", "updateActiveEffect"]) {
  const body = mainSource.match(new RegExp(`Hooks\\.on\\("${hook}", \\(([^)]*)\\) => \\{([\\s\\S]*?)\\n\\}\\);`));
  assert.ok(body?.[2]?.includes("scheduleDocumentRefresh(") && /, changes\)/.test(body[2]),
    `${hook} passes its diff so foreign flag writes can be skipped`);
}
const backgroundRefresh = mainSource.match(/function runBackgroundRefresh\(panel, source\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
assert.ok(backgroundRefresh.includes("panelRefreshDeferred(panel)") && backgroundRefresh.includes("deferRefresh"),
  "debounced hook refreshes are deferred while the panel is minimized");
assert.ok(backgroundRefresh.includes("panel.refreshInBackground?.(source)"), "debounced hook refreshes render in the background");
assert.ok(/if \(!panel \|\| queuedRefreshAlreadyCovered\(panel, lastRefreshChangeAt\)\) return;\s+runBackgroundRefresh\(panel, source\);/.test(mainSource),
  "the refresh debounce runs through the background refresh path unless a refresh render already covered it");

console.log("Panel render gating tests passed.");
