# Guide builds brief

Goal: for each assigned PF2e (Remaster) class, write `C:\tmp\combater-thaum\scripts\dev\class-sweep\guides\<class>.json`
with the feat, gear and spell picks that experienced players / popular class guides recommend for a
**combat-focused** character of that class, per subclass. A simulator builds characters at levels
1, 3, 5, 7, 9, 11, 13, 15, 17, 19 (Human, so human ancestry feats) from these lists and runs fights.

## Sources

Research online, prefer (in order): RPGBOT PF2e class handbooks (rpgbot.net/pf2/characters/classes/...),
Gortle's PF2e guides (Google Docs, linked from reddit), Paizo forum / r/Pathfinder2e build threads,
Pathbuilder shared builds, Wanderer's Guide guides. Use Remaster names (e.g. "Force Barrage" not
"Magic Missile", "Reactive Strike" not "Attack of Opportunity").

## Exact names: check against the local indexes (REQUIRED)

- `guides/roster.json`: classes and the exact subclass names the simulator uses (null = no subclass).
- `guides/feat-index.json`: every feat in the game data: `{ <class>|skill|general|ancestry: [[name, level, prerequisites, rarity, actionType], ...] }`.
  Ancestry is Human only. Every feat name you write MUST appear here exactly (case and punctuation). Prefer common rarity.
- `guides/spell-gear-index.json`: `{ spells: [[name, rank(0=cantrip), traditions]], weapons: [names], armorAndShields: [names] }`.
  Spell / weapon / armor names you write MUST appear here exactly.

A name that isn't in the index is silently dropped, so check each one (e.g. with a node one-liner over the JSON).

## File format

```json
{
  "class": "fighter",
  "sources": ["https://...", "..."],
  "default": {
    "weapons": [["Greatsword", 2]],
    "armor": "Full Plate",
    "keyAttribute": "str",
    "classFeats": { "1": ["Sudden Charge", "Reactive Shield"], "2": ["Intimidating Strike", "..."], "4": ["..."], "6": [], "8": [], "10": [], "12": [], "14": [], "16": [], "18": [], "20": [] },
    "skillFeats": ["Battle Medicine", "Intimidating Glare", "..."],
    "generalFeats": ["Toughness", "Fleet", "Incredible Initiative", "..."],
    "ancestryFeats": ["Natural Ambition is NOT allowed", "use e.g. Cooperative Nature, Clever Improviser, ..."],
    "spells": ["Fireball", "..."],
    "notes": "one or two lines on the build's play pattern"
  },
  "subclasses": {
    "<exact roster subclass name>": { "weapons": [["Longbow", 2]], "keyAttribute": "dex", "classFeats": { "1": ["..."] }, "spells": ["..."], "notes": "..." }
  }
}
```

Rules:
- `classFeats` keys are the class-feat slot levels the class actually gets (most classes: 1/2/4/6/.../20; some get class feats at odd levels or level 1 only via features—follow the class). Each value is an ORDERED preference list (best first, 2–4 names) of feats legal at that slot (feat level <= slot level). The builder takes the first one whose prerequisites are met and that isn't already taken, so it's fine to list lower-level feats at a later slot as fallbacks.
- `skillFeats`, `generalFeats`, `ancestryFeats`: ordered preference lists (8–12 names), combat-relevant first; the builder fills slots in order with the first legal untaken entry.
- Subclass entries only need what differs from `default` (they are merged over it; a subclass `classFeats` slot list replaces the default list for that slot). Give every subclass in the roster an entry, even if small (e.g. its signature feat chain or weapon choice).
- `weapons`: `[name, hands]` pairs from the weapons index; a shield is `["Steel Shield", 1]`. Omit to keep the simulator's default. Leave `weapons: []` for unarmed classes (monk) — the simulator gives Handwraps.
- `keyAttribute`: one of str/dex/con/int/wis/cha (only if the subclass changes it, e.g. a Dex ranged build).
- `spells` (casters only): 10–25 favorite spells across ranks, cantrips first, that the guides recommend for combat for that tradition/subclass. The builder fills remaining slots itself.
- No archetype/dedication feats, no Animal Companion / Familiar feats (the simulator can't use them), no Natural Ambition / General Training / Ancestral Paragon (they grant extra feat choices it can't follow).
- Skip pure downtime/exploration feats.
- Keep it combat-focused and realistic: what a typical optimized-but-not-cheesy player picks.

Return (as your final message) only: the files you wrote, how many names you dropped because they weren't in the index, and anything you could not find a guide for.
