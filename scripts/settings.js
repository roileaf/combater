import { MODULE_ID } from "./constants.js";
import { isDnd5e } from "./system.js";

export const NPC_HANDS_SETTING = "npcHands";

const SETTINGS = {
  autoOpen: "autoOpen",
  autoOpenNpcTurnsOnly: "autoOpenNpcTurnsOnly",
  autoOpenOwnTurnsOnly: "autoOpenOwnTurnsOnly",
  showReactionMarker: "showReactionMarker",
  compactDefault: "compactDefault",
  panelMode: "panelMode",
  playerPanelMode: "playerPanelMode",
  minimalParts: "minimalParts",
  rememberPanelPosition: "rememberPanelPosition",
  showTurnNavigation: "showTurnNavigation",
  enableSpellRecommendations: "enableSpellRecommendations",
  hideUntrainedSkillActions: "hideUntrainedSkillActions",
  includeUnknownCustomActions: "includeUnknownCustomActions",
  hideAutoFillFromPlayers: "hideAutoFillFromPlayers",
  playerAutoFillWhen: "playerAutoFillWhen",
  nativeRollContextPreflight: "nativeRollContextPreflight",
  showDebugTab: "showDebugTab",
  disableForPlayers: "disableForPlayers",
  flankingSizeRule: "flankingSizeRule",
  dnd5eFlanking: "dnd5eFlanking",
  raisePcShieldsWhenDefending: "raisePcShieldsWhenDefending",
  enrageBarbariansAtCombatStart: "enrageBarbariansAtCombatStart",
  learnObservedIntel: "learnObservedIntel",
  learnAppliedDefenses: "learnAppliedDefenses",
  unmystifyOnIdentity: "unmystifyOnIdentity",
  recallKnowledgeToParty: "recallKnowledgeToParty",
  recallKnowledgeAuto: "recallKnowledgeAuto",
  recallKnowledgeForgetHours: "recallKnowledgeForgetHours",
  recallKnowledgeQuestions: "recallKnowledgeQuestions",
  npcHands: NPC_HANDS_SETTING,
  bestiaryReveal: "bestiaryReveal",
  falseIntelSteersPlans: "falseIntelSteersPlans",
  planningEngine: "planningEngine",
  defaultIntelRevealMode: "defaultIntelRevealMode",
  componentTracker: "componentTracker",
  componentPlanner: "componentPlanner",
  componentIntel: "componentIntel",
  reactionsBeforeFirstTurn: "reactionsBeforeFirstTurn",
  reactionPrompts: "reactionPrompts",
  reactionPromptsPossible: "reactionPromptsPossible",
  reactionPromptsShown: "reactionPromptsShown",
  auraPrompts: "auraPrompts",
  channelPrompt: "channelPrompt",
  combatTrackerActions: "combatTrackerActions",
  autoFillOnTurnStart: "autoFillOnTurnStart",
  runBrowserPicks: "runBrowserPicks",
  sf2eVitalityRecharge: "sf2eVitalityRecharge",
  sf2eForceFieldSoak: "sf2eForceFieldSoak",
  sf2eForceFieldRegen: "sf2eForceFieldRegen",
  sf2eForceFieldCritReminder: "sf2eForceFieldCritReminder",
  sf2eEnvProtectionFull: "sf2eEnvProtectionFull",
  sf2eEnvProtectionCheckPublication: "sf2eEnvProtectionCheckPublication",
  sf2eEnvProtectionIcon: "sf2eEnvProtectionIcon",
  sf2eEnvProtectionAutoRenew: "sf2eEnvProtectionAutoRenew",
  sf2eBatteryButton: "sf2eBatteryButton",
};

// [key, scope, default]; registered only on a Starfinder 2e world.
const SF2E_AUTOMATION_SETTINGS = [
  [SETTINGS.sf2eVitalityRecharge, "world", true],
  [SETTINGS.sf2eForceFieldSoak, "world", true],
  [SETTINGS.sf2eForceFieldRegen, "world", true],
  [SETTINGS.sf2eForceFieldCritReminder, "client", true],
  [SETTINGS.sf2eEnvProtectionFull, "world", false],
  [SETTINGS.sf2eEnvProtectionCheckPublication, "world", true],
  [SETTINGS.sf2eEnvProtectionIcon, "world", true],
  [SETTINGS.sf2eEnvProtectionAutoRenew, "world", true],
  [SETTINGS.sf2eBatteryButton, "client", true],
];

// On your own turn, an action picked from the browser runs at once when nothing else is needed.
export function runBrowserPicks() {
  return settingOrDefault(SETTINGS.runBrowserPicks, true) !== false;
}

// Show each creature's actions and reaction in Foundry's and PF2e HUD's combat trackers.
export function combatTrackerActions() {
  return componentEnabled("tracker") && settingOrDefault(SETTINGS.combatTrackerActions, false) === true;
}

// Off: a creature gets its reaction only once its first turn of the encounter starts.
export function reactionsBeforeFirstTurn() {
  return settingOrDefault(SETTINGS.reactionsBeforeFirstTurn, true) !== false;
}

// Reaction prompts in chat when a trigger happens: "off", "players" (player-owned creatures only)
// or "all" (the GM's creatures too).
export function reactionPromptMode() {
  const mode = settingOrDefault(SETTINGS.reactionPrompts, "all");
  return ["off", "players", "all"].includes(mode) ? mode : "all";
}

// Also offer reactions Combater has no exact rule for, judged from their Trigger text.
export function reactionPromptsPossible() {
  return settingOrDefault(SETTINGS.reactionPromptsPossible, true) !== false;
}

// This user's own switch: off hides the prompt cards on their client.
export function reactionPromptsShown() {
  return settingOrDefault(SETTINGS.reactionPromptsShown, true) !== false;
}

// A GM chat card when a creature enters a GM-run creature's aura, or starts or ends its turn in
// one, and the aura calls for a save, a check or damage.
export function auraPromptsEnabled() {
  return settingOrDefault(SETTINGS.auraPrompts, true) !== false;
}

// Ask this user what a kineticist takes with Channel Elements: a 1-action blast or stance impulse.
export function channelPromptEnabled() {
  return settingOrDefault(SETTINGS.channelPrompt, true) !== false;
}

// The reveal style of a creature whose Intel the GM hasn't set one for: "exact" or "band".
export function defaultIntelRevealMode() {
  return settingOrDefault(SETTINGS.defaultIntelRevealMode, "exact") === "band" ? "band" : "exact";
}

// On: a false fact a character believes steers that player's Auto-fill as if it were true. Off: it
// is only shown to them, and plans use real facts alone.
export function falseIntelSteersPlans() {
  return settingOrDefault(SETTINGS.falseIntelSteersPlans, true) !== false;
}

// How whole turns are scored (PF2e and SF2e): "outcome" values a turn by what it does to the board, "legacy"
// sums per-action scores. Registered default "outcome"; outside Foundry (no settings) "legacy".
export function planningEngine() {
  return settingOrDefault(SETTINGS.planningEngine, "legacy") === "outcome" ? "outcome" : "legacy";
}

// Parts of the minimal bar a user can switch off (Customize minimal bar).
export const MINIMAL_PARTS = ["autofill", "browse", "setup", "intel", "cycle", "plan", "tracker", "readied", "delay", "upcoming", "turn"];
// Opt-in parts: off until the user turns them on (the Intel shortcut also sits in Plan setup).
const MINIMAL_PARTS_OFF_BY_DEFAULT = new Set(["intel"]);

export function minimalHiddenParts() {
  const shown = settingOrDefault(SETTINGS.minimalParts, {}) ?? {};
  const componentOff = new Set([
    ...(componentEnabled("tracker") ? [] : ["tracker", "readied", "delay", "upcoming", "turn"]),
    ...(componentEnabled("intel") ? [] : ["intel"]),
  ]);
  return MINIMAL_PARTS.filter((part) => componentOff.has(part) || shown[part] === false
    // Opt-in parts stay off until chosen, except Intel on the tracker-only bar: with no planner
    // there is no Plan setup menu to reach it from, so it shows unless the user turned it off.
    || (shown[part] === undefined && MINIMAL_PARTS_OFF_BY_DEFAULT.has(part) && !(part === "intel" && trackerOnlyMode())));
}

// Combater's three parts, each a world setting the GM can switch off:
// tracker (action and reaction glyphs, turn controls, token markers), planner (Auto-fill, Browse,
// plans, canvas previews) and intel (brain buttons, Known creatures, Recall Knowledge, what the
// planner may know about enemies).
const COMPONENT_SETTINGS = { tracker: SETTINGS.componentTracker, planner: SETTINGS.componentPlanner, intel: SETTINGS.componentIntel };

export function componentEnabled(name) {
  const key = COMPONENT_SETTINGS[name];
  return key ? settingOrDefault(key, true) !== false : true;
}

// The Combater window has something to show: the tracker, the planner, or both.
export function panelComponentsEnabled() {
  return componentEnabled("tracker") || componentEnabled("planner");
}

// Foundry runs a setting's onChange before the change hooks fire, so drop cached values first: an
// onChange that reads its own setting must see the new value.
function registerSetting(key, config) {
  const onChange = config?.onChange;
  game.settings.register(MODULE_ID, key, {
    ...config,
    onChange: (...args) => {
      clearSettingCache();
      return onChange?.(...args);
    },
  });
}

export function registerSettings({ decorateFlankingFormGroup, minimalPartsMenu } = {}) {
  for (const [name, key] of Object.entries(COMPONENT_SETTINGS)) {
    const label = name[0].toUpperCase() + name.slice(1);
    registerSetting(key, {
      name: `PF2E_COMBATER.Settings.Component${label}.Name`,
      hint: `PF2E_COMBATER.Settings.Component${label}.Hint`,
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
      onChange: () => Hooks.callAll("pf2e-combater.componentsChanged"),
    });
  }

  registerSetting(SETTINGS.autoOpen, {
    name: "PF2E_COMBATER.Settings.AutoOpen.Name",
    hint: "PF2E_COMBATER.Settings.AutoOpen.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  // GM only: open the window by itself on NPC turns, and put it away on player-owned turns.
  registerSetting(SETTINGS.autoOpenNpcTurnsOnly, {
    name: "PF2E_COMBATER.Settings.AutoOpenNpcTurnsOnly.Name",
    hint: "PF2E_COMBATER.Settings.AutoOpenNpcTurnsOnly.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });

  // Players: open the window by itself on turns of creatures they own, and put it away otherwise.
  registerSetting(SETTINGS.autoOpenOwnTurnsOnly, {
    name: "PF2E_COMBATER.Settings.AutoOpenOwnTurnsOnly.Name",
    hint: "PF2E_COMBATER.Settings.AutoOpenOwnTurnsOnly.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });

  registerSetting(SETTINGS.showReactionMarker, {
    name: "PF2E_COMBATER.Settings.ShowReactionMarker.Name",
    hint: "PF2E_COMBATER.Settings.ShowReactionMarker.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll("pf2e-combater.reactionMarkerChanged"),
  });

  registerSetting(SETTINGS.compactDefault, {
    name: "PF2E_COMBATER.Settings.CompactDefault.Name",
    hint: "PF2E_COMBATER.Settings.CompactDefault.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });

  // Tracker only: the minimal bar (action tracker, End turn, Delay/Ready) with the planner
  // switched off. The GM picks what players get by default; each user can override it.
  registerSetting(SETTINGS.panelMode, {
    name: "PF2E_COMBATER.Settings.PanelMode.Name",
    hint: "PF2E_COMBATER.Settings.PanelMode.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      default: "PF2E_COMBATER.Settings.PanelMode.Choices.Default",
      tracker: "PF2E_COMBATER.Settings.PanelMode.Choices.Tracker",
      full: "PF2E_COMBATER.Settings.PanelMode.Choices.Full",
    },
    default: "default",
    onChange: () => Hooks.callAll("pf2e-combater.panelModeChanged"),
  });

  registerSetting(SETTINGS.playerPanelMode, {
    name: "PF2E_COMBATER.Settings.PlayerPanelMode.Name",
    hint: "PF2E_COMBATER.Settings.PlayerPanelMode.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      full: "PF2E_COMBATER.Settings.PanelMode.Choices.Full",
      tracker: "PF2E_COMBATER.Settings.PanelMode.Choices.Tracker",
    },
    default: "full",
    onChange: () => Hooks.callAll("pf2e-combater.panelModeChanged"),
  });

  registerSetting(SETTINGS.minimalParts, {
    scope: "client",
    config: false,
    type: Object,
    default: {},
    onChange: () => Hooks.callAll("pf2e-combater.minimalPartsChanged"),
  });

  if (minimalPartsMenu) {
    game.settings.registerMenu(MODULE_ID, "minimalPartsMenu", {
      name: "PF2E_COMBATER.Settings.MinimalParts.Name",
      label: "PF2E_COMBATER.Settings.MinimalParts.Label",
      hint: "PF2E_COMBATER.Settings.MinimalParts.Hint",
      icon: "fa-solid fa-sliders",
      type: minimalPartsMenu,
      restricted: false,
    });
  }

  registerSetting(SETTINGS.rememberPanelPosition, {
    name: "PF2E_COMBATER.Settings.RememberPanelPosition.Name",
    hint: "PF2E_COMBATER.Settings.RememberPanelPosition.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  registerSetting(SETTINGS.showTurnNavigation, {
    name: "PF2E_COMBATER.Settings.ShowTurnNavigation.Name",
    hint: "PF2E_COMBATER.Settings.ShowTurnNavigation.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll("pf2e-combater.turnNavigationChanged"),
  });

  registerSetting(SETTINGS.runBrowserPicks, {
    name: "PF2E_COMBATER.Settings.RunBrowserPicks.Name",
    hint: "PF2E_COMBATER.Settings.RunBrowserPicks.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  registerSetting(SETTINGS.enableSpellRecommendations, {
    name: "PF2E_COMBATER.Settings.EnableSpellRecommendations.Name",
    hint: "PF2E_COMBATER.Settings.EnableSpellRecommendations.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });

  registerSetting(SETTINGS.hideUntrainedSkillActions, {
    name: "PF2E_COMBATER.Settings.HideUntrainedSkillActions.Name",
    hint: "PF2E_COMBATER.Settings.HideUntrainedSkillActions.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });

  registerSetting(SETTINGS.includeUnknownCustomActions, {
    name: "PF2E_COMBATER.Settings.IncludeUnknownCustomActions.Name",
    hint: "PF2E_COMBATER.Settings.IncludeUnknownCustomActions.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });

  registerSetting(SETTINGS.hideAutoFillFromPlayers, {
    name: "PF2E_COMBATER.Settings.HideAutoFillFromPlayers.Name",
    hint: "PF2E_COMBATER.Settings.HideAutoFillFromPlayers.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });

  registerSetting(SETTINGS.playerAutoFillWhen, {
    name: "PF2E_COMBATER.Settings.PlayerAutoFillWhen.Name",
    hint: "PF2E_COMBATER.Settings.PlayerAutoFillWhen.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      always: "PF2E_COMBATER.Settings.PlayerAutoFillWhen.Always",
      "last-two": "PF2E_COMBATER.Settings.PlayerAutoFillWhen.LastTwo",
      last: "PF2E_COMBATER.Settings.PlayerAutoFillWhen.Last",
    },
    default: "always",
    // Open panels redraw, so the Auto-fill button appears or goes at once.
    onChange: () => Hooks.callAll("pf2e-combater.minimalPartsChanged"),
  });

  registerSetting(SETTINGS.nativeRollContextPreflight, {
    name: "PF2E_COMBATER.Settings.NativeRollContextPreflight.Name",
    hint: "PF2E_COMBATER.Settings.NativeRollContextPreflight.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => Hooks.callAll("pf2e-combater.preflightSettingChanged"),
  });

  registerSetting(SETTINGS.showDebugTab, {
    name: "PF2E_COMBATER.Settings.ShowDebugTab.Name",
    hint: "PF2E_COMBATER.Settings.ShowDebugTab.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });

  registerSetting(SETTINGS.disableForPlayers, {
    name: "PF2E_COMBATER.Settings.DisableForPlayers.Name",
    hint: "PF2E_COMBATER.Settings.DisableForPlayers.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => Hooks.callAll("pf2e-combater.playerAccessChanged"),
  });

  const flankingChoices = {
    raw: "PF2E_COMBATER.Settings.FlankingSizeRule.Choices.Raw",
    anySquare: "PF2E_COMBATER.Settings.FlankingSizeRule.Choices.AnySquare",
    anyCorner: "PF2E_COMBATER.Settings.FlankingSizeRule.Choices.AnyCorner",
    lineThrough: "PF2E_COMBATER.Settings.FlankingSizeRule.Choices.LineThrough",
  };
  const StringField = globalThis.foundry?.data?.fields?.StringField;
  const flankingType = StringField && decorateFlankingFormGroup
    ? new (class extends StringField {
      toFormGroup(groupConfig, inputConfig) {
        const group = super.toFormGroup(groupConfig, inputConfig);
        decorateFlankingFormGroup(group);
        return group;
      }
    })({ required: true, choices: flankingChoices, initial: "raw" })
    : String;
  registerSetting(SETTINGS.flankingSizeRule, {
    name: "PF2E_COMBATER.Settings.FlankingSizeRule.Name",
    hint: "PF2E_COMBATER.Settings.FlankingSizeRule.Hint",
    scope: "world",
    // PF2e's flanking sizes; D&D 5e has its own optional flanking rule below.
    config: !isDnd5e(),
    type: flankingType,
    choices: flankingChoices,
    default: "raw",
  });
  // D&D 5e flanking is an optional rule (DMG): off, advantage, or the common +2 variant.
  registerSetting(SETTINGS.dnd5eFlanking, {
    name: "PF2E_COMBATER.Settings.Dnd5eFlanking.Name",
    hint: "PF2E_COMBATER.Settings.Dnd5eFlanking.Hint",
    scope: "world",
    config: isDnd5e(),
    type: String,
    choices: {
      off: "PF2E_COMBATER.Settings.Dnd5eFlanking.Choices.Off",
      advantage: "PF2E_COMBATER.Settings.Dnd5eFlanking.Choices.Advantage",
      bonus: "PF2E_COMBATER.Settings.Dnd5eFlanking.Choices.Bonus",
    },
    default: "off",
  });
  registerSetting(SETTINGS.npcHands, {
    name: "PF2E_COMBATER.Settings.NpcHands.Name",
    hint: "PF2E_COMBATER.Settings.NpcHands.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });

  registerSetting(SETTINGS.raisePcShieldsWhenDefending, {
    name: "PF2E_COMBATER.Settings.RaisePcShieldsWhenDefending.Name",
    hint: "PF2E_COMBATER.Settings.RaisePcShieldsWhenDefending.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  registerSetting(SETTINGS.enrageBarbariansAtCombatStart, {
    name: "PF2E_COMBATER.Settings.EnrageBarbariansAtCombatStart.Name",
    hint: "PF2E_COMBATER.Settings.EnrageBarbariansAtCombatStart.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  registerSetting(SETTINGS.defaultIntelRevealMode, {
    name: "PF2E_COMBATER.Settings.DefaultIntelRevealMode.Name",
    hint: "PF2E_COMBATER.Settings.DefaultIntelRevealMode.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      exact: "PF2E_COMBATER.Settings.DefaultIntelRevealMode.Exact",
      band: "PF2E_COMBATER.Settings.DefaultIntelRevealMode.Band",
    },
    default: "exact",
  });

  registerSetting(SETTINGS.falseIntelSteersPlans, {
    name: "PF2E_COMBATER.Settings.FalseIntelSteersPlans.Name",
    hint: "PF2E_COMBATER.Settings.FalseIntelSteersPlans.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });

  if (!isDnd5e()) {
    registerSetting(SETTINGS.planningEngine, {
      name: "PF2E_COMBATER.Settings.PlanningEngine.Name",
      hint: "PF2E_COMBATER.Settings.PlanningEngine.Hint",
      scope: "world",
      config: true,
      type: String,
      choices: {
        outcome: "PF2E_COMBATER.Settings.PlanningEngine.Choices.Outcome",
        legacy: "PF2E_COMBATER.Settings.PlanningEngine.Choices.Legacy",
      },
      default: "outcome",
    });
  }

  registerSetting(SETTINGS.learnObservedIntel, {
    name: "PF2E_COMBATER.Settings.LearnObservedIntel.Name",
    hint: "PF2E_COMBATER.Settings.LearnObservedIntel.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  registerSetting(SETTINGS.learnAppliedDefenses, {
    name: "PF2E_COMBATER.Settings.LearnAppliedDefenses.Name",
    hint: "PF2E_COMBATER.Settings.LearnAppliedDefenses.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  registerSetting(SETTINGS.recallKnowledgeToParty, {
    name: "PF2E_COMBATER.Settings.RecallKnowledgeToParty.Name",
    hint: "PF2E_COMBATER.Settings.RecallKnowledgeToParty.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  registerSetting(SETTINGS.recallKnowledgeQuestions, {
    name: "PF2E_COMBATER.Settings.RecallKnowledgeQuestions.Name",
    hint: "PF2E_COMBATER.Settings.RecallKnowledgeQuestions.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      standard: "PF2E_COMBATER.Settings.RecallKnowledgeQuestions.Standard",
      sections: "PF2E_COMBATER.Settings.RecallKnowledgeQuestions.Sections",
    },
    default: "standard",
  });
  // Shown only when PF2e Bestiary Tracking is active: the party's new Intel is revealed there too (#24).
  registerSetting(SETTINGS.bestiaryReveal, {
    name: "PF2E_COMBATER.Settings.BestiaryReveal.Name",
    hint: "PF2E_COMBATER.Settings.BestiaryReveal.Hint",
    scope: "world",
    config: globalThis.game?.modules?.get?.("pf2e-bestiary-tracking")?.active === true,
    type: Boolean,
    default: true,
  });
  registerSetting(SETTINGS.recallKnowledgeAuto, {
    name: "PF2E_COMBATER.Settings.RecallKnowledgeAuto.Name",
    hint: "PF2E_COMBATER.Settings.RecallKnowledgeAuto.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      off: "PF2E_COMBATER.Settings.RecallKnowledgeAuto.Off",
      standard: "PF2E_COMBATER.Settings.RecallKnowledgeAuto.Standard",
      broad: "PF2E_COMBATER.Settings.RecallKnowledgeAuto.Broad",
    },
    default: "off",
  });
  registerSetting(SETTINGS.recallKnowledgeForgetHours, {
    name: "PF2E_COMBATER.Settings.RecallKnowledgeForgetHours.Name",
    hint: "PF2E_COMBATER.Settings.RecallKnowledgeForgetHours.Hint",
    scope: "world",
    config: true,
    type: Number,
    default: 0,
  });
  registerSetting(SETTINGS.unmystifyOnIdentity, {
    name: "PF2E_COMBATER.Settings.UnmystifyOnIdentity.Name",
    hint: "PF2E_COMBATER.Settings.UnmystifyOnIdentity.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  registerSetting(SETTINGS.reactionsBeforeFirstTurn, {
    name: "PF2E_COMBATER.Settings.ReactionsBeforeFirstTurn.Name",
    hint: "PF2E_COMBATER.Settings.ReactionsBeforeFirstTurn.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  registerSetting(SETTINGS.reactionPrompts, {
    name: "PF2E_COMBATER.Settings.ReactionPrompts.Name",
    hint: "PF2E_COMBATER.Settings.ReactionPrompts.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      all: "PF2E_COMBATER.Settings.ReactionPrompts.Choices.All",
      players: "PF2E_COMBATER.Settings.ReactionPrompts.Choices.Players",
      off: "PF2E_COMBATER.Settings.ReactionPrompts.Choices.Off",
    },
    default: "all",
    onChange: () => Hooks.callAll("pf2e-combater.reactionPromptsChanged"),
  });
  registerSetting(SETTINGS.reactionPromptsPossible, {
    name: "PF2E_COMBATER.Settings.ReactionPromptsPossible.Name",
    hint: "PF2E_COMBATER.Settings.ReactionPromptsPossible.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  registerSetting(SETTINGS.reactionPromptsShown, {
    name: "PF2E_COMBATER.Settings.ReactionPromptsShown.Name",
    hint: "PF2E_COMBATER.Settings.ReactionPromptsShown.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => Hooks.callAll("pf2e-combater.reactionPromptsChanged"),
  });
  registerSetting(SETTINGS.auraPrompts, {
    name: "PF2E_COMBATER.Settings.AuraPrompts.Name",
    hint: "PF2E_COMBATER.Settings.AuraPrompts.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  registerSetting(SETTINGS.channelPrompt, {
    name: "PF2E_COMBATER.Settings.ChannelPrompt.Name",
    hint: "PF2E_COMBATER.Settings.ChannelPrompt.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });
  registerSetting(SETTINGS.combatTrackerActions, {
    name: "PF2E_COMBATER.Settings.CombatTrackerActions.Name",
    hint: "PF2E_COMBATER.Settings.CombatTrackerActions.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => {
      globalThis.ui?.combat?.render?.();
      globalThis.foundry?.applications?.instances?.get?.("pf2e-hud-tracker")?.render?.();
    },
  });
  registerSetting(SETTINGS.autoFillOnTurnStart, {
    name: "PF2E_COMBATER.Settings.AutoFillOnTurnStart.Name",
    hint: "PF2E_COMBATER.Settings.AutoFillOnTurnStart.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });
  if (globalThis.game?.system?.id === "sf2e") {
    for (const [key, scope, defaultValue] of SF2E_AUTOMATION_SETTINGS) {
      const label = key[0].toUpperCase() + key.slice(1);
      registerSetting(key, {
        name: `PF2E_COMBATER.Settings.${label}.Name`,
        hint: `PF2E_COMBATER.Settings.${label}.Hint`,
        scope,
        config: true,
        type: Boolean,
        default: defaultValue,
      });
    }
  }
  registerSetting("visionerCombatSettingsMigrated", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false,
  });
}

export async function migrateVisionerCombatSettings() {
  if (!game.user?.isActiveGM || !game.modules?.get?.("pf2e-visioner")?.active) return;
  if (setting("visionerCombatSettingsMigrated")) return;
  for (const key of [SETTINGS.flankingSizeRule, SETTINGS.raisePcShieldsWhenDefending, SETTINGS.enrageBarbariansAtCombatStart]) {
    try {
      const legacy = game.settings.get("pf2e-visioner", key);
      const current = setting(key);
      const defaultValue = key === SETTINGS.flankingSizeRule ? "raw" : false;
      if (legacy === undefined || legacy === defaultValue) continue;
      if (current === defaultValue && legacy !== "oppositeArcs") {
        await game.settings.set(MODULE_ID, key, legacy);
      }
      await game.settings.set("pf2e-visioner", key, defaultValue);
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not migrate Visioner combat setting ${key}:`, error);
      return;
    }
  }
  await game.settings.set(MODULE_ID, "visionerCombatSettingsMigrated", true);
}

export async function migrateDeprecatedFlankingRule() {
  if (!game.user?.isActiveGM) return;
  if (setting(SETTINGS.flankingSizeRule) === "oppositeArcs") {
    await game.settings.set(MODULE_ID, SETTINGS.flankingSizeRule, "raw");
  }
}

// GM can lock players out of the panel entirely; the GM's own access is never affected.
export function playerAccessAllowed() {
  if (game.user?.isGM === true) return true;
  try {
    return !game.settings.get(MODULE_ID, SETTINGS.disableForPlayers);
  } catch (_error) {
    return true;
  }
}

// Intel and Recall Knowledge stay with players when the rest of Combater is disabled for them: some
// tables use Combater only for what the party knows. Only the Intel component switches them off.
export function intelAccessAllowed() {
  return componentEnabled("intel");
}

// The user's own choice wins; otherwise players get the GM's default and the GM gets the planner.
export function trackerOnlyMode() {
  // The planner component is off for the whole world: only the tracker bar is left.
  if (!componentEnabled("planner")) return true;
  const own = settingOrDefault(SETTINGS.panelMode, "default");
  if (own === "tracker" || own === "full") return own === "tracker";
  return game.user?.isGM !== true && settingOrDefault(SETTINGS.playerPanelMode, "full") === "tracker";
}

export function setting(key) {
  return game.settings.get(MODULE_ID, key);
}

// Foundry finds a setting by scanning its storage and copies the value on every read, and a panel
// rebuild reads the same few settings thousands of times. Once the game is ready, simple values
// (booleans, numbers, strings) are remembered until any setting changes. Objects are never cached,
// so a caller can't change a shared copy.
const settingCache = new Map();
let settingCacheHooks = null;
let settingCacheStore = null;

function settingCacheActive() {
  const game = globalThis.game;
  if (game?.ready !== true) return false;
  const hooks = globalThis.Hooks;
  if (typeof hooks?.on !== "function") return false;
  if (settingCacheHooks !== hooks) {
    const clear = () => settingCache.clear();
    for (const hook of ["createSetting", "updateSetting", "deleteSetting", "clientSettingChanged"]) hooks.on(hook, clear);
    settingCacheHooks = hooks;
    settingCache.clear();
  }
  if (settingCacheStore !== game.settings) {
    settingCacheStore = game.settings;
    settingCache.clear();
  }
  return true;
}

export function clearSettingCache() {
  settingCache.clear();
}

export function settingOrDefault(key, fallback) {
  const cacheable = settingCacheActive();
  if (cacheable && settingCache.has(key)) {
    const value = settingCache.get(key);
    return value === undefined ? fallback : value;
  }
  try {
    const value = setting(key);
    if (cacheable && (value === undefined || value === null || typeof value !== "object")) settingCache.set(key, value);
    return value === undefined ? fallback : value;
  } catch (_error) {
    return fallback;
  }
}

export { SETTINGS };
