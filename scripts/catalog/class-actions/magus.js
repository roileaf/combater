export const MAGUS_ACTIONS = [
  {
    slug: 'spellstrike',
    role: 'damage',
    activityProfile: {
      includes: ['spell', 'strike'],
      includesStrike: true,
      focusedStrike: true,
      spellstrike: true,
    },
    executable: 'open-item',
    confidence: 'high',
  },
  {
    slug: 'recharge-spellstrike',
    role: 'resource-recovery',
    activityProfile: {
      includes: ['resource'],
      rechargeSpellstrike: true,
    },
    executable: 'open-item',
    confidence: 'high',
  },
  {
    slug: 'arcane-cascade',
    role: 'setup',
    activityProfile: {
      includes: ['setup'],
      stance: true,
      // Requirements: your most recent action was to cast a non-cantrip spell or Spellstrike.
      afterSpellOnly: true,
    },
    setupFor: ['strike', 'damage', 'spellstrike'],
    executable: 'open-item',
    confidence: 'high',
  },
];
