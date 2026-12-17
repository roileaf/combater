import { CLASS_TACTICS, SUBCLASS_TACTICS } from "./class-tactics-data/index.js";
import { INVOKE_RUNE_PRICE_BONUS, invokeRuneAverageDamage } from "./class-tactics-data/runesmith.js";
import { actorInBattleForm } from "./battle-forms.js";
import { distanceFromCenterToEntity, entityThreatReach } from "./battlefield-analysis.js";
import { strikeDamageScore } from "../engine/scoring/tactic-helpers.js";
import { hasExploitVulnerabilityMark } from "./exploit-vulnerability.js";
import { livingMarkedTarget, readTargetCombatState, targetHasMarkState, targetHasTokenMark } from "./combat-state.js";
import { pf2eTrait, t } from "../i18n.js";
import { slugify as normalize } from "../engine/action/text.js";

const MAX_CLASS_TACTIC_DELTA = 44;

export function coveredClassSlugs() {
  return Object.keys(CLASS_TACTICS).sort();
}

const ROLE_LABELS = {
  "area-damage": "area spells",
  buff: "support",
  "combat-utility": "combat utility",
  control: "control",
  damage: "damage",
  debuff: "debuffs",
  defense: "defense",
  "exploration-utility": "exploration utility",
  healing: "healing",
  "mobility-attack": "move-and-attack plays",
  mobility: "mobility",
  multiattack: "multiattack plays",
  "resource-recovery": "resource recovery",
  "save-damage": "save spells",
  setup: "setup",
  "stealth-defense": "stealth defense",
  summon: "summons",
  "sustain-control": "sustain control",
  transformation: "transformation",
};

function roleLabel(role) {
  const fallback = ROLE_LABELS[role] ?? role;
  if (!role) return fallback;
  return t(`ClassTactic.Role_${String(role).replace(/[^a-z0-9]+/gi, "_")}`, fallback);
}

function values(value) {
  if (Array.isArray(value)) return value;
  if (value instanceof Set) return Array.from(value);
  return value === undefined || value === null ? [] : [value];
}

function classSlugs(profile) {
  return [...new Set([
    ...values(profile?.classSlugs),
    profile?.classSlug,
    profile?.class,
  ].map(normalize).filter(Boolean))];
}

function subclassSlugs(profile) {
  return [...new Set([
    ...values(profile?.subclassSlugs),
    profile?.subclassSlug,
    ...values(profile?.subclasses).map((entry) => entry?.slug ?? entry?.name ?? entry),
    ...values(profile?.specializationSlugs),
    profile?.specializationSlug,
  ].map(normalize).filter(Boolean))];
}

// A caster built to fight with a weapon (magus, Warpriest, Battle Creed, Warrior muse, Battle
// oracle, Untamed druid): its weapon Strikes are a real option, not a fallback behind spells.
export function isWeaponFocusedCaster(profile) {
  const classes = classSlugs(profile);
  if (classes.some((slug) => Number(CLASS_TACTICS[slug]?.meleeStrike) > 0 && Number(CLASS_TACTICS[slug]?.spell) > 0)) return true;
  return subclassSlugs(profile).some((slug) => {
    const tactic = SUBCLASS_TACTICS[slug];
    if (!(Number(tactic?.meleeStrike) > 0)) return false;
    const required = [...values(tactic.classSlug), ...values(tactic.classSlugs)].map(normalize).filter(Boolean);
    return !required.length || required.some((entry) => classes.includes(entry));
  });
}

// The actor's class or subclass names this action as its own routine (a Drifter's Reloading
// Strike, a Pistolero's Raconteur's Reload): it is on-role whatever its weapon is.
export function isClassSignatureAction(profile, action) {
  const actionSlug = normalize(action?.tacticSlug ?? action?.activityProfile?.tacticSlug ?? action?.slug);
  if (!actionSlug) return false;
  const classes = classSlugs(profile);
  if (classes.some((slug) => Number(CLASS_TACTICS[slug]?.signatureActions?.[actionSlug]) > 0)) return true;
  return subclassSlugs(profile).some((slug) => {
    const tactic = SUBCLASS_TACTICS[slug];
    if (!(Number(tactic?.actions?.[actionSlug]) > 0)) return false;
    const required = [...values(tactic.classSlug), ...values(tactic.classSlugs)].map(normalize).filter(Boolean);
    return !required.length || required.some((entry) => classes.includes(entry));
  });
}

function clampDelta(value) {
  return Math.max(-MAX_CLASS_TACTIC_DELTA, Math.min(MAX_CLASS_TACTIC_DELTA, value));
}

function addDelta(parts, delta, label) {
  const number = Number(delta);
  if (!Number.isFinite(number) || number === 0) return;
  parts.push({ delta: number, label });
}

function entryMatches(value, patterns) {
  const normalizedPatterns = patterns.map(normalize);
  const entryValues = [
    value,
    value?.slug,
    value?.name,
    value?.label,
    value?.sourceId,
    value?.system?.slug?.value,
    value?.system?.slug,
    value?.system?.source?.value,
    value?.system?.source?.id,
  ].map(normalize).filter(Boolean);

  return entryValues.some((entry) =>
    normalizedPatterns.some((pattern) =>
      entry === pattern
        || entry === `effect-${pattern}`
        || entry.includes(pattern),
    ),
  );
}

function entityHasCondition(entity, patterns) {
  const conditions = entity?.conditions;
  if (!conditions) return false;
  if (Array.isArray(conditions)) return conditions.some((condition) => entryMatches(condition, patterns));
  const slugs = Array.isArray(conditions.slugs) ? conditions.slugs : [];
  return slugs.some((slug) => entryMatches(slug, patterns));
}

function entityHasEffect(entity, patterns) {
  return values(entity?.effects).some((effect) => entryMatches(effect, patterns));
}

function targetHasMark(target, patterns) {
  return Boolean(target && (entityHasCondition(target, patterns) || entityHasEffect(target, patterns)));
}

function actionHasNextAction(action, slug) {
  const nextAction = normalize(action?.activityProfile?.nextAction);
  const setupFor = values(action?.setupFor).map(normalize);
  return nextAction === slug || setupFor.includes(slug);
}

function addPlaybookDelta(parts, delta, reason) {
  const number = Number(delta);
  if (!Number.isFinite(number) || number === 0) return;
  parts.push({ delta: number, label: reason, reason });
}

function actionIn(actionSlug, slugs) {
  return slugs.includes(actionSlug);
}

function isStrikeSignal(signals) {
  return signals.includesStrike || signals.isMeleeStrike || signals.isRangedStrike;
}

function isDamageSignal(signals) {
  return isStrikeSignal(signals) || ["damage", "save-damage", "area-damage", "multiattack", "mobility-attack"].includes(signals.role);
}

function isSpellSignal(signals) {
  return signals.isSpell || [
    "damage",
    "save-damage",
    "area-damage",
    "control",
    "buff",
    "stealth-defense",
    "combat-utility",
    "sustain-control",
    "healing",
    "summon",
  ].includes(signals.role);
}

function profileHasState(profile, patterns) {
  return entityHasCondition(profile, patterns) || entityHasEffect(profile, patterns);
}

export function hasActiveStance(profile) {
  return values(profile?.combatState?.activeStances).length > 0 || profileHasState(profile, ["stance"]);
}

function contextAllies(signals) {
  return signals.context?.battlefield?.allies ?? signals.context?.allies ?? [];
}

function contextEnemyCount(signals) {
  return (signals.context?.battlefield?.enemies ?? signals.context?.enemies ?? signals.context?.battlefield?.targets ?? []).length;
}

function hasInjuredAlly(signals, threshold = 0.75) {
  return contextAllies(signals).some((ally) => Number(ally?.hpPercent) < threshold);
}

// Conditions whose own text makes the creature off-guard (Player Core: prone, grabbed, restrained,
// paralyzed, unconscious), so a Rogue's sneak attack applies against them too.
const OFF_GUARD_CONDITIONS = ["off-guard", "flat-footed", "prone", "grabbed", "restrained", "paralyzed", "unconscious"];
// Skill-check setups that inflict one of them on a success (as plan-state projects them).
const OFF_GUARD_CHECK_SETUPS = ["trip", "grapple"];

function targetIsOffGuard(target) {
  return targetHasMark(target, OFF_GUARD_CONDITIONS);
}

function targetMarked(target, patterns) {
  return targetHasMarkState(target, patterns[0]) || targetHasMark(target, patterns);
}

function activityIncludes(action) {
  return new Set(values(action?.activityProfile?.includes).map(normalize));
}

function addSubclassDeltas(currentClassSlug, actorClasses, parts, profile, action, signals, actionSlug) {
  const actorClassSet = new Set(actorClasses);
  const actionTraits = new Set(values(signals.traits).map(normalize));
  const actionIncludes = activityIncludes(action);

  for (const subclassSlug of subclassSlugs(profile)) {
    const tactic = SUBCLASS_TACTICS[subclassSlug];
    if (!tactic) continue;

    const requiredClasses = [
      ...values(tactic.classSlug),
      ...values(tactic.classSlugs),
    ].map(normalize).filter(Boolean);
    if (requiredClasses.length && !requiredClasses.some((slug) => actorClassSet.has(slug))) continue;
    if (requiredClasses.length && !requiredClasses.includes(currentClassSlug)) continue;

    const actionSpecificDelta = tactic.actions?.[actionSlug];
    const actionHasSubclassClassTrait = actionTraits.has(currentClassSlug);
    if (
      currentClassSlug === "wizard"
      && !signals.isSpell
      && !Number.isFinite(Number(actionSpecificDelta))
      && !actionHasSubclassClassTrait
    ) {
      continue;
    }

    const entries = [];
    const add = (delta, label) => {
      const number = Number(delta);
      if (!Number.isFinite(number) || number === 0) return;
      entries.push({ delta: number, label });
    };

    add(actionSpecificDelta, t("ClassTactic.LabelAction", "{label} action", { label: tactic.label }));
    add(tactic.roles?.[signals.role], roleLabel(signals.role));

    for (const [trait, delta] of Object.entries(tactic.traits ?? {})) {
      if (actionTraits.has(normalize(trait))) add(delta, t("ClassTactic.TraitFrag", "{trait} trait", { trait: pf2eTrait(trait, trait) }));
    }
    for (const [include, delta] of Object.entries(tactic.activity ?? {})) {
      if (actionIncludes.has(normalize(include))) add(delta, t("ClassTactic.IncludeAction", "{include} action", { include }));
    }

    if (signals.isSpell) add(tactic.spell, t("ClassTactic.Spells", "spells"));
    if (signals.isImpulse) add(tactic.impulseAction, t("ClassTactic.Impulses", "impulses"));
    if (signals.isMeleeStrike) add(tactic.meleeStrike, t("ClassTactic.MeleeStrikes", "melee Strikes"));
    if (signals.isRangedStrike) add(tactic.rangedStrike, t("ClassTactic.RangedStrikes", "ranged Strikes"));
    if (signals.includesStrike) add(tactic.includesStrike, t("ClassTactic.StrikeActivities", "Strike activities"));
    if (signals.reloadBeforeStrike) add(tactic.reloadBeforeStrike, t("ClassTactic.ReloadAttacks", "reload attacks"));
    if (signals.consumable) add(tactic.consumable, t("ClassTactic.Consumables", "consumables"));

    const delta = entries.reduce((sum, entry) => sum + entry.delta, 0);
    if (!delta) continue;

    const label = tactic.reason
      ?? t("ClassTactic.Favors", "{label} favors {items}.", { label: tactic.label, items: [...new Set(entries.map((entry) => entry.label))].slice(0, 2).join(t("ClassTactic.And", " and ")) });
    const clamped = Math.max(-36, Math.min(36, delta));
    addPlaybookDelta(parts, clamped, label);
    // The subclass's own action (a way's deed, a doctrine's signature) is marked so the class cap
    // cannot flatten it against the class's generic actions.
    const own = Number(actionSpecificDelta);
    if (Number.isFinite(own) && own > 0 && parts.length) parts[parts.length - 1].ownAction = Math.min(own, Math.max(0, clamped));
  }
}

// A healing elixir or potion is worth the push by its own patient's need: dying or at a quarter HP
// in full, half HP some, a healthier ally who can act for herself nothing. Without a known patient,
// any ally under 75% as before.
function alchemistHealingDelta(signals) {
  const patient = signals.target;
  const percent = Number(patient?.hpPercent);
  if (!patient || !Number.isFinite(percent)) return hasInjuredAlly(signals) ? 22 : 12;
  if (targetHasMark(patient, ["dying"]) || percent <= 0.25) return 22;
  return percent <= 0.5 ? 8 : 0;
}

function alchemistPlaybook(parts, profile, action, signals, actionSlug) {
  const state = profile?.combatState ?? {};
  const mutagenActive = state.mutagenActive === true || profileHasState(profile, ["mutagen"]);

  if (actionSlug === "quick-alchemy") {
    addPlaybookDelta(parts, 34, t("ClassTactic.QuickAlchemyCreatesTheRight", "Quick Alchemy creates the right tool for the turn."));
  }
  if (actionSlug === "quick-bomber" || action?.activityProfile?.bomb === true) {
    addPlaybookDelta(parts, 24, t("ClassTactic.AlchemistBombActionsConvertReagents", "Alchemist bomb actions convert reagents into immediate damage."));
  }
  if (actionSlug.includes("mutagen") || action?.activityProfile?.mutagen === true) {
    addPlaybookDelta(parts, mutagenActive ? -36 : 18, mutagenActive ? t("ClassTactic.MutagenEffectAlreadyActive", "Mutagen effect already active.") : t("ClassTactic.MutagenCanSetUpBetter", "Mutagen can set up better alchemical offense."));
  }
  if (signals.consumable) {
    addPlaybookDelta(parts, signals.role === "healing" ? alchemistHealingDelta(signals) : 12, t("ClassTactic.AlchemistWantsConsumablesAndAlchemical", "Alchemist wants consumables and alchemical tools online."));
  }
  if (signals.isMeleeStrike) {
    addPlaybookDelta(parts, -12, t("ClassTactic.AlchemistMeleeStrikeIsUsually", "Alchemist melee Strike is usually fallback damage."));
  }
}

function animistPlaybook(parts, _profile, action, signals, actionSlug) {
  if (actionSlug.includes("apparition") || actionSlug === "circle-of-spirits") {
    addPlaybookDelta(parts, 22, t("ClassTactic.AnimistApparitionActionsSetUp", "Animist apparition actions set up spirit magic."));
  }
  if (actionSlug === "grudge-strike") {
    addPlaybookDelta(parts, isStrikeSignal(signals) ? 18 : 8, t("ClassTactic.GrudgeStrikeIsTheAnimist", "Grudge Strike is the Animist martial payoff."));
  }
  if (signals.isSpell) {
    addPlaybookDelta(parts, 10, t("ClassTactic.AnimistShouldLeanOnApparition", "Animist should lean on apparition spells over basic Strikes."));
  }
}

function barbarianPlaybook(parts, profile, _action, signals, actionSlug) {
  // Whole word: "rage" is inside "courageous-anthem".
  const raging = profile?.combatState?.rageActive === true
    || values(profile?.effects).some((effect) => /(?:^|[^a-z0-9])rage(?:[^a-z0-9]|$)/.test(normalize(effect?.slug ?? effect?.name ?? effect)));

  if (actionSlug === "rage") {
    addPlaybookDelta(parts, raging ? -90 : 44, raging ? t("ClassTactic.RageIsAlreadyActive", "Rage is already active.") : t("ClassTactic.BarbarianWantsRageBeforeAttacking", "Barbarian wants Rage before attacking."));
  }
  if (actionSlug === "renewed-vigor") {
    addPlaybookDelta(parts, raging ? 18 : -28, raging ? t("ClassTactic.RenewedVigorPaysOffActive", "Renewed Vigor pays off active Rage.") : t("ClassTactic.RenewedVigorWantsRageActive", "Renewed Vigor wants Rage active first."));
  }
  if (isStrikeSignal(signals) || signals.role === "mobility-attack") {
    addPlaybookDelta(parts, raging ? 24 : -10, raging ? t("ClassTactic.RageMakesBarbarianAttacksStronger", "Rage makes Barbarian attacks stronger.") : t("ClassTactic.BarbarianAttacksWantRageFirst", "Barbarian attacks want Rage first."));
  }
}

function bardPlaybook(parts, profile, action, signals, actionSlug) {
  const state = profile?.combatState ?? {};
  const compositionActive = state.compositionActive === true || profileHasState(profile, ["composition", "anthem", "inspire-courage"]);
  const lingeringActive = state.lingeringCompositionActive === true || profileHasState(profile, ["lingering-composition"]);
  const composition = actionSlug.includes("anthem")
    || actionSlug.includes("composition")
    || actionSlug.startsWith("courageous-")
    || action?.activityProfile?.composition === true;

  if (actionSlug === "lingering-composition") {
    addPlaybookDelta(parts, lingeringActive ? -36 : 24, lingeringActive ? t("ClassTactic.LingeringCompositionIsAlreadyActive", "Lingering Composition is already active.") : t("ClassTactic.LingeringCompositionExtendsBardSupport", "Lingering Composition extends Bard support."));
  }
  if (composition && actionSlug !== "lingering-composition") {
    addPlaybookDelta(parts, compositionActive ? -18 : 28, compositionActive ? t("ClassTactic.ACompositionIsAlreadyActive", "A composition is already active; avoid redundant anthem spam.") : t("ClassTactic.BardCompositionShouldAnchorThe", "Bard composition should anchor the turn."));
  }
  if (signals.role === "buff" && contextAllies(signals).length) {
    addPlaybookDelta(parts, 14, t("ClassTactic.BardSupportIsStrongestWith", "Bard support is strongest with allies in the fight."));
  }
}

function championPlaybook(parts, profile, action, signals, actionSlug) {
  const state = profile?.combatState ?? {};
  const smiteActive = state.smiteActive === true || profileHasState(profile, ["smite"]);

  if (actionSlug === "smite") {
    addPlaybookDelta(parts, smiteActive ? -44 : 26, smiteActive ? t("ClassTactic.SmiteIsAlreadyActive", "Smite is already active.") : t("ClassTactic.SmiteSetsUpChampionPunishment", "Smite sets up Champion punishment."));
  }
  if (actionSlug === "lay-on-hands" || (signals.role === "healing" && action?.activityProfile?.focus)) {
    addPlaybookDelta(parts, hasInjuredAlly(signals, 0.8) ? 30 : 8, t("ClassTactic.ChampionHealingProtectsWoundedAllies", "Champion healing protects wounded allies."));
  }
  if (signals.role === "defense" || actionSlug === "raise-a-shield") {
    addPlaybookDelta(parts, 16, t("ClassTactic.ChampionDefenseKeepsPressureOff", "Champion defense keeps pressure off allies."));
  }
  if (isStrikeSignal(signals) && smiteActive) {
    addPlaybookDelta(parts, 16, t("ClassTactic.SmiteMakesThisChampionAttack", "Smite makes this Champion attack better."));
  }
}

function clericPlaybook(parts, _profile, action, signals, actionSlug) {
  if (signals.role === "healing") {
    addPlaybookDelta(parts, hasInjuredAlly(signals, 0.85) ? 34 : 10, t("ClassTactic.ClericShouldStabilizeWoundedAllies", "Cleric should stabilize wounded allies."));
  }
  if (actionSlug === "channel-smite") {
    addPlaybookDelta(parts, 24, t("ClassTactic.ChannelSmiteConvertsDivinePower", "Channel Smite converts divine power into a Strike."));
  }
  if (actionSlug === "raise-symbol" || actionSlug === "divine-infusion" || action?.activityProfile?.spellBuff) {
    addPlaybookDelta(parts, 16, t("ClassTactic.ClericSupportActionSetsUp", "Cleric support action sets up the next divine payoff."));
  }
}

function commanderPlaybook(parts, _profile, _action, signals, actionSlug) {
  const allyCount = contextAllies(signals).length;
  const commandAction = actionIn(actionSlug, [
    "strike-hard",
    "pincer-attack",
    "ready-aim-fire",
    "shields-up",
    "gather-to-me",
    "coordinating-maneuvers",
    "take-the-high-ground",
    "seek-and-destroy",
    "for-talamandor-for-freedom",
  ]);

  if (commandAction || signals.role === "buff") {
    addPlaybookDelta(parts, allyCount ? 28 : -30, allyCount ? t("ClassTactic.CommanderTacticsAreHighValue", "Commander tactics are high value with allies to command.") : t("ClassTactic.CommanderTacticsNeedAlliesTo", "Commander tactics need allies to command."));
  }
  if (signals.role === "mobility" && allyCount) {
    addPlaybookDelta(parts, 14, t("ClassTactic.CommanderMovementTacticsImproveAlly", "Commander movement tactics improve ally positioning."));
  }
}

function druidPlaybook(parts, profile, _action, signals, actionSlug) {
  // actorInBattleForm reads pf2e's battleForm flag first, then named battle-form effects; a bare "form"
  // substring also matched Gaseous Form, Perform and Formation effects.
  const inForm = actorInBattleForm(profile) || hasActiveStance(profile);

  if (actionSlug === "wild-shape") {
    addPlaybookDelta(parts, inForm ? -40 : 26, inForm ? t("ClassTactic.BattleFormIsAlreadyActive", "Battle form is already active.") : t("ClassTactic.WildShapeOpensDruidMartial", "Wild Shape opens Druid martial options."));
  }
  if (actionSlug === "form-control") {
    addPlaybookDelta(parts, inForm ? 18 : -24, inForm ? t("ClassTactic.FormControlExtendsActiveWild", "Form Control extends active Wild Shape.") : t("ClassTactic.FormControlWantsAForm", "Form Control wants a form active first."));
  }
  if (signals.role === "healing" && hasInjuredAlly(signals)) {
    addPlaybookDelta(parts, 18, t("ClassTactic.DruidHealingHelpsStabilizeThe", "Druid healing helps stabilize the front line."));
  }
  if (signals.isSpell && ["area-damage", "control", "summon"].includes(signals.role)) {
    addPlaybookDelta(parts, 12, t("ClassTactic.DruidSpellListRewardsTerrain", "Druid spell list rewards terrain control and area pressure."));
  }
}

function exemplarPlaybook(parts, profile, _action, signals, actionSlug) {
  const immanenceActive = profileHasState(profile, ["immanence", "ikon"]);

  if (actionSlug === "shift-immanence") {
    addPlaybookDelta(parts, 24, t("ClassTactic.ShiftImmanenceSetsUpThe", "Shift Immanence sets up the right ikon."));
  }
  if (actionSlug === "spark-transcendence") {
    addPlaybookDelta(parts, immanenceActive ? 30 : 16, immanenceActive ? t("ClassTactic.SparkTranscendencePaysOffActive", "Spark Transcendence pays off active immanence.") : t("ClassTactic.SparkTranscendenceIsExemplarS", "Spark Transcendence is Exemplar's main class payoff."));
  }
  if (isDamageSignal(signals)) {
    addPlaybookDelta(parts, 10, t("ClassTactic.ExemplarWantsClassDamagePayoffs", "Exemplar wants class damage payoffs over filler."));
  }
}

function fighterPlaybook(parts, _profile, action, signals, actionSlug) {
  if (actionIn(actionSlug, ["power-attack", "vicious-swing", "double-slice", "intimidating-strike", "knockdown", "snagging-strike"])) {
    addPlaybookDelta(parts, 22, t("ClassTactic.FighterClassStrikeIsStronger", "Fighter class Strike is stronger than a plain Strike."));
  }
  if (signals.role === "setup" && action?.activityProfile?.appliesCondition) {
    addPlaybookDelta(parts, 14, t("ClassTactic.FighterSetupCanMakeFollow", "Fighter setup can make follow-up Strikes more reliable."));
  }
  if (actionSlug === "reactive-strike") {
    addPlaybookDelta(parts, -30, t("ClassTactic.ReactiveStrikeIsTriggerBased", "Reactive Strike is trigger-based, not normal turn filler."));
  }
}

// Taunt (AoN Actions 3304) draws the enemy's attacks off your allies: worth most when it is on the enemy
// within a Step of its reach of a badly wounded ally. Positions are needed; without them, nothing extra.
export function tauntProtectionValue(context, target) {
  const targetCenter = target?.center ?? target?.token?.center;
  if (!targetCenter) return 0;
  const reach = entityThreatReach(target);
  let lowest = 1;
  for (const ally of context?.battlefield?.allies ?? context?.allies ?? []) {
    const hpPercent = Number(ally?.hpPercent);
    const center = ally?.center ?? ally?.token?.center;
    if (!center || !Number.isFinite(hpPercent) || hpPercent <= 0) continue;
    if (distanceFromCenterToEntity(context, center, target) <= reach + 5) lowest = Math.min(lowest, hpPercent);
  }
  return Math.round(Math.min(40, 60 * (1 - lowest)));
}

function tauntProtectionDelta(signals) {
  return tauntProtectionValue(signals.context, signals.target);
}

function guardianPlaybook(parts, _profile, action, signals, actionSlug) {
  const target = signals.target;
  const taunted = targetMarked(target, ["taunt", "taunted"]);
  const tauntAction = actionSlug === "taunt" || actionSlug === "shielding-taunt"
    || normalize(action?.activityProfile?.targetMark ?? "") === "taunted";

  if (tauntAction) {
    addPlaybookDelta(parts, taunted ? -54 : 40, taunted ? t("ClassTactic.TargetIsAlreadyTaunted", "Target is already taunted.") : t("ClassTactic.GuardianWantsTauntBeforeDefensive", "Guardian wants Taunt before defensive payoffs."));
    const protection = taunted ? 0 : tauntProtectionDelta(signals);
    if (protection > 0) {
      addPlaybookDelta(parts, protection, t("ClassTactic.TauntProtectsWoundedAlly", "Taunt draws this enemy off a badly wounded ally."));
      // Rides above the class cap: who the Taunt protects is the point of it, not a generic class bonus.
      parts[parts.length - 1].ownAction = protection;
    }
  }
  if (signals.role === "defense" || actionSlug === "intercept-attack" || actionSlug === "raise-a-shield") {
    addPlaybookDelta(parts, 22, t("ClassTactic.GuardianDefenseProtectsAlliesAnd", "Guardian defense protects allies and controls enemy focus."));
  }
  if (signals.role === "control" && taunted) {
    addPlaybookDelta(parts, 12, t("ClassTactic.TauntedTargetIsEasierTo", "Taunted target is easier to punish with Guardian control."));
  }
}

function gunslingerPlaybook(parts, _profile, action, signals, actionSlug) {
  const reloadAction = actionSlug.includes("reload") || action?.activityProfile?.reload || action?.activityProfile?.reloadBeforeStrike;

  if (reloadAction) {
    addPlaybookDelta(parts, 28, t("ClassTactic.GunslingerReloadActionKeepsRanged", "Gunslinger reload action keeps ranged offense online."));
  }
  if (signals.isRangedStrike || signals.reloadBeforeStrike) {
    addPlaybookDelta(parts, 18, t("ClassTactic.GunslingerWantsRangedStrikeLines", "Gunslinger wants ranged Strike lines over melee fallback."));
  }
  if (signals.isMeleeStrike) {
    addPlaybookDelta(parts, -18, t("ClassTactic.GunslingerMeleeStrikeIsFallback", "Gunslinger melee Strike is fallback only."));
  }
}

function inventorPlaybook(parts, profile, _action, signals, actionSlug) {
  const state = profile?.combatState ?? {};
  const overdrive = state.overdriveActive === true || profileHasState(profile, ["overdrive"]);
  const unstableUsed = state.unstableUsed === true || profileHasState(profile, ["unstable"]);

  if (actionSlug === "overdrive") {
    addPlaybookDelta(parts, overdrive ? -70 : 42, overdrive ? t("ClassTactic.OverdriveIsAlreadyActive", "Overdrive is already active.") : t("ClassTactic.InventorWantsOverdriveBeforeAttacking", "Inventor wants Overdrive before attacking."));
  }
  if (actionSlug === "explode" || actionSlug.includes("unstable") || actionSlug === "searing-restoration") {
    addPlaybookDelta(parts, unstableUsed ? -30 : 18, unstableUsed ? t("ClassTactic.UnstableActionMayAlreadyBe", "Unstable action may already be spent.") : t("ClassTactic.UnstableActionCanBeA", "Unstable action can be a strong Inventor payoff."));
  }
  if (isDamageSignal(signals)) {
    addPlaybookDelta(parts, overdrive ? 22 : -8, overdrive ? t("ClassTactic.OverdriveBoostsInventorAttacks", "Overdrive boosts Inventor attacks.") : t("ClassTactic.InventorAttacksWantOverdriveFirst", "Inventor attacks want Overdrive first."));
  }
}

function monkPlaybook(parts, profile, action, signals, actionSlug) {
  const stanceActive = hasActiveStance(profile);
  const stanceAction = action?.activityProfile?.stance === true || actionSlug.includes("stance");

  if (stanceAction) {
    addPlaybookDelta(parts, stanceActive ? -42 : 26, stanceActive ? t("ClassTactic.AStanceIsAlreadyActive", "A stance is already active.") : t("ClassTactic.MonkStanceSetsUpBetter", "Monk stance sets up better attacks."));
  }
  if (actionSlug === "flurry-of-blows" || signals.role === "multiattack") {
    addPlaybookDelta(parts, 34, t("ClassTactic.FlurryStyleActionIsMonk", "Flurry-style action is Monk's efficient attack routine."));
  }
  if (actionSlug === "ki-strike") {
    addPlaybookDelta(parts, 20, t("ClassTactic.KiStrikeSetsUpMonk", "Ki Strike sets up Monk burst damage."));
  }
}

function oraclePlaybook(parts, profile, _action, signals, actionSlug) {
  const curseActive = profile?.combatState?.curseActive === true || profileHasState(profile, ["cursebound", "oracular-curse", "curse"]);

  if (actionIn(actionSlug, ["foretell-harm", "whispers-of-weakness", "debilitating-dichotomy", "nudge-the-scales"])) {
    addPlaybookDelta(parts, curseActive ? 22 : 14, curseActive ? t("ClassTactic.OracleCurseStateMakesRevelation", "Oracle curse state makes revelation payoffs matter.") : t("ClassTactic.OracleRevelationActionIsA", "Oracle revelation action is a class payoff."));
  }
  if (signals.role === "healing" && hasInjuredAlly(signals)) {
    addPlaybookDelta(parts, 18, t("ClassTactic.OracleHealingCanStabilizeAllies", "Oracle healing can stabilize allies despite curse pressure."));
  }
}

function psychicPlaybook(parts, profile, _action, signals, actionSlug) {
  const unleashed = profile?.combatState?.unleashPsycheActive === true || profileHasState(profile, ["unleash-psyche"]);

  if (actionSlug === "unleash-psyche") {
    addPlaybookDelta(parts, unleashed ? -80 : 44, unleashed ? t("ClassTactic.PsycheIsAlreadyUnleashed", "Psyche is already unleashed.") : t("ClassTactic.PsychicWantsUnleashPsycheBefore", "Psychic wants Unleash Psyche before burst spells."));
  }
  if (actionIn(actionSlug, ["psi-burst", "restore-the-mind"]) || (signals.isSpell && ["damage", "save-damage", "area-damage"].includes(signals.role))) {
    addPlaybookDelta(parts, unleashed ? 24 : -8, unleashed ? t("ClassTactic.UnleashedPsycheBoostsPsychicBurst", "Unleashed Psyche boosts Psychic burst actions.") : t("ClassTactic.PsychicBurstWantsUnleashPsyche", "Psychic burst wants Unleash Psyche first when available."));
  }
}

function roguePlaybook(parts, _profile, action, signals, actionSlug) {
  const offGuard = targetIsOffGuard(signals.target);
  const createsOpening = actionIn(actionSlug, ["feint", "create-a-diversion", "twin-feint", "analyze-weakness", ...OFF_GUARD_CHECK_SETUPS])
    || OFF_GUARD_CONDITIONS.includes(normalize(action?.activityProfile?.appliesCondition ?? ""))
    || action?.activityProfile?.acPenalty;

  if (createsOpening) {
    addPlaybookDelta(parts, offGuard ? -18 : 30, offGuard ? t("ClassTactic.TargetIsAlreadyOffGuard", "Target is already off-guard.") : t("ClassTactic.RogueWantsOffGuardBefore", "Rogue wants off-guard before damage."));
  }
  if (actionSlug === "poison-weapon") {
    addPlaybookDelta(parts, 18, t("ClassTactic.PoisonWeaponSetsUpRogue", "Poison Weapon sets up Rogue Strike damage."));
  }
  if (isDamageSignal(signals)) {
    addPlaybookDelta(parts, offGuard ? 24 : -10, offGuard ? t("ClassTactic.OffGuardTargetEnablesRogue", "Off-guard target enables Rogue payoff damage.") : t("ClassTactic.RogueDamageWantsOffGuard", "Rogue damage wants off-guard first."));
  }
}

function runesmithPlaybook(parts, profile, _action, signals, actionSlug) {
  const traced = targetMarked(signals.target, ["traced-rune", "trace-rune", "etched-rune", "rune"]);

  if (actionSlug === "trace-rune" || actionSlug === "etched-rune") {
    addPlaybookDelta(parts, traced ? -42 : 36, traced ? t("ClassTactic.TargetAlreadyHasARune", "Target already has a rune traced.") : t("ClassTactic.RunesmithWantsARuneTraced", "Runesmith wants a rune traced before invoking."));
  }
  if (actionSlug === "invoke-rune" || signals.role === "damage" || signals.role === "control") {
    addPlaybookDelta(parts, traced ? 26 : -12, traced ? t("ClassTactic.InvokeRunePaysOffA", "Invoke Rune pays off a traced rune.") : t("ClassTactic.InvokeRuneWantsATraced", "Invoke Rune wants a traced rune first."));
  }
  // The rune's own damage counts only once a rune is on the target: no free Invoke damage.
  if (actionSlug === "invoke-rune" && traced) {
    const average = invokeRuneAverageDamage(profile?.level);
    // Rides above the class cap like a subclass action: the cap would otherwise swallow the damage the rune deals.
    const damageDelta = Math.round(strikeDamageScore(average) + INVOKE_RUNE_PRICE_BONUS);
    addPlaybookDelta(parts, damageDelta, t("ClassTactic.InvokeRuneDamage", "Invoke Rune deals about {amount} damage.", { amount: Math.round(average) }));
    if (parts.length) parts[parts.length - 1].ownAction = damageDelta;
  }
}

function sorcererPlaybook(parts, _profile, action, signals, actionSlug) {
  if (actionIn(actionSlug, ["bloodline-conduit", "energy-fusion"]) || action?.activityProfile?.spellBuff) {
    addPlaybookDelta(parts, 20, t("ClassTactic.SorcererClassActionSetsUp", "Sorcerer class action sets up stronger spell output."));
  }
  if (signals.isSpell && ["damage", "save-damage", "area-damage"].includes(signals.role)) {
    addPlaybookDelta(parts, 16, t("ClassTactic.SorcererShouldLeanIntoSpell", "Sorcerer should lean into spell damage."));
  }
  if (signals.isMeleeStrike) {
    addPlaybookDelta(parts, -18, t("ClassTactic.SorcererMeleeStrikeIsFallback", "Sorcerer melee Strike is fallback only."));
  }
}

function summonerPlaybook(parts, profile, _action, signals, actionSlug) {
  const eidolonActive = profile?.combatState?.eidolonManifested === true || profileHasState(profile, ["eidolon-manifested", "manifest-eidolon", "eidolon"]);

  if (actionSlug === "manifest-eidolon") {
    addPlaybookDelta(parts, eidolonActive ? -80 : 44, eidolonActive ? t("ClassTactic.EidolonIsAlreadyManifested", "Eidolon is already manifested.") : t("ClassTactic.SummonerWantsEidolonManifestedFirst", "Summoner wants Eidolon manifested first."));
  }
  if (actionIn(actionSlug, ["act-together", "tandem-movement", "tandem-strike", "defend-summoner", "transpose"])) {
    addPlaybookDelta(parts, eidolonActive ? 30 : -28, eidolonActive ? t("ClassTactic.TandemActionPaysOffManifested", "Tandem action pays off manifested Eidolon.") : t("ClassTactic.TandemActionWantsEidolonManifested", "Tandem action wants Eidolon manifested first."));
  }
  if (signals.isSpell && eidolonActive) {
    addPlaybookDelta(parts, 8, t("ClassTactic.SummonerSpellsPairWellWith", "Summoner spells pair well with an active Eidolon."));
  }
}

function witchPlaybook(parts, _profile, _action, signals, actionSlug) {
  const hex = actionSlug.includes("hex") || signals.role === "debuff";

  if (actionSlug === "split-hex") {
    addPlaybookDelta(parts, contextEnemyCount(signals) >= 2 ? 24 : -18, contextEnemyCount(signals) >= 2 ? t("ClassTactic.SplitHexHasMultipleEnemies", "Split Hex has multiple enemies to punish.") : t("ClassTactic.SplitHexWantsMultipleValid", "Split Hex wants multiple valid enemies."));
  }
  if (hex) {
    addPlaybookDelta(parts, 24, t("ClassTactic.WitchHexesAreStrongClass", "Witch hexes are strong class pressure."));
  }
  if (actionSlug === "sympathetic-strike" || isStrikeSignal(signals)) {
    addPlaybookDelta(parts, -6, t("ClassTactic.WitchStrikesAreUsuallySetup", "Witch Strikes are usually setup or fallback."));
  }
}

function wizardPlaybook(parts, _profile, action, signals, actionSlug) {
  if (actionSlug === "drain-bonded-item" || action?.activityProfile?.recoversSpellResource) {
    addPlaybookDelta(parts, 20, t("ClassTactic.WizardResourceRecoveryCanRestore", "Wizard resource recovery can restore a key spell."));
  }
  if (action?.activityProfile?.spellBuff || actionIn(actionSlug, ["bond-conservation", "spell-protection-array", "convincing-illusion"])) {
    addPlaybookDelta(parts, 16, t("ClassTactic.WizardClassActionSetsUp", "Wizard class action sets up better spell value."));
  }
  if (signals.isSpell && ["control", "area-damage", "save-damage"].includes(signals.role)) {
    addPlaybookDelta(parts, 18, t("ClassTactic.WizardShouldPrioritizeHighImpact", "Wizard should prioritize high-impact spells."));
  }
  if (signals.isMeleeStrike) {
    addPlaybookDelta(parts, -18, t("ClassTactic.WizardMeleeStrikeIsFallback", "Wizard melee Strike is fallback only."));
  }
}

function flankStrikeIsImpulse(action) {
  const traits = values(action?.item?.system?.traits?.value ?? action?.traits).map(normalize);
  return traits.includes("impulse");
}

function kineticistPlaybook(parts, profile, action, signals, actionSlug) {
  const state = profile?.combatState ?? {};
  const auraActive = state.kineticistAuraActive === true || state.channelElementsActive === true;
  const isImpulse = signals.isImpulse || actionSlug === "elemental-blast";
  const traitSet = new Set(values(signals.traits).map(normalize));
  const overflow = action?.activityProfile?.overflow === true || traitSet.has("overflow");

  if (actionSlug === "channel-elements") {
    if (auraActive) {
      addPlaybookDelta(parts, -80, t("ClassTactic.KineticAuraAlreadyActiveChannel", "Kinetic aura already active; Channel Elements is redundant."));
    } else {
      addPlaybookDelta(parts, 38, t("ClassTactic.ChannelElementsOpensKineticAura", "Channel Elements opens kinetic aura for impulses."));
    }
  }

  // A protective stance impulse (Air Shroud, Thermal Nimbus: nothing for your own attacks) is not
  // this turn's offence: the impulse bonuses below must not lift it over a blast.
  const protectiveStance = isImpulse && action?.activityProfile?.stance === true && action?.role === "defense";
  if (protectiveStance) {
    addPlaybookDelta(parts, -50, t("ClassTactic.ProtectiveStanceNotOffence", "A protective stance adds nothing to this turn's attacks."));
  }

  if (isImpulse && actionSlug !== "channel-elements" && !protectiveStance) {
    if (auraActive) {
      addPlaybookDelta(parts, 12, t("ClassTactic.KineticAuraActiveImpulsesAre", "Kinetic aura active; impulses are online."));
      if (overflow) addPlaybookDelta(parts, 18, t("ClassTactic.OverflowImpulseSpendsTheAura", "Overflow impulse spends the aura for a strong payoff."));
    } else if (state.kineticistAuraActive === false || state.channelElementsActive === false) {
      addPlaybookDelta(parts, -44, t("ClassTactic.ImpulseWantsChannelElementsActive", "Impulse wants Channel Elements active first."));
    }
  }

  // A Stride to Flank built on a Strike that isn't an impulse (the plain Unarmed Attack) sets up a
  // fist the kineticist won't throw: its offence is the blast, which reaches from where it stands.
  // Walking into melee for that off-guard trades safety for little.
  if (action?.activityProfile?.setsUpFlank === true && !flankStrikeIsImpulse(action)) {
    addPlaybookDelta(parts, -30, t("ClassTactic.KineticistFlankForFist", "A kineticist blasts from range; flanking for an Unarmed Attack isn't worth walking into melee."));
  }

  if (
    actionSlug === "weapon-infusion"
    || actionSlug === "two-element-infusion"
    || actionHasNextAction(action, "elemental-blast")
  ) {
    addPlaybookDelta(parts, auraActive ? 20 : 8, t("ClassTactic.InfusionSetsUpTheNext", "Infusion sets up the next Elemental Blast."));
  }
}

function magusPlaybook(parts, profile, action, signals, actionSlug) {
  const state = profile?.combatState ?? {};
  const isSpellstrike = actionSlug === "spellstrike" || action?.activityProfile?.spellstrike === true;
  const recharge = actionSlug === "recharge-spellstrike" || action?.activityProfile?.rechargeSpellstrike === true;

  if (isSpellstrike) {
    if (state.spellstrikeNeedsRecharge === true || state.spellstrikeCharged === false) {
      addPlaybookDelta(parts, -120, t("ClassTactic.SpellstrikeNeedsRechargeBeforeUse", "Spellstrike needs recharge before use."));
    } else if (state.spellstrikeCharged === true) {
      addPlaybookDelta(parts, 42, t("ClassTactic.SpellstrikeIsCharged", "Spellstrike is charged."));
    } else {
      addPlaybookDelta(parts, 18, t("ClassTactic.SpellstrikeIsMagusMainPayoff", "Spellstrike is Magus' main payoff."));
    }
  }

  if (recharge) {
    if (state.spellstrikeNeedsRecharge === true || state.spellstrikeCharged === false) {
      addPlaybookDelta(parts, 44, t("ClassTactic.RechargeSpellstrikeRestoresMagusMain", "Recharge Spellstrike restores Magus' main payoff."));
    } else if (state.spellstrikeCharged === true) {
      addPlaybookDelta(parts, -80, t("ClassTactic.SpellstrikeIsAlreadyCharged", "Spellstrike is already charged."));
    }
  }

  if (actionSlug === "arcane-cascade") {
    if (state.arcaneCascadeActive) {
      addPlaybookDelta(parts, -70, t("ClassTactic.ArcaneCascadeIsAlreadyActive", "Arcane Cascade is already active."));
    } else {
      addPlaybookDelta(parts, 18, t("ClassTactic.ArcaneCascadeSetsUpMagus", "Arcane Cascade sets up Magus follow-up damage."));
    }
  }

  if (!isSpellstrike && (signals.includesStrike || signals.isMeleeStrike || signals.isRangedStrike) && state.spellstrikeCharged === true) {
    addPlaybookDelta(parts, -10, t("ClassTactic.ChargedMagusUsuallyWantsSpellstrike", "Charged Magus usually wants Spellstrike over a plain Strike."));
  }
}

function thaumaturgePlaybook(parts, profile, action, signals, actionSlug) {
  const target = signals.target;
  const state = profile?.combatState ?? {};
  const targetState = readTargetCombatState(target);
  const exploited = targetState.exploited || hasExploitVulnerabilityMark(target);

  if (actionSlug === "exploit-vulnerability") {
    if (exploited) {
      addPlaybookDelta(parts, -90, t("ClassTactic.TargetIsAlreadyExploited", "Target is already exploited."));
    } else {
      addPlaybookDelta(parts, 42, t("ClassTactic.ExploitVulnerabilityShouldComeBefore", "Exploit Vulnerability should come before Thaumaturge attacks."));
    }
  }

  if (actionSlug === "intensify-vulnerability") {
    if (exploited) {
      addPlaybookDelta(parts, 28, t("ClassTactic.IntensifyVulnerabilityPaysOffAn", "Intensify Vulnerability pays off an exploited target."));
    } else {
      addPlaybookDelta(parts, -60, t("ClassTactic.IntensifyWantsAnExploitedTarget", "Intensify wants an exploited target first."));
    }
  }

  if (signals.includesStrike || signals.isMeleeStrike || signals.isRangedStrike || signals.role === "damage") {
    if (exploited) {
      addPlaybookDelta(parts, 24, t("ClassTactic.ExploitedTargetMakesThaumaturgeDamage", "Exploited target makes Thaumaturge damage better."));
    } else if (state.exploitVulnerabilityActive === true) {
      addPlaybookDelta(parts, -4, t("ClassTactic.ThisTargetIsNotThe", "This target is not the exploited target."));
    } else {
      addPlaybookDelta(parts, -8, t("ClassTactic.ThaumaturgeDamageWantsExploitVulnerability", "Thaumaturge damage wants Exploit Vulnerability first."));
    }
  }
}

function rangerPlaybook(parts, profile, action, signals, actionSlug) {
  const target = signals.target;
  const state = profile?.combatState ?? {};
  const targetState = readTargetCombatState(target);
  const markedUuids = Array.isArray(state.huntedPreyTokenUuids) ? state.huntedPreyTokenUuids : [];
  const hunted = targetState.huntedPrey || targetHasTokenMark(target, markedUuids);
  const livingPrey = livingMarkedTarget(signals.context, markedUuids, "hunted-prey");
  const huntedPreyActive = markedUuids.length ? Boolean(livingPrey) : state.huntedPreyActive === true;

  if (actionSlug === "hunt-prey") {
    if (hunted) {
      addPlaybookDelta(parts, -80, t("ClassTactic.TargetIsAlreadyHuntedPrey", "Target is already hunted prey."));
    } else if (livingPrey) {
      addPlaybookDelta(parts, -80, t(
        "ClassTactic.RetargetHuntPreyLowerPriority",
        "Living hunted prey remains; retarget only when changing focus is worth the action.",
      ));
    } else {
      addPlaybookDelta(parts, 38, t("ClassTactic.HuntPreyShouldComeBefore", "Hunt Prey should come before Ranger attacks."));
    }
  }

  if (
    actionSlug === "hunted-shot"
    || actionSlug === "twin-takedown"
    || actionSlug === "hunters-aim"
    || signals.includesStrike
    || signals.isMeleeStrike
    || signals.isRangedStrike
  ) {
    if (hunted) {
      addPlaybookDelta(parts, 24, t("ClassTactic.HuntedPreyMakesRangerAttacks", "Hunted prey makes Ranger attacks better."));
    } else if (huntedPreyActive) {
      addPlaybookDelta(parts, -6, t("ClassTactic.ThisTargetIsNotThe2", "This target is not the hunted prey."));
    } else {
      addPlaybookDelta(parts, -10, t("ClassTactic.RangerAttacksWantHuntPrey", "Ranger attacks want Hunt Prey first."));
    }
  }
}

function investigatorPlaybook(parts, profile, action, signals, actionSlug) {
  const target = signals.target;
  const state = profile?.combatState ?? {};
  const targetState = readTargetCombatState(target);
  const devised = targetState.devisedStratagem;

  if (actionSlug === "devise-a-stratagem") {
    if (devised) {
      addPlaybookDelta(parts, -80, t("ClassTactic.DeviseAStratagemIsAlready", "Devise a Stratagem is already active."));
    } else {
      addPlaybookDelta(parts, 40, t("ClassTactic.DeviseAStratagemShouldCome", "Devise a Stratagem should come before Investigator attacks."));
    }
  }

  if (signals.includesStrike || signals.isMeleeStrike || signals.isRangedStrike || signals.role === "damage") {
    if (devised) {
      addPlaybookDelta(parts, 26, t("ClassTactic.DevisedStratagemSupportsThisAttack", "Devised Stratagem supports this attack."));
    } else if (state.deviseStratagemActive === true) {
      addPlaybookDelta(parts, -8, t("ClassTactic.ThisTargetIsNotThe3", "This target is not the devised target."));
    } else {
      addPlaybookDelta(parts, -12, t("ClassTactic.InvestigatorAttacksWantDeviseA", "Investigator attacks want Devise a Stratagem first."));
    }
  }
}

function swashbucklerPlaybook(parts, profile, action, signals, actionSlug) {
  const state = profile?.combatState ?? {};
  const panache = state.panacheActive === true;
  const gainsPanache = actionSlug === "gain-panache"
    || actionSlug === "tumble-through"
    || actionSlug === "feint"
    || actionSlug === "one-for-all"
    || actionSlug === "bon-mot"
    || actionSlug === "create-a-diversion"
    || action?.activityProfile?.gainPanache === true;
  const finisher = actionSlug.includes("finisher")
    || action?.activityProfile?.finisher === true;

  if (finisher) {
    if (panache) {
      addPlaybookDelta(parts, 44, t("ClassTactic.PanacheActiveFinisherIsReady", "Panache active; finisher is ready."));
    } else {
      addPlaybookDelta(parts, -100, t("ClassTactic.FinisherNeedsPanacheFirst", "Finisher needs panache first."));
    }
  }

  if (gainsPanache) {
    if (panache) {
      addPlaybookDelta(parts, -24, t("ClassTactic.PanacheAlreadyActiveGainingPanache", "Panache already active; gaining panache is lower value."));
    } else {
      // Gain Panache is certain; Feint, Create a Diversion, Tumble Through, Bon Mot only grant it on
      // a success, so their value is discounted rather than stacked on top of the skill bonus.
      const certain = actionSlug === "gain-panache" || action?.activityProfile?.gainPanache === true;
      addPlaybookDelta(parts, certain ? 34 : 20, t("ClassTactic.SwashbucklerWantsPanacheBeforeFinishers", "Swashbuckler wants panache before finishers."));
    }
  }

  if ((signals.includesStrike || signals.isMeleeStrike || signals.isRangedStrike) && panache && !finisher) {
    addPlaybookDelta(parts, -8, t("ClassTactic.PanacheActiveConsiderAFinisher", "Panache active; consider a finisher payoff."));
  }
}

// CLASS_TACTICS (index.js) already dispatches per-class base tactics through one object map;
// this mirrors that for the per-class playbook functions instead of a 28-way if-chain, so adding
// class #29 means adding one map entry, not remembering to also touch a separate dispatch site.
const CLASS_PLAYBOOKS = {
  alchemist: alchemistPlaybook,
  animist: animistPlaybook,
  barbarian: barbarianPlaybook,
  bard: bardPlaybook,
  champion: championPlaybook,
  cleric: clericPlaybook,
  commander: commanderPlaybook,
  druid: druidPlaybook,
  exemplar: exemplarPlaybook,
  fighter: fighterPlaybook,
  guardian: guardianPlaybook,
  gunslinger: gunslingerPlaybook,
  inventor: inventorPlaybook,
  investigator: investigatorPlaybook,
  kineticist: kineticistPlaybook,
  magus: magusPlaybook,
  monk: monkPlaybook,
  oracle: oraclePlaybook,
  psychic: psychicPlaybook,
  ranger: rangerPlaybook,
  rogue: roguePlaybook,
  runesmith: runesmithPlaybook,
  sorcerer: sorcererPlaybook,
  summoner: summonerPlaybook,
  swashbuckler: swashbucklerPlaybook,
  thaumaturge: thaumaturgePlaybook,
  witch: witchPlaybook,
  wizard: wizardPlaybook,
};

function classPlaybookAdjustment(slug, parts, profile, action, signals, actionSlug) {
  CLASS_PLAYBOOKS[slug]?.(parts, profile, action, signals, actionSlug);
}

function summarize(label, parts) {
  const positive = parts.filter((part) => part.delta > 0).map((part) => part.label);
  const negative = parts.filter((part) => part.delta < 0).map((part) => part.label);
  if (positive.length) return t("ClassTactic.TacticFavors", "{label} tactic favors {items}.", { label, items: [...new Set(positive)].slice(0, 2).join(t("ClassTactic.And", " and ")) });
  if (negative.length) return t("ClassTactic.TacticDeprioritizes", "{label} tactic de-prioritizes {items}.", { label, items: [...new Set(negative)].slice(0, 2).join(t("ClassTactic.And", " and ")) });
  return null;
}

export function classTacticAdjustment(profile, action, signals = {}) {
  const actorClasses = classSlugs(profile);
  if (!actorClasses.length) return { scoreDelta: 0, reasons: [] };

  const actionSlug = normalize(action?.tacticSlug ?? action?.activityProfile?.tacticSlug ?? action?.slug);
  const traits = new Set(values(signals.traits).map(normalize));
  const reasons = [];
  let total = 0;
  let ownAction = 0;

  for (const slug of actorClasses) {
    const tactic = CLASS_TACTICS[slug];
    if (!tactic) continue;

    const parts = [];
    const signatureDelta = tactic.signatureActions?.[actionSlug] ?? tactic.slugs?.[actionSlug];
    addDelta(parts, signatureDelta, t("ClassTactic.SignatureFrag", "{name} signature", { name: action?.name ?? actionSlug }));
    if (traits.has(slug)) addDelta(parts, tactic.classAction ?? 4, t("ClassTactic.ClassActions", "class actions"));
    if (signals.isImpulse) addDelta(parts, tactic.impulseAction, t("ClassTactic.Impulses", "impulses"));
    if (signals.isSpell) addDelta(parts, tactic.spell, t("ClassTactic.Spells", "spells"));
    if (signals.isMeleeStrike) addDelta(parts, tactic.meleeStrike, t("ClassTactic.MeleeStrikes", "melee Strikes"));
    if (signals.isRangedStrike) addDelta(parts, tactic.rangedStrike, t("ClassTactic.RangedStrikes", "ranged Strikes"));
    if (signals.includesStrike) addDelta(parts, tactic.includesStrike, t("ClassTactic.StrikeActivities", "Strike activities"));
    if (signals.reloadBeforeStrike) addDelta(parts, tactic.reloadBeforeStrike, t("ClassTactic.ReloadAttacks", "reload attacks"));
    if (signals.consumable) addDelta(parts, tactic.consumable, t("ClassTactic.Consumables", "consumables"));

    const roleDelta = tactic.roles?.[signals.role];
    addDelta(parts, roleDelta, ROLE_LABELS[signals.role] ?? signals.role);
    classPlaybookAdjustment(slug, parts, profile, action, signals, actionSlug);
    addSubclassDeltas(slug, actorClasses, parts, profile, action, signals, actionSlug);

    const delta = parts.reduce((sum, part) => sum + part.delta, 0);
    if (!delta) continue;

    total += delta;
    ownAction += parts.reduce((sum, part) => sum + (Number(part.ownAction) || 0), 0);
    const playbookReasons = [...new Set(parts.filter((part) => part.reason).map((part) => part.reason))];
    reasons.push(...playbookReasons.slice(0, 2));
    const reason = summarize(tactic.label, parts);
    if (reason) reasons.push(reason);
  }

  return {
    // A subclass's own action rides above the cap: two capped actions otherwise tie, and the way
    // or doctrine's routine loses to the class's generic one.
    scoreDelta: clampDelta(total - ownAction) + ownAction,
    reasons: reasons.slice(0, 3),
  };
}
