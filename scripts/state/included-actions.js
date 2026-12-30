// What an action lets its user do as part of itself, read from its own text: Sudden Charge { stride: 2, strike: 1 },
// Doctor's Visitation { stride: 1, "battle-medicine": 1, … }. Those uses are paid for by the action.
const NAMES = {
  Strike: "strike", Stride: "stride", Step: "step", Fly: "fly", Swim: "swim", Climb: "climb", Burrow: "burrow", Leap: "leap", Crawl: "crawl", Stand: "stand",
  "High Jump": "high-jump", "Long Jump": "long-jump", "Tumble Through": "tumble-through", Balance: "balance", Sneak: "sneak", Hide: "hide", Mount: "mount",
  Interact: "interact", Release: "release", "Drop Prone": "drop-prone", "Take Cover": "take-cover", "Raise a Shield": "raise-a-shield", "Raise your Shield": "raise-a-shield",
  Trip: "trip", Shove: "shove", Grapple: "grapple", Disarm: "disarm", Reposition: "reposition", Escape: "escape", "Force Open": "force-open",
  Feint: "feint", Demoralize: "demoralize", "Create a Diversion": "create-a-diversion", "Dirty Trick": "dirty-trick", Steal: "steal", "Palm an Object": "palm-an-object",
  Seek: "seek", "Sense Motive": "sense-motive", "Point Out": "point-out", "Recall Knowledge": "recall-knowledge", "Command an Animal": "command-an-animal",
  "Battle Medicine": "battle-medicine", "Administer First Aid": "administer-first-aid", "Treat Poison": "treat-poison", "Treat Condition": "treat-condition",
  "Elemental Blast": "elemental-blast", Spellstrike: "spellstrike", "Flurry of Blows": "flurry-of-blows",
};
const KEYS = new Map(Object.entries(NAMES).map(([name, key]) => [name.toLowerCase(), key]));
const TITLES = new Map(Object.entries(NAMES).map(([name, key]) => [key, name]));
const NAME = `(?:${Object.keys(NAMES).sort((a, b) => b.length - a.length).join("|")})`;
const NUMBERS = { a: 1, an: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, another: 1, your: 1 };
const MAKE = "(?:make|attempt|perform|take|use)";
const MOVES = new Set(["stride", "step", "fly", "swim", "climb", "burrow", "leap", "crawl", "sneak", "tumble-through", "balance"]);
const NOT_AN_ACT = "(?! (?:actions?|checks?|attempts?|DC|rolls?|activit|reactions?|trait|speed|distance)\\b)";
// "make two melee Strikes", "attempt a check to Trip", "attempt to Shove", "Stride", "cast a spell"
const DEED = new RegExp([
  `\\b${MAKE} (?:up to )?(a|an|one|two|three|four|five|six|another|your)\\b(?: (?!to\\b|against\\b|with\\b|checks?\\b)[\\w'/-]+,?){0,7}? (${NAME})s?\\b`,
  `\\b${MAKE} (?:(?!to\\b|the\\b|against\\b|with\\b|checks?\\b)[\\w'/-]+ ){0,3}?(Strike)s\\b`,
  `\\b(?:${MAKE}|roll)\\b[^.;]{0,70}?\\b(?:checks?|rolls?) (?:to|and) (?:attempt to |either )?(${NAME})\\b`,
  `\\b(${NAME})\\b${NOT_AN_ACT}`,
  "\\b(cast (?:a|an|one|the|your|that|any)\\b[^,.;]{0,40}?\\b(?:spell|cantrip)\\b)",
].join("|"), "i");
const HELPER = "(?:and|or|but|you|can|may|must|then|also|either|first|next|instead|immediately|both|quickly|now|each|once|up to|simply|even|automatically|use|attempt to|attempt once to|choose to|try to|spend a mythic point|:|—|-)";
const LEAD = new RegExp(`^(?:${HELPER}[\\s,]*)*$`, "i");
const NOT_NOW = /\b(?:if|when|whenever|until|unless|while|after|before|once you|time you|that you|as you|where you|because|though|than|without|can't|cannot|don't|didn't|not|instead of|rather than|each time|any time|next)\b/i;
// Said of the turns to come, or of an extra action: nothing this action pays for.
const LATER = /\b(?:extra|additional|single) actions?\b|\bcan use (?:it|this) (?:only )?to\b|^(?:until|for (?:the next )?\d|during that time|on your next)\b|\bon each of your turns\b|\beach (?:round|turn)\b|\bconcealment\b|\bquickened\b|\braging\b|\byou can make\b[^.]*\bStrikes\b|\bonly Strikes\b/i;
const SOMEONE = /^(?:(?:and|but|or|then) )?(?:your|the|a|an|it|its|they|their|this|that|these|those|each|any|all|allies|creatures?|enemies|he|she|one of)\b/i;
const SECTIONS = /^\s*(?:Requirements?|Trigger|Frequency|Prerequisites?|Special|Cost|Access|Note|Craft Requirements|Destruction|Heightened|Usage|Activate)\b/;

// "If all three Strikes are successful", "make two melee Strikes instead of one": how many there are, said in passing.
const IN_ALL = /\b(?:(both)|all (three|four|five|six)|make (two|three) (?:[\w-]+ ){0,3}?(?=Strikes instead of one)) ?(?:[\w-]+ ){0,2}?Strikes\b/;
// What is itself made of others.
const MADE_OF = { spellstrike: { spell: 1, strike: 1 }, "flurry-of-blows": { strike: 2 } };

const plain = (html, localize) => String(html ?? "")
  .replace(/@Localize\[([^\]]+)\]/g, (_match, key) => localize(key))
  .replace(/\[\[\/act ([a-z-]+)[^\]]*\]\](?:\{([^}]*)\})?/g, (_match, slug, label) => TITLES.get(slug) ?? label ?? "")
  .replace(/\[\[[^\]]*\]\](?:\{([^}]*)\})?/g, "$1")
  .replace(/@\w+\[[^\]]*\](?:\{([^}]*)\})?/g, "$1")
  .replace(/<\/?(?:p|br|hr|li|ul|ol|h\d|tr|td|div|section)\b[^>]*>/gi, "¶").replace(/<[^>]*>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&(?:rsquo|#39|apos);|’/g, "'").replace(/&[mn]dash;/g, "—").replace(/\s+/g, " ");

function read(html, localize = (key) => globalThis.game?.i18n?.localize?.(key) ?? key) {
  const total = {};
  let moves = 0;
  let strikes = 0;
  for (const block of plain(html, localize).split("¶")) {
    if (SECTIONS.test(block)) continue;
    for (const sentence of block.split(/(?<=[.!?;:])\s+/)) {
      const all = /\bspend\b/.test(sentence) ? null : IN_ALL.exec(sentence);
      if (all) strikes = Math.max(strikes, all[1] ? 2 : NUMBERS[all[2] ?? all[3]]);
      if (LATER.test(sentence)) continue;
      const found = {};
      let theirs = false;
      // A comma, or a new act after "and", "or" or "then", starts the next clause.
      const clauses = sentence.trim().split(new RegExp(`,\\s+|\\s*[()—]\\s*|\\s+(?=(?:and|or|then|but) (?:${HELPER} )*(?:${NAME}\\b|${MAKE}\\b|cast\\b|you\\b|it\\b|your\\b|the\\b))`)).filter(Boolean);
      clauses.forEach((clause, index) => {
        const you = clause.search(/\byou\b/i);
        if (NOT_NOW.test(you >= 0 ? clause.slice(0, Math.min(you + 9, DEED.exec(clause)?.index ?? you + 9)) : clause.slice(0, DEED.exec(clause)?.index ?? clause.length))) theirs = true;
        else if (you >= 0) theirs = false;
        else if (SOMEONE.test(clause)) theirs = true;
        else if (index === 0 || new RegExp(`^(?:${HELPER} )*${MAKE}\\b`).test(clause)) theirs = false;
        if (theirs) return;
        let rest = clause;
        for (let match = DEED.exec(rest); match; match = DEED.exec(rest)) {
          const [whole, count, made, several, checked, bare, spell] = match;
          const before = rest.slice(0, match.index);
          rest = rest.slice(match.index + whole.length);
          const name = made ?? several ?? checked ?? bare;
          // "stand", "hide" or "step" without a capital is an ordinary word.
          if (name && !/^[A-Z]/.test(name)) continue;
          const at = before.search(/\byou\b(?!.*\byou\b)/i);
          const own = at >= 0 ? before.slice(at) : before;
          if ((at > 0 && NOT_NOW.test(before.slice(Math.max(0, at - 14), at))) || (bare ? !LEAD.test(own.trim()) : /\bto $|can't|cannot/.test(own) && at < 0)) {
            if (bare && /\b(?:to|can't|cannot|not)\b/i.test(own)) theirs = true;
            continue;
          }
          const key = spell ? "spell" : KEYS.get(name.toLowerCase());
          const times = /^s? twice\b/.test(rest) ? 2 : /^s? (?:up to )?three times\b/.test(rest) ? 3 : /^s? (?:up to )?four times\b/.test(rest) ? 4 : several ? 2 : made ? NUMBERS[count.toLowerCase()] * (/^s? with each\b/.test(rest) ? 2 : 1) : 1;
          found[key] ??= { times: 0, more: 0 };
          if (/^another$/i.test(count ?? "") || (made && /\b(?:second|third|additional)\b/i.test(whole)) || /^s? again\b/.test(rest)) found[key].more += times;
          else found[key].times = / or /.test(sentence) ? Math.max(found[key].times, times) : found[key].times + times;
          if (key === "command-an-animal") theirs = true;
          if (theirs) return;
        }
      });
      for (const [key, { times, more }] of Object.entries(found)) total[key] = Math.max(total[key] ?? 0, times) + more;
      const walked = Object.entries(found).filter(([key]) => MOVES.has(key)).map(([, { times, more }]) => times + more);
      if (walked.length) moves = Math.max(moves, / or /.test(sentence) ? Math.max(...walked) : walked.reduce((sum, n) => sum + n, 0));
    }
  }
  // Tandem Strike: one of both is the eidolon's.
  if (total.strike && !/\byour (?:eidolon|companion|animal companion|ally) (?:makes|attempts|Strikes)\b/i.test(html)) total.strike = Math.max(total.strike, strikes);
  // Channel Elements: "a 1-action Elemental Blast or a 1-action stance impulse".
  if (/\b1-action stance impulse\b/i.test(plain(html, localize))) total["stance-impulse"] = 1;
  for (const [key, parts] of Object.entries(MADE_OF)) {
    if (total[key]) for (const [part, times] of Object.entries(parts)) total[part] = Math.max(total[part] ?? 0, times);
  }
  return { total, moves };
}

/** { strike: 2, trip: 1, spell: 1 … }: how many of each the text says its user does; empty when it is only talking about them. */
export const includedActions = (html, localize) => read(html, localize).total;

/** How often the user moves as part of it, whichever way: Sudden Charge 2, "Stride or Step" 1. */
export const includedMoves = (html, localize) => read(html, localize).moves;
