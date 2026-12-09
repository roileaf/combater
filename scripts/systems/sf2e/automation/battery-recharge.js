// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// A button in the character sheet's inventory that recharges every battery the character carries.
import { t } from "../../../i18n.js";
import { SETTINGS, setting } from "../../../settings.js";
import { anachronismActive, SKIPPED_FEATURES } from "./coexistence.js";

const FEATURE_KEY = "Sf2e.Feature.BatteryRecharge";
const BUTTON_ID = "pf2e-combater-battery-recharge";

const isBattery = (item) => item?.type === "ammo" && item.system?.baseItem === "battery";

// Loose batteries plus batteries loaded into a weapon (its subitems).
export function rechargeableBatteries(actor) {
  const items = [...(actor?.items ?? [])];
  const loose = items.filter(isBattery);
  const loaded = items.filter((item) => item.type === "weapon").flatMap((weapon) => [...(weapon.subitems ?? [])].filter(isBattery));
  return [...loose, ...loaded];
}

async function rechargeAll(actor) {
  const batteries = rechargeableBatteries(actor);
  if (!batteries.length) {
    globalThis.ui?.notifications?.info?.(t("Sf2e.NoBatteries", "No batteries found in inventory."));
    return;
  }
  // A battery without a numeric max (bad data) is skipped so the rest still recharge.
  const chargeable = batteries.filter((battery) => Number.isFinite(battery.system?.uses?.max));
  try {
    await Promise.all(chargeable.map((battery) => battery.update({ "system.uses.value": battery.system.uses.max })));
  } catch (err) {
    console.error("pf2e-combater | Battery recharge failed", err);
    globalThis.ui?.notifications?.error?.(t("Sf2e.BatteryRechargeFailed", "Recharging batteries failed. See the console for details."));
  }
}

export function registerBatteryRecharge() {
  if (globalThis.game?.system?.id !== "sf2e") return;
  if (anachronismActive()) {
    SKIPPED_FEATURES.push(FEATURE_KEY);
    return;
  }
  // The SF2e system reuses the PF2e character sheet class (CharacterSheetPF2e in sf2e.mjs).
  Hooks.on("renderCharacterSheetPF2e", (app, html) => {
    try {
      if (!app?.actor?.isOwner || !setting(SETTINGS.sf2eBatteryButton)) return;
      const root = html instanceof HTMLElement ? html : html?.[0];
      if (!root || root.querySelector(`#${BUTTON_ID}`)) return;
      const currency = root.querySelector(".coinage .currency");
      if (!currency) return;
      const label = t("Sf2e.RechargeBatteries", "Recharge Batteries");
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.id = BUTTON_ID;
      button.setAttribute("data-tooltip", label);
      button.setAttribute("aria-label", label);
      button.innerHTML = `<i class="fa-solid fa-plug-circle-bolt"></i>`;
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        await rechargeAll(app.actor);
      });
      li.appendChild(button);
      currency.appendChild(li);
    } catch (err) {
      console.error("pf2e-combater | Battery recharge button failed", err);
    }
  });
}
