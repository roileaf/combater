// Starfinder 2e automation layer (replaces sf2e-anachronism-automation). Each feature adds its
// register call below; every register is SF2e-only.
import { registerEnvironmentalProtection } from "./environmental-protection.js";
import { registerForceField } from "./force-field.js";
import { registerVitalityRecharge } from "./vitality-network.js";

export function registerSf2eAutomation() {
  if (globalThis.game?.system?.id !== "sf2e") return;
  registerVitalityRecharge();
  registerForceField();
  registerEnvironmentalProtection();
}
