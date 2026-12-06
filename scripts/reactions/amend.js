// Applying a reaction's bonus to the roll that triggered it.
//
// Amped guidance adds to an ally's failed roll; Reactive Shield, Nimble Dodge and Guardian's
// Deflection raise the AC an attack was rolled against. PF2e wrote that roll's result into its chat
// card when it was posted, so the card is amended in place: the bonus is shown, the total or the DC
// moves, and the result follows. Everything here is pure; use.js applies it on the GM's client.

import { MODULE_ID } from "../constants.js";

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

function clamp(index) {
  return Math.max(0, Math.min(DEGREES.length - 1, index));
}

function finite(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** The degree of success of `total` against `dc`, a natural 20 or 1 moving it one step. */
export function checkDegree({ total, dc, natural = null } = {}) {
  if (finite(total) === null || finite(dc) === null) return null;
  let index = total >= dc + 10 ? 3 : total >= dc ? 2 : total > dc - 10 ? 1 : 0;
  if (natural === 20) index += 1;
  if (natural === 1) index -= 1;
  return DEGREES[clamp(index)];
}

/**
 * What `amend` ({ side: "roll" | "dc", bonus }) does to a check. The result moves by as many steps
 * as the plain numbers do, so an adjustment PF2e had already applied (a feat that improves the
 * degree) stays applied. Null when the numbers are not on the card.
 */
export function amendedCheck({ total, dc, natural = null, outcome = null } = {}, amend = {}) {
  const bonus = finite(amend.bonus);
  if (finite(total) === null || finite(dc) === null || !(bonus > 0)) return null;
  const next = { total: amend.side === "roll" ? total + bonus : total, dc: amend.side === "dc" ? dc + bonus : dc };
  const before = checkDegree({ total, dc, natural });
  const after = checkDegree({ ...next, natural });
  const steps = DEGREES.indexOf(after) - DEGREES.indexOf(before);
  const from = DEGREES.includes(outcome) ? outcome : before;
  const to = DEGREES[clamp(DEGREES.indexOf(from) + steps)];
  return { ...next, from, outcome: to, unadjusted: after, changed: to !== from };
}

function signed(value) {
  return `${value >= 0 ? "+" : "-"}${Math.abs(value)}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

/**
 * The roll card's flavor with the result rewritten. `check` is what amendedCheck returned, `was`
 * the numbers before it, `degreeLabel(outcome)` the system's word for a degree ("Hit", "Success")
 * and `tag` the line that says what changed it ("Guidance +1").
 */
export function amendedFlavor(flavor, { check, was, degreeLabel = (outcome) => outcome, tag = "" } = {}) {
  let html = String(flavor ?? "");
  // Result: <span class="success">Hit</span> ... by +0
  html = html.replace(/(<div class="result degree-of-success">)([\s\S]*?)(<\/div>)/, (_all, open, inner, close) => {
    let body = inner.replace(/<span class="(?:criticalSuccess|success|failure|criticalFailure)">[^<]*<\/span>/,
      `<span class="${check.outcome}">${escapeHtml(degreeLabel(check.outcome))}</span>`);
    const offset = signed(was.total - was.dc);
    const at = body.lastIndexOf(offset);
    if (at >= 0) body = body.slice(0, at) + signed(check.total - check.dc) + body.slice(at + offset.length);
    return open + body + close;
  });
  // Target: Name (AC 17)
  if (check.dc !== was.dc) {
    html = html.replace(/(<div class="target-dc">)([\s\S]*?)(<\/div>)/, (_all, open, inner, close) => {
      const at = inner.lastIndexOf(String(was.dc));
      return open + (at >= 0 ? inner.slice(0, at) + check.dc + inner.slice(at + String(was.dc).length) : inner) + close;
    });
  }
  if (tag) {
    const chip = `<span class="tag tag_transparent combater-amended" data-slug="combater-amended">${escapeHtml(tag)}</span>`;
    html = /<div class="tags modifiers">/.test(html)
      ? html.replace(/(<div class="tags modifiers">[\s\S]*?)(<\/div>)/, (_all, open, close) => open + chip + close)
      : `${html}<div class="tags modifiers">${chip}</div>`;
  }
  return html;
}

/** A check roll's JSON with `bonus` added to its modifier, total and stored degree. */
export function amendedRollData(data, { bonus, outcome } = {}) {
  const roll = JSON.parse(JSON.stringify(data ?? {}));
  const terms = Array.isArray(roll.terms) ? roll.terms : [];
  const last = terms.at(-1);
  if (last?.class === "NumericTerm" && terms.at(-2)?.class === "OperatorTerm" && ["+", "-"].includes(terms.at(-2).operator)) {
    const sign = terms.at(-2).operator === "-" ? -1 : 1;
    const value = sign * Number(last.number) + bonus;
    terms.at(-2).operator = value < 0 ? "-" : "+";
    last.number = Math.abs(value);
    if (typeof roll.formula === "string") roll.formula = roll.formula.replace(/[+-]\s*\d+\s*$/, `${value < 0 ? "-" : "+"} ${Math.abs(value)}`);
  } else {
    terms.push({ class: "OperatorTerm", options: {}, evaluated: true, operator: "+" }, { class: "NumericTerm", options: {}, evaluated: true, number: bonus });
    if (typeof roll.formula === "string") roll.formula = `${roll.formula} + ${bonus}`;
  }
  roll.terms = terms;
  if (finite(roll.total) !== null) roll.total += bonus;
  roll.options = { ...(roll.options ?? {}) };
  if (finite(roll.options.totalModifier) !== null) roll.options.totalModifier += bonus;
  if (DEGREES.includes(outcome)) roll.options.degreeOfSuccess = DEGREES.indexOf(outcome);
  return roll;
}

function naturalOf(roll) {
  const die = (roll?.dice ?? []).find((entry) => entry?.faces === 20) ?? null;
  const kept = (die?.results ?? []).filter((entry) => entry?.active !== false && entry?.discarded !== true);
  return kept.length === 1 ? finite(kept[0].result) : null;
}

/**
 * The update that amends a PF2e check message, or null when it cannot be (no numbers on it, or the
 * same reaction already amended it). `key` names the reaction use, `label` what to call the bonus.
 */
export function amendUpdate(message, amend = {}, { key = "", label = "", degreeLabel, systemId = "pf2e" } = {}) {
  const flags = message?.flags?.[systemId] ?? null;
  const context = flags?.context ?? null;
  const roll = (message?.rolls ?? [])[0] ?? null;
  if (!context || !roll) return null;
  const done = message.flags?.[MODULE_ID]?.amended ?? [];
  if (key && done.some((entry) => entry.key === key)) return null;
  const was = { total: finite(roll.total), dc: finite(context.dc?.value) };
  const check = amendedCheck({ ...was, natural: naturalOf(roll), outcome: context.outcome }, amend);
  if (!check) return null;
  const bonus = Number(amend.bonus);
  const tag = amend.side === "dc" ? `${label} +${bonus} ${context.dc?.slug === "armor" || context.type === "attack-roll" ? "AC" : "DC"}` : `${label} +${bonus}`;
  const update = {
    flavor: amendedFlavor(message.flavor, { check, was, degreeLabel, tag }),
    [`flags.${systemId}.context.outcome`]: check.outcome,
    [`flags.${systemId}.context.unadjustedOutcome`]: check.unadjusted,
    [`flags.${MODULE_ID}.amended`]: [...done, { key, label, bonus, side: amend.side, from: check.from, to: check.outcome }],
  };
  if (amend.side === "dc") {
    update[`flags.${systemId}.context.dc.value`] = check.dc;
  } else {
    const data = typeof roll.toJSON === "function" ? roll.toJSON() : roll;
    update.rolls = [JSON.stringify(amendedRollData(data, { bonus, outcome: check.outcome }))];
    update[`flags.${systemId}.modifiers`] = [...(flags.modifiers ?? []), {
      slug: "combater-amended", label, modifier: bonus, type: amend.type ?? "untyped", enabled: true, ignored: false, kind: "modifier",
      domains: [], adjustments: [], predicate: [], tags: [], custom: true, source: null, ability: null, force: false,
      damageType: null, damageCategory: null, critical: null, hideIfDisabled: false,
    }];
  }
  return { update, check };
}
