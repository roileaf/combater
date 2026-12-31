// Combater's settings, sorted into folding groups on Foundry's settings page. Foundry lists them flat, in
// the order they were registered; the rows themselves stay Foundry's own, so saving, searching and
// resetting work as before. Settings of a switched-off component are hidden, and keep their values.
import { MODULE_ID } from "../constants.js";
import { t } from "../i18n.js";
import { SETTINGS, componentEnabled } from "../settings.js";

// The three component switches stay on top, outside the groups.
export const COMPONENT_SWITCHES = {
  tracker: SETTINGS.componentTracker,
  planner: SETTINGS.componentPlanner,
  intel: SETTINGS.componentIntel,
};

// When a setting does something, given which components are on.
const always = () => true;
const tracker = (on) => on.tracker;
const planner = (on) => on.planner;
const intel = (on) => on.intel;
const intelAndPlanner = (on) => on.intel && on.planner;
// The Combater window opens for the tracker, the planner or both.
const panel = (on) => on.tracker || on.planner;

// Every other setting and menu on the page, each in one group.
export const SETTING_GROUPS = [
  {
    label: "Window",
    name: "Combater window",
    icon: "fa-window-maximize",
    settings: {
      [SETTINGS.autoOpen]: panel,
      [SETTINGS.autoOpenNpcTurnsOnly]: panel,
      [SETTINGS.autoOpenOwnTurnsOnly]: panel,
      // Without the planner everyone gets the tracker bar, whatever the mode.
      [SETTINGS.panelMode]: planner,
      [SETTINGS.playerPanelMode]: planner,
      [SETTINGS.compactDefault]: panel,
      minimalPartsMenu: panel,
      [SETTINGS.rememberPanelPosition]: panel,
      [SETTINGS.disableForPlayers]: always,
    },
  },
  {
    label: "Tracker",
    name: "Action tracker",
    icon: "fa-list-check",
    settings: {
      [SETTINGS.showTurnNavigation]: tracker,
      [SETTINGS.showReactionMarker]: tracker,
      [SETTINGS.combatTrackerActions]: tracker,
    },
  },
  {
    label: "Planner",
    name: "Turn planner",
    icon: "fa-chess-knight",
    settings: {
      [SETTINGS.autoFillOnTurnStart]: planner,
      [SETTINGS.playerAutoFillWhen]: planner,
      [SETTINGS.hideAutoFillFromPlayers]: planner,
      [SETTINGS.runBrowserPicks]: planner,
      [SETTINGS.planningEngine]: planner,
      [SETTINGS.enableSpellRecommendations]: planner,
      [SETTINGS.hideUntrainedSkillActions]: planner,
      [SETTINGS.includeUnknownCustomActions]: planner,
      [SETTINGS.nativeRollContextPreflight]: planner,
      [SETTINGS.showDebugTab]: planner,
    },
  },
  {
    label: "Intel",
    name: "Intel and Recall Knowledge",
    icon: "fa-brain",
    settings: {
      [SETTINGS.defaultIntelRevealMode]: intel,
      [SETTINGS.falseIntelSteersPlans]: intelAndPlanner,
      [SETTINGS.learnObservedIntel]: intel,
      [SETTINGS.learnAppliedDefenses]: intel,
      [SETTINGS.recallKnowledgeQuestions]: intel,
      [SETTINGS.recallKnowledgeAuto]: intel,
      [SETTINGS.recallKnowledgeToParty]: intel,
      [SETTINGS.recallKnowledgeForgetHours]: intel,
      [SETTINGS.unmystifyOnIdentity]: intel,
      [SETTINGS.bestiaryReveal]: intel,
    },
  },
  {
    // Prompts run on their own, whichever components are on.
    label: "Reactions",
    name: "Reactions and auras",
    icon: "fa-bolt",
    settings: {
      [SETTINGS.reactionPrompts]: always,
      [SETTINGS.reactionPromptsPossible]: always,
      [SETTINGS.reactionPromptsShown]: always,
      [SETTINGS.reactionsBeforeFirstTurn]: always,
      [SETTINGS.auraPrompts]: always,
      [SETTINGS.channelPrompt]: always,
    },
  },
  {
    label: "Rules",
    name: "Combat rules",
    icon: "fa-scale-balanced",
    settings: {
      [SETTINGS.flankingSizeRule]: always,
      [SETTINGS.dnd5eFlanking]: always,
      [SETTINGS.npcHands]: always,
      [SETTINGS.raisePcShieldsWhenDefending]: always,
      [SETTINGS.enrageBarbariansAtCombatStart]: always,
    },
  },
  {
    label: "Starfinder",
    name: "Starfinder automation",
    icon: "fa-rocket",
    settings: {
      [SETTINGS.sf2eVitalityRecharge]: always,
      [SETTINGS.sf2eForceFieldSoak]: always,
      [SETTINGS.sf2eForceFieldRegen]: always,
      [SETTINGS.sf2eForceFieldCritReminder]: always,
      [SETTINGS.sf2eEnvProtectionFull]: always,
      [SETTINGS.sf2eEnvProtectionCheckPublication]: always,
      [SETTINGS.sf2eEnvProtectionIcon]: always,
      [SETTINGS.sf2eEnvProtectionAutoRenew]: always,
      [SETTINGS.sf2eBatteryButton]: always,
    },
  },
];

// Groups left open, so saving and coming back shows them as they were. All folded at first.
const openGroups = new Set();

export function groupSettings(app, html) {
  const root = html?.querySelector ? html : html?.[0] ?? app?.element;
  const section = root?.querySelector?.(`[data-category="${MODULE_ID}"]`);
  if (!section || section.querySelector(".combater-settings-group")) return;
  const inputFor = (key) => section.querySelector(`[name="${MODULE_ID}.${key}"], [data-key="${MODULE_ID}.${key}"]`);
  const rowFor = (key) => inputFor(key)?.closest(".form-group");

  const groups = [];
  for (const { label, name, icon, settings } of SETTING_GROUPS) {
    // Players see only their own client's settings, and some rows exist on one system only.
    const rows = Object.entries(settings).map(([key, applies]) => ({ row: rowFor(key), applies })).filter(({ row }) => row);
    if (!rows.length) continue;
    const element = document.createElement("details");
    element.className = "combater-settings-group";
    element.open = openGroups.has(label);
    const summary = document.createElement("summary");
    const glyph = document.createElement("i");
    glyph.className = `fa-solid ${icon}`;
    glyph.inert = true;
    const count = document.createElement("small");
    count.className = "combater-settings-count";
    summary.append(glyph, ` ${t(`Settings.Groups.${label}`, name)} `, count);
    // The click comes before the fold changes.
    summary.addEventListener("click", () => (element.open ? openGroups.delete(label) : openGroups.add(label)));
    element.append(summary, ...rows.map(({ row }) => row));
    groups.push({ label, element, count, rows });
  }

  const switches = Object.entries(COMPONENT_SWITCHES).map(([name, key]) => ({ name, input: inputFor(key) }));
  const switchRows = switches.map(({ input }) => input?.closest(".form-group")).filter(Boolean);
  section.prepend(...switchRows, ...groups.map(({ element }) => element));

  // The GM's page follows the switches as they are ticked, before saving. A player's page has no
  // switches and follows the saved ones.
  const applyComponents = () => {
    const on = Object.fromEntries(switches.map(({ name, input }) => [name, input ? input.checked : componentEnabled(name)]));
    for (const { count, rows } of groups) {
      let offered = 0;
      for (const { row, applies } of rows) {
        const applicable = applies(on);
        row.classList.toggle("combater-setting-off", !applicable);
        if (applicable) offered += 1;
      }
      count.textContent = String(offered);
    }
  };
  for (const { input } of switches) input?.addEventListener("change", applyComponents);
  applyComponents();

  // Foundry's search hides the rows that don't match: unfold what is left, then fold it back.
  const search = root.querySelector('input[type="search"]');
  const followSearch = () => {
    const searching = Boolean(search.value.trim());
    for (const { label, element } of groups) element.open = searching || openGroups.has(label);
  };
  search?.addEventListener("input", followSearch);
  if (search?.value) followSearch();
}
