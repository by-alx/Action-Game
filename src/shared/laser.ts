import { ARENA_H, BORDER, CELL, type Laser, type Rect } from './arena.ts';

export const LASER_DAMAGE = 4;
/** Half the beam's width. */
export const LASER_R = 6;
/** After a hit, the same target is spared this long. */
export const LASER_PAUSE = 1;

/** The match countdown; the laser rests until it is over. */
export const COUNTDOWN = 3;
const OFF_SECONDS = 3;
/** The last part of the off time, when it shows where it will strike. */
const WARNING_SECONDS = 1;
const ON_SECONDS = 2.5;
/** There and back again. Exactly two on/off cycles, or some spots would stay safe for most of a match. */
const SWEEP_SECONDS = 2 * (OFF_SECONDS + ON_SECONDS);

/** Where the laser is and what it does. Depends on the match time only, so clients need no extra data. */
export function laserAt({ from, to }: Laser, time: number): { x: number; state: 'off' | 'warning' | 'on' } {
  const t = Math.max(0, time - COUNTDOWN);
  const sweep = (t / SWEEP_SECONDS + 0.25) % 1; // starts in the middle, heading right
  const x = from + (to - from) * (sweep < 0.5 ? sweep * 2 : 2 - sweep * 2);
  const phase = t % (OFF_SECONDS + ON_SECONDS);
  return { x, state: phase >= OFF_SECONDS ? 'on' : phase >= OFF_SECONDS - WARNING_SECONDS ? 'warning' : 'off' };
}

/** The stretches a beam at `x` covers, as [top, bottom]: all the way, or from either end up to a wall. */
export function beams(walls: Rect[], x: number): [number, number][] {
  const top = CELL, bottom = ARENA_H - CELL;
  const inWay = walls.filter((w) => !BORDER.includes(w) && x >= w.x && x < w.x + w.w);
  if (inWay.length === 0) return [[top, bottom]];
  return [[top, Math.min(...inWay.map((w) => w.y))], [Math.max(...inWay.map((w) => w.y + w.h)), bottom]];
}
