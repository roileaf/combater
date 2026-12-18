// Encounter odds: a GM button in the combat tracker header that plays the current encounter out a
// few hundred times (engine/encounter-sim/simulate.js) and shows how it is likely to go.
// Read-only: it never changes the combat, tokens or actors.

import { MODULE_ID } from "../constants.js";
import { collectionValues } from "../foundry-data.js";
import { t } from "../i18n.js";
import { isPf2eFamily } from "../system.js";
import { encounterSimProfile } from "../readers/encounter-sim-profile.js";
import { simulateEncounter } from "../engine/encounter-sim/simulate.js";

const BUTTON_CLASS = `${MODULE_ID}-encounter-odds`;
const HEADER_SELECTORS = [".encounter-controls", ".combat-tracker-header nav", ".combat-tracker-header", "header"];

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Which side a combatant fights on. The token's disposition decides first, since PF2e gives every
// NPC the opposition alliance by default and a friendly GM-run ally would land with the foes;
// a neutral token falls back to the actor's alliance and player ownership. Null: sits it out.
export function encounterSide(combatant) {
  const actor = combatant?.actor;
  if (!actor || combatant.defeated || combatant.isDefeated) return null;
  const disposition = combatant.token?.disposition ?? combatant.token?.document?.disposition;
  if (disposition === -1 || disposition === -2) return "foe"; // -2: secret, a hidden foe
  if (disposition === 1) return "party";
  const alliance = actor.alliance ?? actor.system?.details?.alliance ?? null;
  if (alliance === "party" || actor.hasPlayerOwner) return "party";
  return null;
}

export function encounterSides(combat) {
  const party = [];
  const foes = [];
  for (const combatant of collectionValues(combat?.combatants)) {
    const side = encounterSide(combatant);
    if (side === "party") party.push(combatant);
    else if (side === "foe") foes.push(combatant);
  }
  return { party, foes };
}

export async function encounterOdds(combat, options = {}) {
  const { party, foes } = encounterSides(combat);
  // Vitality spells (Heal) only hurt undead: count them when the other side has some.
  const hasUndead = (list) => list.some((combatant) => (combatant.actor?.system?.traits?.value ?? []).includes("undead"));
  const profile = (combatant, side, vsUndead) => encounterSimProfile(combatant.actor, { side, initiative: combatant.initiative, vsUndead });
  const partyProfiles = (await Promise.all(party.map((combatant) => profile(combatant, "party", hasUndead(foes))))).filter(Boolean);
  const foeProfiles = (await Promise.all(foes.map((combatant) => profile(combatant, "foe", hasUndead(party))))).filter(Boolean);
  const result = simulateEncounter({ party: partyProfiles, foes: foeProfiles, ...options });
  return result ? { ...result, party: partyProfiles.map((p) => p.name), foes: foeProfiles.map((p) => p.name) } : null;
}

const BAND_LABELS = {
  trivial: () => t("EncounterOdds.Band.trivial", "Trivial"),
  easy: () => t("EncounterOdds.Band.easy", "Easy"),
  balanced: () => t("EncounterOdds.Band.balanced", "Balanced"),
  hard: () => t("EncounterOdds.Band.hard", "Hard"),
  deadly: () => t("EncounterOdds.Band.deadly", "Deadly"),
};

const percent = (value) => `${Math.round((value ?? 0) * 100)}%`;

export function encounterOddsHtml(result) {
  const rows = [
    [t("EncounterOdds.WinRate", "Party wins"), percent(result.winRate)],
    [t("EncounterOdds.Rounds", "Average rounds"), result.averageRounds.toFixed(1)],
    [t("EncounterOdds.HpLost", "Party HP lost"), percent(result.hpLost)],
    [t("EncounterOdds.Downs", "Characters dropped per fight"), result.partyDowns.toFixed(2)],
    ...(result.timeoutRate > 0.05 ? [[t("EncounterOdds.Timeouts", "Fights still running after 12 rounds"), percent(result.timeoutRate)]] : []),
    ...(result.tripRate === null ? [] : [[t("EncounterOdds.TripRate", "Trips that land"), percent(result.tripRate)]]),
    ...(result.standBlockRate === null ? [] : [[t("EncounterOdds.StandBlocked", "Stands stopped by reactions"), percent(result.standBlockRate)]]),
  ];
  return `<div class="combater-encounter-odds">
    <p class="combater-encounter-odds-band is-${result.band}"><strong>${escapeHtml(BAND_LABELS[result.band]())}</strong></p>
    <table>${rows.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join("")}</table>
    <p class="combater-ready-hint">${escapeHtml(t("EncounterOdds.Sides", "{party} vs {foes}", { party: result.party.join(", "), foes: result.foes.join(", ") }))}</p>
    <p class="combater-ready-hint">${escapeHtml(t("EncounterOdds.Caveat", "{runs} simulated fights from current HP. Theater of the mind: no terrain, cover, healing or special abilities beyond strikes, trips, sneak attack, reactions and a damaging spell.", { runs: result.runs }))}</p>
  </div>`;
}

export async function openEncounterOdds(combat = globalThis.game?.combat) {
  const result = await encounterOdds(combat);
  if (!result) {
    globalThis.ui?.notifications?.warn?.(t("EncounterOdds.NoSides", "Encounter odds need at least one party creature and one hostile creature in the combat."));
    return null;
  }
  await globalThis.foundry?.applications?.api?.DialogV2?.prompt?.({
    position: { width: 380, height: "auto" },
    window: { title: t("EncounterOdds.Title", "Encounter odds"), icon: "fa-solid fa-dice" },
    content: encounterOddsHtml(result),
    ok: { label: t("EncounterOdds.Close", "Close"), icon: "fa-solid fa-check" },
    rejectClose: false,
  });
  return result;
}

function rootElement(value) {
  const HTMLElementCtor = globalThis.HTMLElement;
  if (typeof HTMLElementCtor !== "function") return null;
  if (value instanceof HTMLElementCtor) return value;
  if (value?.[0] instanceof HTMLElementCtor) return value[0];
  return null;
}

function decorateHeader(app, html) {
  if (globalThis.game?.user?.isGM !== true || !isPf2eFamily()) return;
  const root = rootElement(html) ?? rootElement(app?.element);
  const combat = app?.viewed ?? globalThis.game?.combat ?? null;
  if (!root || !combat) return;
  if (root.querySelector(`.${BUTTON_CLASS}`)) return;
  const host = HEADER_SELECTORS.map((selector) => root.querySelector(selector)).find(Boolean);
  if (!host) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = `inline-control icon fa-solid fa-dice ${BUTTON_CLASS}`;
  const label = t("EncounterOdds.Button", "Encounter odds");
  button.dataset.tooltip = label;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openEncounterOdds(combat).catch((error) => globalThis.ui?.notifications?.warn?.(error?.message ?? String(error)));
  });
  host.append(button);
}

export function registerEncounterOdds() {
  Hooks.on("renderCombatTracker", decorateHeader);
}
