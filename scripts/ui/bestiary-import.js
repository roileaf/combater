import { MODULE_ID } from "../constants.js";
import { t } from "../i18n.js";
import { applyBestiaryImport, planBestiaryImport } from "../integrations/bestiary.js";

// Known creatures: everything revealed in Bestiary Tracking into the party's Intel, once the GM
// agrees. Returns whether anything was written.
export async function importWholeBestiary() {
  const notify = globalThis.ui?.notifications;
  try {
    const plan = planBestiaryImport();
    if (!plan.length) {
      notify?.info?.(t("Intel.BestiaryImportNothing", "Bestiary Tracking reveals nothing new here."));
      return false;
    }
    const counts = { facts: plan.reduce((total, entry) => total + entry.count, 0), creatures: plan.length };
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Intel.BestiaryImport", "Import from Bestiary") },
      content: `<p>${t("Intel.BestiaryImportConfirm", "Add {facts} facts about {creatures} creatures to what the whole party knows? Players see them right away. Nothing they already know is removed.", counts)}</p>`,
      rejectClose: false,
    });
    if (confirmed !== true) return false;
    await applyBestiaryImport(plan);
    notify?.info?.(t("Intel.BestiaryImportDone", "Imported {facts} facts about {creatures} creatures from Bestiary Tracking.", counts));
    return true;
  } catch (error) {
    console.warn(`${MODULE_ID} | Importing from PF2e Bestiary Tracking failed`, error);
    notify?.warn?.(t("Intel.BestiaryImportFailed", "Could not import from Bestiary Tracking."));
    return false;
  }
}
