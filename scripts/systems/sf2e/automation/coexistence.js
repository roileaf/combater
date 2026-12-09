// Coexistence with the third-party module this automation layer replaces. While it is active, any
// feature it also runs stands down so nothing is applied twice.

export const ANACHRONISM_MODULE_ID = "sf2e-anachronism-automation";

// i18n keys (under PF2E_COMBATER) of the features that stood down; later features push theirs here.
export const SKIPPED_FEATURES = [];

export function anachronismActive() {
  return globalThis.game?.modules?.get?.(ANACHRONISM_MODULE_ID)?.active === true;
}
