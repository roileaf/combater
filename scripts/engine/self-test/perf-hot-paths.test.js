import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// intel-window.js reads foundry.applications.api at import time; stub it when run on its own.
if (!globalThis.foundry?.applications?.api) {
  class StubApplication {}
  globalThis.foundry = {
    ...(globalThis.foundry ?? {}),
    applications: { api: { ApplicationV2: StubApplication, HandlebarsApplicationMixin: (Base) => class extends Base {} } },
  };
}
const { refreshTokenNeedsMarkerSync } = await import("../../ui/ready-marker.js");
const { intelLiveRefreshRelevant } = await import("../../ui/intel-window.js");
const { activatePanelRenderBindings } = await import("../../ui/panel/event-bindings.js");

// Ready/reaction markers: a moving token's per-frame refreshPosition must not re-run the sync.
assert.equal(refreshTokenNeedsMarkerSync({ refreshPosition: true }), false, "position-only refreshes skip the marker sync");
assert.equal(refreshTokenNeedsMarkerSync({ redraw: true }), true, "a redraw re-attaches markers");
assert.equal(refreshTokenNeedsMarkerSync({ refreshSize: true }), true, "a resize redraws markers");
assert.equal(refreshTokenNeedsMarkerSync({ refreshVisibility: true }), true, "a visibility change re-checks markers");
assert.equal(refreshTokenNeedsMarkerSync({ refreshState: true }), true, "a state change re-checks markers");
assert.equal(refreshTokenNeedsMarkerSync(undefined), true, "unknown flags fall back to syncing");

// Intel window: token movement never changes what intel shows.
assert.equal(intelLiveRefreshRelevant("updateToken", { _id: "t", x: 100, y: 200 }), false, "token moves skip the intel re-render");
assert.equal(intelLiveRefreshRelevant("updateToken", { _id: "t", _movementHistory: [], elevation: 5 }), false);
assert.equal(intelLiveRefreshRelevant("updateToken", { _id: "t", name: "Goblin Boss" }), true, "renaming a token refreshes intel");
assert.equal(intelLiveRefreshRelevant("updateToken", { _id: "t", hidden: true }), true, "hiding a token refreshes intel");
assert.equal(intelLiveRefreshRelevant("updateActor", { _id: "a", system: {} }), true, "other hooks still refresh");
assert.equal(intelLiveRefreshRelevant("updateToken", undefined), true, "missing changes fall back to refreshing");

// Panel root listeners: the root element survives renders, so they must attach once per element.
const rootListeners = [];
const root = {
  addEventListener(type) { rootListeners.push(type); },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  dataset: {},
};
const panel = new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : () => {}) });
activatePanelRenderBindings(panel, root);
const afterFirst = rootListeners.length;
assert.ok(afterFirst > 0, "first render attaches the root listeners");
for (let index = 0; index < 5; index += 1) activatePanelRenderBindings(panel, root);
assert.equal(rootListeners.length, afterFirst, "re-renders do not stack more root listeners");

// Browser window: same rule, plus an identical re-render must not rebuild its DOM.
const browserSource = readFileSync(new URL("../../ui/CombaterBrowser.js", import.meta.url), "utf8");
const onRenderStart = browserSource.indexOf("_onRender(context, options) {");
const browserOnRender = onRenderStart >= 0
  ? browserSource.slice(onRenderStart, browserSource.indexOf("async close(", onRenderStart))
  : "";
const rootGuard = browserOnRender.indexOf("this._boundRoot !== element");
const pointerup = browserOnRender.indexOf('element.addEventListener("pointerup"');
assert.ok(rootGuard >= 0 && pointerup > rootGuard, "the browser's root pointerup listener is bound once per element");
assert.equal(browserOnRender.split('element.addEventListener("pointerup"').length - 1, 1, "only one root pointerup binding");
assert.ok(/_replaceHTML\(result, content, options\) \{[\s\S]*?_renderUnchanged/.test(browserSource), "identical browser renders skip the DOM swap");

console.log("Perf hot-path tests passed.");
