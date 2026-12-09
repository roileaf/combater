import { MODULE_ID } from "../constants.js";

// Flag scopes whose values feed the panel (the system, Foundry core, this module, and the modules
// Combater reads through flags). A change that only writes some other module's flags, such as
// per-observer visibility bookkeeping, cannot change a plan.
export const PANEL_FLAG_SCOPES = new Set([
  MODULE_ID,
  "core",
  "pf2e",
  "sf2e",
  "dnd5e",
  "pf2e-commanderer",
  "pf2e-dailies",
  "pf2e-hazarder",
  "pf2e-hud",
  "pf2e-reaction",
  "pf2e-summons-assistant",
]);

const BOOKKEEPING_KEYS = new Set(["_id", "_stats"]);
const FRAME_FALLBACK_MS = 50;

function flagScopes(key, value) {
  if (key === "flags") return value && typeof value === "object" ? Object.keys(value) : null;
  if (key.startsWith("flags.")) return [key.split(".")[1]];
  return null;
}

function bareScope(scope) {
  return scope.startsWith("-=") ? scope.slice(2) : scope;
}

export function changeOnlyTouchesForeignFlags(changed, scopes = PANEL_FLAG_SCOPES) {
  if (!changed || typeof changed !== "object") return false;
  const entries = Object.entries(changed).filter(([key]) => !BOOKKEEPING_KEYS.has(key));
  if (!entries.length) return false;
  return entries.every(([key, value]) => {
    const touched = flagScopes(key, value);
    return Boolean(touched?.length) && touched.every((scope) => !scopes.has(bareScope(scope)));
  });
}

export function nextAnimationFrame(host = globalThis) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    if (typeof host.requestAnimationFrame === "function") host.requestAnimationFrame(finish);
    host.setTimeout?.(finish, typeof host.requestAnimationFrame === "function" ? FRAME_FALLBACK_MS : 0);
    if (typeof host.setTimeout !== "function" && typeof host.requestAnimationFrame !== "function") finish();
  });
}

export function createFrameCoalescer(run, { frame = nextAnimationFrame } = {}) {
  let pending = null;
  let background = true;
  return (options = {}) => {
    background &&= options.background === true;
    pending ??= frame().then(() => {
      const runOptions = { background };
      pending = null;
      background = true;
      return run(runOptions);
    });
    return pending;
  };
}

export function panelRefreshDeferred(panel) {
  return panel?.minimized === true;
}
