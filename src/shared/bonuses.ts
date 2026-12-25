export const MAX_HP = 5;
/** How long each bonus lasts. The shield, not listed, stays until it blocks a hit. */
export const BONUS_SECONDS = { triple: 10, bounce: 10, speed: 10, doubleDash: 10, shock: 10, vampire: 15, berserk: 10 };
export type TimedBonus = keyof typeof BONUS_SECONDS;
export const TIMED = Object.keys(BONUS_SECONDS) as TimedBonus[];
export const BONUSES = [...TIMED, 'shield'] as const;

export const BOUNCES_BOOSTED = 3;
/** Berserk multiplies damage dealt and damage taken by this. */
export const BERSERK_FACTOR = 1.5;
/** Lightning jumps from a hit enemy to the next one in reach, for a share of the hit's damage. */
export const SHOCK_JUMPS = 3;
export const SHOCK_REACH = 200;
export const SHOCK_SHARE = 0.5;
export const VAMPIRE_HEAL = 1;
/** What a health pickup restores. */
export const HEAL = 2;
