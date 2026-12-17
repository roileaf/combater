export const RUNESMITH_CLASS_TACTIC = {
    label: "Runesmith",
    classAction: 10,
    meleeStrike: 4,
    rangedStrike: 4,
    roles: { setup: 10, buff: 10, damage: 8, control: 6, defense: 6 },
    signatureActions: {
      "trace-rune": 30,
      "invoke-rune": 26,
      "etched-rune": 20,
    },
  };

// Invoke Rune damage model (PF2e Remaster, Rage of Elements / Impossible Lands).
// Source: Invoke Rune is 1 action, "utter the names of up to two of your runes within 30 feet" and each
// applies its Invocation entry (class-features/runesmith "runes" + actions/class/runesmith/invoke-rune in the
// pf2e system). Verified against Archives of Nethys: https://2e.aonprd.com/RunesmithRunes.aspx?ID=1 (Atryl, 1d8 fire,
// basic Fortitude, Level +2 = +1d8), https://2e.aonprd.com/RunesmithRunes.aspx?ID=4 (Esvadir, 1d8 slashing, basic Reflex,
// Level +2 = +1d8) and https://2e.aonprd.com/Classes.aspx?ID=76 (Invoke Rune, 1 action, up to two runes within 30 ft).
// Damaging 1st-level runes: Atryl (fire) and Ranshu (electricity) 1d8 basic Fortitude, Esvadir (slashing)
// 1d8 basic Reflex, Thullax (acid) 1d6, Lyskel (cold) and Camonica (mental) 1d4. Each one carries
// "Level (+2): the damage of the invocation increases by 1 die" and a rune has the runesmith's level, so
// the best damage rune rolls 1 + floor((level - 1) / 2) d8. The planner prices ONE invoked rune (the
// best d8 one); invoking two damaging runes needs two Trace Rune actions, which the plan already pays for.
// Invocation saves are basic, so the damage lands at roughly 85% of the dice average against an on-level
// target (crit successes deal none, failures and crit failures deal full and double).
// Level 1: 1d8 (4.5), 3: 2d8 (9), 5: 3d8 (13.5), 9: 5d8 (22.5), 13: 7d8 (31.5), 17: 9d8 (40.5), 19: 10d8 (45).
export const INVOKE_RUNE_BASIC_SAVE_FACTOR = 0.85;

export function invokeRuneDiceCount(level) {
  const value = Math.max(1, Math.floor(Number(level) || 1));
  return 1 + Math.floor((value - 1) / 2);
}

export function invokeRuneAverageDamage(level) {
  return invokeRuneDiceCount(level) * 4.5 * INVOKE_RUNE_BASIC_SAVE_FACTOR;
}
// Plan-score points on top of the damage term. A Strike step carries about 24 points for the target being in\r
// reach/range and a third Strike pays the MAP; an Invoke never misses and takes no MAP (basic save, rune within\r
// 30 ft). 34 is calibrated so Invoke ties a MAP -5 Strike at level 1, where the raw expected damage is equal\r
// (1d8 x 0.85 = 3.8 against 8 x ~45% = 3.4), and the dice scaling carries it ahead from level 3.
export const INVOKE_RUNE_PRICE_BONUS = 34;
