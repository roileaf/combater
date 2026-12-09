import { t } from "../../../i18n.js";
// Coexistence with the third-party module this automation layer replaces. While it is active, any
// feature it also runs stands down so nothing is applied twice.

export const ANACHRONISM_MODULE_ID = "sf2e-anachronism-automation";

// i18n keys (under PF2E_COMBATER) of the features that stood down; later features push theirs here.
export const SKIPPED_FEATURES = [];

export function anachronismActive() {
  return globalThis.game?.modules?.get?.(ANACHRONISM_MODULE_ID)?.active === true;
}

// Explicit actions (a button the user pressed) hand off to the upstream module's macro while it is
// active, so the two modules never both act. `targets` replaces the user's Foundry targets first;
// `actor` is made the controlled token's actor, which is what the upstream macros read.
// Resolves false (after a warning) when the macro is missing.
export async function delegateToUpstream(macroName, { label = macroName, targets = null, actor = null } = {}) {
  const macro = globalThis.game.modules.get(ANACHRONISM_MODULE_ID)?.macros?.[macroName];
  if (typeof macro !== "function") {
    globalThis.ui?.notifications?.warn?.(t("Sf2e.UpstreamMacroMissing", "SF2e Anachronism Automation is active but its {macro} macro is missing.", { macro: label }));
    return false;
  }
  if (targets) {
    const current = globalThis.game.user.targets;
    if (typeof current?.clear === "function" && typeof current?.add === "function") {
      current.clear();
      for (const token of targets) current.add(token);
    } else {
      globalThis.game.user.targets = new Set(targets);
    }
  }
  const token = actor?.getActiveTokens?.()[0];
  if (token && typeof token.control === "function") token.control({ releaseOthers: true });
  await macro();
  return true;
}
