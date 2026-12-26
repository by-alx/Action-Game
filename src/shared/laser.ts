import { ARENA_H, BORDER, CELL, type Laser, type Rect } from './arena.ts';

export const LASER_DAMAGE = 4;
/** Half the beam's width. */
export const LASER_R = 6;
/** After a hit, the same target is spared this long. */
export const LASER_PAUSE = 1;

/** The match countdown; the laser rests until it is over. */
export const COUNTDOWN = 3;
const OFF_SECONDS = 2.5;
/** The last part of the off time, when it shows where it will strike. */
const WARNING_SECONDS = 1;
const ON_SECONDS = 2.5;
const CYCLE_SECONDS = OFF_SECONDS + ON_SECONDS;
/**
 * There and back again. Three sweeps take exactly four on/off cycles, so every spot is hit regularly, and
 * from both ends. With most other ratios some spots stay safe for long or are only ever hit from one end.
 */
const SWEEP_SECONDS = CYCLE_SECONDS * 4 / 3;

export type LaserEnd = 'top' | 'bottom';

/** Where the laser is, what it does and which end it (next) comes from. Depends on the match time only, so clients need no extra data. */
export function laserAt({ from, to }: Laser, time: number): { x: number; state: 'off' | 'warning' | 'on'; end: LaserEnd } {
  const t = Math.max(0, time - COUNTDOWN);
  const sweep = (t / SWEEP_SECONDS + 0.25) % 1; // starts in the middle, heading right
  const x = from + (to - from) * (sweep < 0.5 ? sweep * 2 : 2 - sweep * 2);
  const phase = t % CYCLE_SECONDS;
  return {
    x,
    state: phase >= OFF_SECONDS ? 'on' : phase >= OFF_SECONDS - WARNING_SECONDS ? 'warning' : 'off',
    end: Math.floor(t / CYCLE_SECONDS) % 2 === 0 ? 'top' : 'bottom',
  };
}

/** The stretch a beam at `x` covers, as [top, bottom]: from its end to the first permanent wall. */
export function beam(walls: Rect[], x: number, end: LaserEnd): [number, number] {
  const inWay = walls.filter((w) => !BORDER.includes(w) && x >= w.x && x < w.x + w.w);
  const top = CELL, bottom = ARENA_H - CELL;
  return end === 'top' ? [top, Math.min(bottom, ...inWay.map((w) => w.y))] : [Math.max(top, ...inWay.map((w) => w.y + w.h)), bottom];
}
