export const ANIMIST_ACTIONS = [
  {
    slug: 'circle-of-spirits',
    role: 'buff',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['buff'],
      aura: true,
    },
    targetingProfile: {
      self: true,
    },
  },
  {
    slug: 'grudge-strike',
    role: 'damage',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['strike'],
      includesStrike: true,
    },
    targetingProfile: {
      enemy: true,
      reach: true,
    },
  },
  {
    slug: 'apparitions-enhancement',
    role: 'buff',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['buff'],
    },
    targetingProfile: {
      self: true,
    },
  },
  {
    // AoN Feats 7139: free, once per round; "If your next action is to cast a cantrip or a spell at least 2
    // ranks lower than your highest-rank spell slot", that spell costs 1 fewer action. It disperses an
    // apparition until daily preparations, so it is only worth it before such a spell.
    slug: 'apparitions-quickening',
    role: 'buff',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['buff'],
      actionDiscount: true,
      discountMaxRankBelowTop: 2,
      // Only the animist's own (divine) spells.
      discountTradition: 'divine',
    },
    targetingProfile: {
      self: true,
    },
  },
  {
    slug: 'apparitions-reflection',
    role: 'defense',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['buff'],
    },
    targetingProfile: {
      self: true,
    },
  },
];
