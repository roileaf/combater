export const SWASHBUCKLER_ACTIONS = [
  {
    slug: 'gain-panache',
    role: 'setup',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['setup'],
      gainPanache: true,
    },
    targetingProfile: {
      self: true,
    },
  },
  {
    slug: 'one-for-all',
    role: 'buff',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['buff'],
      ally: true,
      gainPanache: true,
    },
    targetingProfile: {
      ally: true,
    },
  },
  {
    slug: 'vexing-tumble',
    role: 'mobility',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['stride', 'setup'],
      gainPanache: true,
      // A success leaves the foe off-guard to your attacks until the end of your turn: tumble
      // first, then Strike.
      appliesCondition: 'off-guard',
      preMovementSetup: true,
    },
    targetingProfile: {
      enemy: true,
    },
    setupFor: ['strike', 'finisher'],
  },
  {
    // Confident Finisher (AoN Actions 2818): a Swashbuckler finisher Strike; it spends panache.
    slug: 'confident-finisher',
    role: 'damage',
    activityProfile: {
      includes: ['strike'],
      includesStrike: true,
      focusedStrike: true,
      finisher: true,
    },
    targetingProfile: {
      enemy: true,
      reach: true,
    },
    executable: 'open-item',
    confidence: 'high',
  },
];
