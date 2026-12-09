// Starfinder 2e automation layer (replaces sf2e-anachronism-automation). Each feature adds its
// register call below; every register is SF2e-only.

export function registerSf2eAutomation() {
  if (globalThis.game?.system?.id !== "sf2e") return;
}
