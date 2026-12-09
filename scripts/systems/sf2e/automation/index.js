// Starfinder 2e automation layer (replaces sf2e-anachronism-automation). Each feature adds its
// register call below; every register is SF2e-only.
import { registerBatteryRecharge } from "./battery-recharge.js";
import { registerEnvironmentalProtection } from "./environmental-protection.js";
import { registerForceField } from "./force-field.js";
import { registerKillSteal } from "./kill-steal.js";
import { registerVitalityRecharge } from "./vitality-network.js";

export function registerSf2eAutomation() {
  if (globalThis.game?.system?.id !== "sf2e") return;
  registerVitalityRecharge();
  registerForceField();
  registerEnvironmentalProtection();
  registerBatteryRecharge();
  // Not passive (no writes): it gates an existing prompt, so it runs even with the upstream module on.
  registerKillSteal();
}
