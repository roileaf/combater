// When a kineticist's aura goes up in an encounter, ask whoever put it up what they take with it:
// a 1-action Elemental Blast, a 1-action stance impulse, or nothing (see kineticist/channel-options.js).

import { MODULE_ID } from "../constants.js";
import { executeOpenItem } from "../engine/execution/native-item.js";
import { t } from "../i18n.js";
import { canBlast, channelBlasts, channelStances, defaultDamageType, mapSteps, shouldAskChannel } from "../kineticist/channel-options.js";
import { channelPromptEnabled } from "../settings.js";
import { readDraftPlan } from "../state/draft-plans.js";
import { attacksThisTurn } from "../state/turn-controls.js";

const escapeHtml = (value) => globalThis.foundry.utils.escapeHTML(String(value ?? ""));
const localize = (value) => globalThis.game?.i18n?.localize?.(value) ?? value;

const asking = new Set();

function combatantOf(actor) {
  const combat = globalThis.game?.combat;
  return combat?.started ? combat.combatants?.find?.((combatant) => combatant.actor?.uuid === actor?.uuid) ?? null : null;
}

function elementalBlast(actor) {
  const ElementalBlast = globalThis.game?.pf2e?.ElementalBlast;
  if (typeof ElementalBlast !== "function" || !canBlast(actor)) return null;
  try {
    return new ElementalBlast(actor);
  } catch (error) {
    console.warn(`${MODULE_ID} | Elemental Blast unavailable`, error);
    return null;
  }
}

// PF2e rolls a blast at the cost set on the sheet's 1 or 2 actions switch, so that goes to 1 first.
async function oneActionBlast(actor, blast) {
  if (blast.actionCost === 1) return blast;
  await actor.toggleRollOption("elemental-blast", "action-cost", blast.item?.id ?? null, true, "1");
  return elementalBlast(actor);
}

function cardHtml({ value, img, label, detail, strike }, checked) {
  return `<label class="combater-ready-card${strike ? " is-strike" : ""}">
    <input type="radio" name="choice" value="${escapeHtml(value)}"${checked ? " checked" : ""}>
    <span class="combater-ready-card-art"><img src="${escapeHtml(img)}" alt=""></span>
    <span class="combater-ready-card-text"><strong>${escapeHtml(label)}</strong><small>${escapeHtml(detail)}</small></span>
    <i class="fa-solid fa-circle-check combater-ready-card-check" aria-hidden="true"></i>
  </label>`;
}

function contentHtml(blasts, stances, attacks, picked) {
  const cards = [
    ...blasts.map((blast) => ({ value: `blast:${blast.element}`, img: blast.img, label: localize(blast.label), detail: t("Channel.BlastDetail", "1-action blast"), strike: true })),
    ...stances.map((item) => ({ value: `stance:${item.id}`, img: item.img, label: item.name, detail: t("Channel.StanceDetail", "Stance impulse") })),
  ];
  const first = cards.some((card) => card.value === picked.choice) ? picked.choice : cards[0].value;
  const attackNames = [
    t("TurnControls.ReadyAttack1", "1st attack"),
    t("TurnControls.ReadyAttack2", "2nd attack"),
    t("TurnControls.ReadyAttack3", "3rd attack"),
  ];
  return `<div class="combater-ready-form">
    <p class="combater-ready-rule">${escapeHtml(t("Channel.Rule", "Channel Elements includes one of these, at no extra action."))}</p>
    <div class="combater-ready-cards">${cards.map((card) => cardHtml(card, card.value === first)).join("")}</div>
    <div class="combater-ready-group" data-channel-blast>
      <fieldset class="combater-ready-group"><legend>${escapeHtml(t("Channel.Attack", "Attack"))}</legend><div class="combater-ready-maps is-options" data-channel-options="mode"></div></fieldset>
      <fieldset class="combater-ready-group"><legend>${escapeHtml(t("Channel.DamageType", "Damage type"))}</legend><div class="combater-ready-maps is-options" data-channel-options="damageType"></div></fieldset>
      <div class="combater-ready-maps">${attackNames.map((name, index) => `<label class="combater-ready-map">
        <input type="radio" name="mapIndex" value="${index}"${index === attacks ? " checked" : ""}>
        <strong data-channel-bonus="${index}"></strong><span>${escapeHtml(name)}</span><small data-channel-step="${index}"></small>
      </label>`).join("")}</div>
    </div>
  </div>`;
}

const optionsHtml = (name, entries, selected) => entries.map(({ value, label }) => `<label class="combater-ready-map">
  <input type="radio" name="${name}" value="${escapeHtml(value)}"${value === selected ? " checked" : ""}><span>${escapeHtml(localize(label))}</span>
</label>`).join("");

// The blast's fields follow the chosen element and range.
function syncForm(form, blasts, picked) {
  const blastFields = form.querySelector("[data-channel-blast]");
  const fill = (name, entries, selected) => { form.querySelector(`[data-channel-options="${name}"]`).innerHTML = optionsHtml(name, entries, selected); };
  let element = null;
  const sync = () => {
    const blast = blasts.find((entry) => `blast:${entry.element}` === form.elements.choice.value);
    blastFields.hidden = !blast;
    if (!blast) return;
    if (blast.element !== element) {
      element = blast.element;
      const keep = picked.choice === `blast:${element}` ? picked : {};
      fill("mode", [
        { value: "ranged", label: blast.range || t("Mode.ranged", "ranged") },
        { value: "melee", label: t("Channel.Melee", "Melee") },
      ], keep.mode ?? "ranged");
      fill("damageType", blast.damageTypes, keep.damageType ?? defaultDamageType(blast));
    }
    const bonuses = blast.bonuses[form.elements.mode.value];
    const steps = mapSteps(bonuses);
    bonuses.forEach((bonus, index) => {
      form.querySelector(`[data-channel-bonus="${index}"]`).textContent = bonus;
      form.querySelector(`[data-channel-step="${index}"]`).textContent = steps[index] ? `MAP ${steps[index]}` : t("TurnControls.ReadyNoMap", "No MAP");
    });
  };
  form.addEventListener("change", sync);
  sync();
}

async function promptChannel(actor, blasts, stances, attacks, picked) {
  return globalThis.foundry.applications.api.DialogV2.wait({
    classes: ["pf2e-combater-delay-dialog", "pf2e-combater-ready-dialog"],
    position: { width: 400, height: "auto" },
    window: { title: t("Channel.Title", "Channel Elements: {name}", { name: actor.name }), icon: "fa-solid fa-wind" },
    content: contentHtml(blasts, stances, attacks, picked),
    render: (_event, dialog) => {
      const form = (dialog.element ?? dialog).querySelector?.("form");
      if (form) syncForm(form, blasts, picked);
    },
    buttons: [
      {
        action: "use", label: t("Channel.Use", "Use"), icon: "fa-solid fa-check", default: true,
        callback: (_event, button) => {
          // A kineticist with only stances to pick has no blast buttons.
          const { choice, mode, damageType, mapIndex } = button.form.elements;
          return { choice: choice.value, mode: mode?.value, damageType: damageType?.value, mapIndex: Number(mapIndex.value) || 0 };
        },
      },
      { action: "skip", label: t("Channel.Skip", "Skip"), icon: "fa-solid fa-forward", callback: () => null },
    ],
    rejectClose: false,
  });
}

// PF2e warns by itself when the target is out of range, and rolls nothing: the window
// comes back with the same choices, so the blast isn't lost.
async function askChannel(actor, combatant) {
  const blast = elementalBlast(actor);
  const blasts = channelBlasts(blast);
  const stances = channelStances(actor);
  if (!blasts.length && !stances.length) return;
  const ownTurn = globalThis.game.combat.combatant?.id === combatant.id;
  let picked = { choice: null, mapIndex: ownTurn ? Math.min(2, attacksThisTurn(globalThis.game.combat)) : 0 };
  for (;;) {
    const answer = await promptChannel(actor, blasts, stances, picked.mapIndex, picked);
    if (!answer?.choice) return;
    picked = answer;
    const [kind, id] = answer.choice.split(":");
    if (kind === "stance") {
      // The tracker knows that Channel Elements includes it (see state/included-actions.js).
      const item = actor.items.get(id);
      await executeOpenItem({ actor, action: { item, name: item.name, slug: item.slug }, event: null });
      return;
    }
    const rolled = await (await oneActionBlast(actor, blast)).attack({
      element: id, damageType: answer.damageType, melee: answer.mode === "melee", mapIncreases: answer.mapIndex, event: null,
    });
    if (rolled) return;
  }
}

function onCreateItem(item, _options, userId) {
  const actor = item.actor;
  if (!actor || asking.has(actor.uuid)) return;
  const combatant = combatantOf(actor);
  const draft = combatant ? readDraftPlan({ combat: globalThis.game.combat, combatant }) : null;
  if (!shouldAskChannel({ enabled: channelPromptEnabled(), item, userId, currentUserId: globalThis.game?.user?.id, combatant, draft })) return;
  asking.add(actor.uuid);
  askChannel(actor, combatant)
    .catch((error) => console.warn(`${MODULE_ID} | Channel Elements prompt`, error))
    .finally(() => asking.delete(actor.uuid));
}

let registered = false;
export function registerChannelPromptHooks() {
  const Hooks = globalThis.Hooks;
  if (registered || !Hooks) return;
  registered = true;
  Hooks.on("createItem", onCreateItem);
}
