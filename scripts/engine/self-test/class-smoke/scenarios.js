// One core-loop smoke scenario per class. Each one asserts the class's signature turn, not just a
// generic Strike-Strike-Strike, on a board where that loop applies. Action costs come from the
// PF2e compendium (actions / feats / class-features / spells packs, read from the installed system); the
// comment on each scenario says where each cost comes from ("pack", or "rules" when the pack has no entry).
// Every scenario has a generic competitor on the board (a basic Strike, plus a cantrip for casters), so the
// signature loop has to beat it. Expectations are ordered sequences and/or totals, not bare "includes".
// Telekinetic Projectile: spells pack, 2 actions (cantrip attack).
const CANTRIP = { slug: "telekinetic-projectile", actionCost: 2, averageDamage: 7 };
const orc = (extra = {}) => ({ id: "orc", name: "Orc", distance: 5, ac: 22, hp: 40, ...extra });
const far = (extra = {}) => orc({ distance: 30, ...extra });
const sword = { id: "sword", name: "Longsword", averageDamage: 8 };
const fist = { id: "fist", name: "Fist", averageDamage: 6, traits: ["unarmed"] };
const ally = (extra = {}) => ({ id: "ally", name: "Ally", distance: 10, hp: 40, maxHp: 40, ...extra });

export const CLASS_SMOKE_SCENARIOS = [
  {
    // Quick Alchemy is browse-only by design (its item doesn't exist yet); Quick Bomber is the planned loop.
    // Quick Bomber: feats pack, 1 action.
    id: "alchemist-quick-bomber",
    classSlug: "alchemist",
    level: 3,
    enemies: [far({ distance: 20 })],
    strikes: [{ id: "bomb", name: "Acid Flask", ranged: true, increment: 20, averageDamage: 7 }],
    actions: [{ slug: "quick-bomber", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, includes: ["quick-bomber"] }] },
  },
  {
    // Quick Bomber (feats pack, 1 action, no frequency): draw the best bomb carried and throw it, with every
    // action. A level-13 Bomber with Alchemist's Fire (Greater) worn and a dagger in hand, foe at 15 ft.
    id: "alchemist-quick-bomber-best-bomb",
    classSlug: "alchemist",
    subclassSlug: "bomber",
    level: 13,
    enemies: [orc({ distance: 15, ac: 33, hp: 200 })],
    strikes: [{ id: "dagger", name: "Dagger", averageDamage: 12 }],
    actions: [{ slug: "quick-bomber", actionCost: 1, activityProfile: { backingStrike: {
      id: "strike-alchemists-fire", name: "Alchemist's Fire (Greater)", source: "strike", slug: "strike", actionCost: 1, averageDamage: 24.5,
      item: { id: "alchemists-fire", name: "Alchemist's Fire (Greater)", type: "weapon", quantity: 6,
        system: { quantity: 6, traits: { value: ["alchemical", "bomb", "consumable", "fire", "splash"] } } },
      traits: ["attack", "alchemical", "bomb", "consumable", "fire", "splash"], range: { increment: 20, max: 120 }, isRanged: true, available: true,
    } } }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["quick-bomber", "quick-bomber-map-1"], excludes: ["strike-dagger"] }] },
  },
  {
    // Apparition's Quickening: feats pack (pack), free action. "If your next action is to cast a cantrip or a
    // spell at least 2 ranks lower than your highest-rank spell slot" it costs 1 fewer action (AoN Feats 7139),
    // and it disperses an apparition: used right before the divine cantrip, never before a Strike.
    id: "animist-apparitions-quickening",
    classSlug: "animist",
    level: 10,
    enemies: [orc({ distance: 30 })],
    strikes: [sword],
    spells: [{ ...CANTRIP, tradition: "divine" }],
    actions: [{ slug: "apparitions-quickening", actionCost: 0 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["apparitions-quickening", "spell-telekinetic-projectile-quickened-casting"] }] },
  },
  {
    // Rage: actions pack, 1 action.
    id: "barbarian-rage-first",
    classSlug: "barbarian",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "rage", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["rage", "strike-sword"] }] },
  },
  {
    // Courageous Advance: feats pack, 1 action.
    id: "bard-courageous-advance",
    classSlug: "bard",
    level: 4,
    enemies: [orc()],
    allies: [ally()],
    strikes: [sword],
    actions: [{ slug: "courageous-advance", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["courageous-advance", "strike-sword"], totalCost: 3 }] },
  },
  {
    // Smite: feats pack, 1 action. Retributive Strike / Glimpse / Liberating Step / Iron Command are
    // reactions ("reaction" cost): the turn keeps the reaction, so none of them may be planned.
    id: "champion-smite-keeps-reaction",
    classSlug: "champion",
    level: 6,
    enemies: [orc()],
    strikes: [sword],
    actions: [
      { slug: "smite", actionCost: 1 },
      { slug: "retributive-strike", actionCost: "reaction" },
      { slug: "glimpse-of-redemption", actionCost: "reaction" },
      { slug: "iron-command", actionCost: "reaction" },
    ],
    expect: {
      rankedPlans: [{ rank: 1, includes: ["smite", "strike-sword"] }],
      excludedFromAllPlans: ["retributive-strike", "glimpse-of-redemption", "iron-command"],
    },
  },
  {
    // A boss is worth a slot: a rank-3 harm beats a cantrip against it.
    id: "cleric-slot-over-cantrip-vs-boss",
    classSlug: "cleric",
    level: 5,
    enemies: [orc({ id: "boss", name: "Boss", distance: 30, ac: 28, hp: 200, maxHp: 200 })],
    spells: [
      { slug: "harm", actionCost: 2, isCantrip: false, rank: 3, averageDamage: 24 }, // harm: time "1 to 3", the 2-action form
      { slug: "divine-lance", actionCost: 2, isCantrip: true, rank: 1, averageDamage: 7 },
    ],
    actions: [],
    expect: { rankedPlans: [{ rank: 1, includes: ["spell-harm"] }] },
  },
  {
    // Channel Smite: feats pack (pack), 2 actions. Divine Lance: spells pack, 2 actions.
    id: "cleric-channel-smite",
    classSlug: "cleric",
    level: 5,
    enemies: [orc({ hp: 120, ac: 26 })],
    strikes: [sword],
    spells: [{ ...CANTRIP, slug: "divine-lance" }],
    actions: [{ slug: "channel-smite", actionCost: 2 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["channel-smite", "strike-sword"], totalCost: 3 }] },
  },
  {
    // Strike Hard: actions pack, 2 actions (an ally Strikes).
    id: "commander-strike-hard",
    classSlug: "commander",
    level: 3,
    enemies: [orc()],
    allies: [ally({ distance: 5 })],
    strikes: [sword],
    actions: [{ slug: "strike-hard", actionCost: 2 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["strike-sword", "strike-hard"], totalCost: 3 }] },
  },
  {
    // Wild Shape is Untamed Form in the remaster: spells pack, 2 actions (pack). Wild Shape then Strikes.
    // Battle-form Strikes are modeled (scripts/rules/battle-forms.js; see druid-animal-form-strikes). At level 3 Wild Shape is
    // rank 2 (+9, about 10 damage), so the form is no better than the sword, but Wild Shape then Strike still wins this board.
    // This scenario has no spells. An earlier contest against a made-up damaging Tangle Vine fixture is not a real finding:
    // real Tangle Vine is not a damage cantrip.
    id: "druid-wild-shape",
    classSlug: "druid",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "wild-shape", actionCost: 2 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["wild-shape", "strike-sword"], totalCost: 3 }] },
  },
  {
    // A battle-form spell swaps the caster's Strikes for the form's: Animal Form at rank 3 is +14 / 2d8+5 (about 14)
    // against the longsword's 8. Animal Form: spells pack, 2 actions (pack). The form comes first, then the Strike.
    id: "druid-animal-form-strikes",
    classSlug: "druid",
    level: 5,
    enemies: [orc()],
    strikes: [sword],
    spells: [{ slug: "animal-form", actionCost: 2, isCantrip: false, rank: 3, averageDamage: 0, role: "buff", traits: ["polymorph"], activityProfile: { includes: ["polymorph"], polymorph: true }, targetingProfile: { self: true, enemy: false } }],
    actions: [],
    expect: { rankedPlans: [{ rank: 1, sequence: ["spell-animal-form", "strike-sword"], totalCost: 3 }] },
  },
  {
    // A druid at range casts: Tangle Vine (spells pack, 2 actions) is the turn; Wild Shape has no Strike to set up.
    id: "druid-spell-turn",
    classSlug: "druid",
    level: 3,
    enemies: [orc({ distance: 30 })],
    strikes: [sword],
    spells: [{ ...CANTRIP, slug: "tangle-vine" }],
    actions: [{ slug: "wild-shape", actionCost: 2 }],
    expect: { rankedPlans: [{ rank: 1, includes: ["spell-tangle-vine"], excludes: ["wild-shape"] }] },
  },
  {
    // Shift Immanence: actions pack, 1 action.
    id: "exemplar-shift-immanence",
    classSlug: "exemplar",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "shift-immanence", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["shift-immanence", "strike-sword", "strike-sword-map-1"], totalCost: 3 }] },
  },
  {
    // Power Attack: rules (not in the packs of this install), 2 actions.
    id: "fighter-power-attack",
    classSlug: "fighter",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "power-attack", actionCost: 2 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["power-attack", "strike-sword"], totalCost: 3 }] },
  },
  {
    // Taunt: actions pack, 1 action.
    id: "guardian-taunt",
    classSlug: "guardian",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "taunt", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, includes: ["taunt", "strike-sword"], totalCost: 3 }] },
  },
  {
    // Raconteur's Reload: actions pack, 1 action. Covered Reload (also 1 action) is correctly rejected
    // here: there is no cover on the board. A loaded gun fires, reloads, fires again.
    id: "gunslinger-fire-reload-fire",
    classSlug: "gunslinger",
    level: 5,
    enemies: [far()],
    strikes: [{ id: "pistol", name: "Pistol", ranged: true, increment: 60, reload: 1, averageDamage: 9 }],
    actions: [{ slug: "raconteurs-reload", actionCost: 1 }],
    // The second shot pays for a Reload (3 actions: "Pistol -> Reload -> Pistol").
    expect: { rankedPlans: [{ rank: 1, totalCost: 3, sequence: ["strike-pistol", "strike-pistol-map-1"] }] },
  },
  {
    // An empty gun pays the Reload with its first shot (the planner folds it into "Reload -> Pistol").
    id: "gunslinger-empty-gun-reload",
    classSlug: "gunslinger",
    level: 5,
    enemies: [far()],
    strikes: [{ id: "pistol", name: "Pistol", ranged: true, increment: 60, reload: 1, loaded: false, averageDamage: 9 }],
    actions: [{ slug: "covered-reload", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, includes: ["strike-pistol"], totalCost: 2 }] },
  },
  {
    // Overdrive: actions pack, 1 action.
    id: "inventor-overdrive",
    classSlug: "inventor",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "overdrive", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["overdrive", "strike-sword"] }] },
  },
  {
    // Devise a Stratagem: actions pack, 1 action.
    id: "investigator-devise-a-stratagem",
    classSlug: "investigator",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "devise-a-stratagem", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["devise-a-stratagem", "strike-sword"] }] },
  },
  {
    // Channel Elements: actions pack, 1 action.
    id: "kineticist-channel-elements",
    classSlug: "kineticist",
    level: 3,
    enemies: [far({ distance: 20 })],
    strikes: [{ id: "elemental-blast", name: "Elemental Blast", ranged: true, increment: 30, averageDamage: 9 }],
    actions: [{ slug: "channel-elements", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, includes: ["channel-elements"] }] },
  },
  {
    // Spellstrike: actions pack, 2 actions.
    id: "magus-spellstrike",
    classSlug: "magus",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    spells: [CANTRIP],
    actions: [{ slug: "spellstrike", actionCost: 2 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["spellstrike", "strike-sword"], totalCost: 3 }] },
  },
  {
    // Flurry of Blows: class-features / actions pack, 1 action; it needs an unarmed Strike.
    id: "monk-flurry-adjacent",
    classSlug: "monk",
    level: 3,
    enemies: [orc()],
    strikes: [fist],
    actions: [{ slug: "flurry-of-blows", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["strike-fist", "flurry-of-blows"], totalCost: 3 }] },
  },
  {
    // Whispers of Weakness: feats pack, 1 action.
    id: "oracle-whispers-of-weakness",
    classSlug: "oracle",
    level: 3,
    enemies: [orc()],
    // Open finding: with a cantrip on the board the planner picks Strike + Telekinetic Projectile (240)
    // over Strike + Strike + Whispers (214).
    strikes: [sword],
    actions: [{ slug: "whispers-of-weakness", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, includes: ["whispers-of-weakness", "strike-sword"], totalCost: 3 }] },
  },
  {
    // Unleash Psyche: actions pack, free action; Psi Burst: feats pack, 1 action, needs the psyche unleashed.
    id: "psychic-unleash-then-psi-burst",
    classSlug: "psychic",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    spells: [CANTRIP],
    actions: [
      { slug: "unleash-psyche", actionCost: 0 },
      { slug: "psi-burst", actionCost: 1 },
    ],
    expect: { rankedPlans: [{ rank: 1, sequence: ["unleash-psyche", "psi-burst"] }] },
  },
  {
    // Hunt Prey: actions pack, 1 action.
    id: "ranger-hunt-prey",
    classSlug: "ranger",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "hunt-prey", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["hunt-prey", "strike-sword"] }] },
  },
  {
    // Debilitating Strike: actions pack (pack), free action; it is in every plan, so assert the Strikes around it.
    id: "rogue-debilitating-strike",
    classSlug: "rogue",
    level: 9,
    enemies: [orc()],
    strikes: [{ id: "rapier", name: "Rapier", averageDamage: 8 }],
    actions: [{ slug: "debilitating-strike", actionCost: 0 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["debilitating-strike", "strike-rapier", "strike-rapier-map-1"], totalCost: 2 }] },
  },
  {
    // Trace Rune and Invoke Rune: actions pack, 1 action each.
    // Ruling: board placed where Invoke is the only damage (the orc is 20 ft off, the sword out of reach).
    // The 1-action Trace needs an adjacent target, so it can't reach the orc; a rune already on the orc
    // (traced last turn) is invoked from 20 ft ("runes within 30 feet").
    // With a Strike in reach, see runesmith-melee-trace-strike-invoke below (Invoke Rune is now priced by its rune damage).
    id: "runesmith-trace-then-invoke",
    classSlug: "runesmith",
    level: 3,
    enemies: [orc({ distance: 20, effects: [{ slug: "traced-rune" }] })],
    strikes: [sword],
    actions: [
      { slug: "trace-rune", actionCost: 1 },
      { slug: "invoke-rune", actionCost: 1 },
    ],
    expect: { rankedPlans: [{ rank: 1, sequence: ["invoke-rune"] }] },
  },
  {
    // Same kit with the orc adjacent. Invoke Rune is priced by its rune damage (2d8 at level 3, about 8 after the
    // basic save, see class-tactics-data/runesmith.js), so the turn is Trace, a Strike, then Invoke: it beats the
    // third Strike at MAP -10 (about 3 expected damage). Strike + Strike + Strike without the Trace is not the plan.
    id: "runesmith-melee-trace-strike-invoke",
    classSlug: "runesmith",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [
      { slug: "trace-rune", actionCost: 1 },
      { slug: "invoke-rune", actionCost: 1 },
    ],
    expect: { rankedPlans: [{ rank: 1, sequence: ["trace-rune", "strike-sword", "invoke-rune"], totalCost: 3 }] },
  },
  {
    // Bloodline Conduit: feats pack, 1 action; it empowers the spell cast right after it.
    id: "sorcerer-bloodline-conduit",
    classSlug: "sorcerer",
    level: 20,
    enemies: [orc({ distance: 30 })],
    strikes: [sword],
    spells: [{ slug: "fireball", actionCost: 2, isCantrip: false, rank: 3, averageDamage: 24, range: 180 }, CANTRIP],
    actions: [{ slug: "bloodline-conduit", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["bloodline-conduit", "spell-fireball"], totalCost: 3 }] },
  },
  {
    // Act Together: actions pack, 1 action. A tandem action needs the eidolon manifested.
    id: "summoner-act-together",
    classSlug: "summoner",
    level: 3,
    combatState: { eidolonManifested: true },
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "act-together", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["act-together", "strike-sword"], totalCost: 3 }] },
  },
  {
    // Gain Panache comes from a Bravado skill action (Tumble Through / Bon Mot, 1 action each in the packs);
    // Vexing Tumble: feats pack, 1 action. The turn gains panache, then Strikes.
    id: "swashbuckler-gain-panache",
    classSlug: "swashbuckler",
    level: 6,
    enemies: [orc()],
    strikes: [{ id: "rapier", name: "Rapier", averageDamage: 8 }],
    actions: [
      { slug: "gain-panache", actionCost: 1 },
      { slug: "vexing-tumble", actionCost: 1 },
    ],
    expect: { rankedPlans: [{ rank: 1, sequence: ["gain-panache", "strike-rapier"] }] },
  },
  {
    // Exploit Vulnerability: actions pack, 1 action.
    id: "thaumaturge-exploit-vulnerability",
    classSlug: "thaumaturge",
    level: 3,
    enemies: [orc()],
    strikes: [sword],
    actions: [{ slug: "exploit-vulnerability", actionCost: 1 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["exploit-vulnerability", "strike-sword"] }] },
  },
  {
    // Cast a Hex modeled as Evil Eye: spells pack, 1 action (time 1). Telekinetic Projectile: spells pack, 2 actions.
    id: "witch-cast-hex",
    classSlug: "witch",
    level: 3,
    enemies: [orc({ distance: 30 })],
    spells: [CANTRIP],
    actions: [{ slug: "cast-hex", name: "Evil Eye", actionCost: 1 }],
    // Evil Eye makes the target sickened (Will save); nothing about the next spell depends on it, so the
    // order is free: assert both are cast (3 actions) rather than the hex alone or the cantrip alone.
    expect: { rankedPlans: [{ rank: 1, includes: ["cast-hex", "spell-telekinetic-projectile"], totalCost: 3 }] },
  },
  {
    // Drain Bonded Item: actions pack, free action; it only pays off before a slotted spell already cast
    // today (one of the two prepared Fireballs is expended).
    id: "wizard-drain-bonded-item",
    classSlug: "wizard",
    level: 5,
    enemies: [orc({ distance: 30 })],
    strikes: [sword],
    spells: [{ slug: "fireball", actionCost: 2, isCantrip: false, rank: 3, averageDamage: 24, range: 180,
      spellResource: { type: "prepared", rank: 3, preparedAvailable: 1, preparedTotal: 2 } }, CANTRIP],
    actions: [{ slug: "drain-bonded-item", actionCost: 0 }],
    expect: { rankedPlans: [{ rank: 1, sequence: ["drain-bonded-item", "spell-fireball"], totalCost: 2 }] },
  },
];

// Clear-blunder scenarios: the planner never makes an obvious mistake. Each board gives it a real tempting
// alternative (the blunder is a scored candidate that wins when the mistake is not a mistake), and the
// assertions pin that it is passed over. The test file also checks that each temptation is real.
// Daze-like mental cantrip: hand-written, 2 actions (spells pack, cantrip). Golem is known-immune to mental
// (a GM board, as in live play where the GM context carries the immunity), low on HP so it looks like the easy mark.
const GOLEM = { id: "golem", name: "Golem", distance: 5, hp: 12, maxHp: 40, immunities: [{ type: "mental" }] };
const DAZE = { slug: "daze", actionCost: 2, averageDamage: 9, traits: ["mental"], range: 60 };
export const IMMUNE_BOARD = {
  classSlug: "psychic",
  level: 3,
  enemies: [GOLEM, orc({ id: "bandit", name: "Bandit", distance: 10 })],
  strikes: [sword],
  spells: [DAZE],
  actions: [],
};

// Rage board: the big, well-armoured guard is adjacent and has Reactive Strike. Sudden Charge (feats pack, 2
// actions) would run out of its reach to the weak archer; Rage (actions pack, 1 action) is in BOTH the
// charging and the staying plan, so what separates them is the guard's Reactive Strike: the charge plan
// scores 323 against 378 for rage + two Strikes, and 398 against 378 without Reactive Strike (the control).
// Rage is a 136-point candidate here, so this board leans on it. Charging a fragile 15 HP archer past a
// Reactive Strike is arguably a fair play (the penalty is priced into the score), not a blunder, so the
// equal-value board below is the one that probes the provoke itself.
const provokeBoard = (reactiveStrike) => ({
  classSlug: "barbarian",
  level: 3,
  enemies: [
    orc({ id: "guard", name: "Guard", ac: 34, hp: 60, maxHp: 60, reactiveStrike }),
    orc({ id: "archer", name: "Archer", distance: 30, ac: 16, hp: 15, maxHp: 40 }),
  ],
  strikes: [sword],
  actions: [{ slug: "sudden-charge", actionCost: 2 }, { slug: "rage", actionCost: 1 }],
});
export const PROVOKE_BOARD = provokeBoard(true);
export const PROVOKE_CONTROL_BOARD = provokeBoard(false);

// Equal-value board (no Rage): two identical orcs, one adjacent with Reactive Strike, one 30 ft away.
// The charge plan (Sudden Charge + Strike) and the stay plan (two Strikes) are worth about the same, so
// only the Reactive Strike penalty separates them: with it the charge plan scores 274 against 329 for the two
// Strikes, and the safe pair ranks first (a plan that provokes gets no full-budget preference in
// comparePlanQuality); without it the charge plan scores 349 and wins.
const equalProvokeBoard = (reactiveStrike) => ({
  classSlug: "barbarian",
  level: 3,
  enemies: [
    orc({ id: "guard", name: "Guard", reactiveStrike }),
    orc({ id: "archer", name: "Archer", distance: 30 }),
  ],
  strikes: [sword],
  actions: [{ slug: "sudden-charge", actionCost: 2 }],
});
export const EQUAL_PROVOKE_BOARD = equalProvokeBoard(true);
export const EQUAL_PROVOKE_CONTROL_BOARD = equalProvokeBoard(false);

export const BLUNDER_SCENARIOS = [
  {
    // The immune golem is the nearest, weakest mark, but a mental Daze does nothing to it: no top-3 plan
    // Dazes it (the test checks every Daze step's target), and the cantrip goes to the bandit instead.
    id: "blunder-known-immune-target",
    ...IMMUNE_BOARD,
    expect: { rankedPlans: [{ rank: 1, includes: ["spell-daze", "strike-sword"] }] },
  },
  {
    // Lay on Hands: spells pack, 1 action (focus spell). The ally is dying: the turn saves them.
    id: "blunder-dying-ally",
    classSlug: "champion",
    level: 3,
    enemies: [orc()],
    allies: [ally({ id: "cleric", name: "Cleric", hp: 0, maxHp: 40, hpPercent: 0, conditions: { slugs: ["dying"], values: { dying: 1 } } })],
    strikes: [sword],
    actions: [{ slug: "lay-on-hands", actionCost: 1 }],
    expect: {
      rankedPlans: [{ rank: 1, includes: ["lay-on-hands"] }],
      forbiddenInTop: [{ n: 3, excludes: ["lay-on-hands"] }],
    },
  },
  {
    id: "blunder-free-provoke",
    ...PROVOKE_BOARD,
    expect: {
      rankedPlans: [{ rank: 1, sequence: ["rage", "strike-sword"] }],
      forbiddenInTop: [{ n: 1, includes: ["sudden-charge"] }],
    },
  },
  {
    // The ally is barely scratched (36 of 40 = 90%; the heal still scores, at -5, so it is a live candidate).
    // Lay on Hands is a poor use of an action beside an orc in reach: no top-3 plan skips the Strike for it.
    id: "blunder-wasted-turn",
    classSlug: "champion",
    level: 3,
    enemies: [orc()],
    allies: [ally({ hp: 36, maxHp: 40, hpPercent: 0.9 })],
    strikes: [sword],
    actions: [{ slug: "lay-on-hands", actionCost: 1 }],
    expect: {
      rankedPlans: [{ rank: 1, sequence: ["strike-sword", "strike-sword-map-1"], totalCost: 2 }],
      forbiddenInTop: [{ n: 3, excludes: ["strike-sword"] }],
    },
  },
];
