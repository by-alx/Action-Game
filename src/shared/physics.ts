import { BORDER, type Rect, type Vec } from './arena.ts';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const PLAYER_R = 18;
export const PLAYER_SPEED = 275;
export const SPEED_BOOST = 1.4;
export const DASH_SPEED = 900;
export const DASH_TIME = 0.16;
export const DASH_COOLDOWN = 1.4;
export const BULLET_R = 5;

/** The part of a player that the client predicts. Both sides must step it identically. */
export interface Mover {
  x: number; y: number; vx: number; vy: number;
  dashT: number; dashCd: number; dashX: number; dashY: number;
  /** Seconds left of the speed and double dash bonuses, and the cooldown of the extra dash. */
  speed: number; doubleDash: number; dash2Cd: number;
}

export interface Input {
  seq: number; mx: number; my: number; dash: boolean; fire: boolean; aim: number;
}

export function newMover(at: Vec): Mover {
  return { x: at.x, y: at.y, vx: 0, vy: 0, dashT: 0, dashCd: 0, dashX: 0, dashY: 0, speed: 0, doubleDash: 0, dash2Cd: 0 };
}

export function wallAt(x: number, y: number, r: number, walls: Rect[]): Rect | null {
  for (const w of walls) {
    const dx = x - Math.max(w.x, Math.min(x, w.x + w.w));
    const dy = y - Math.max(w.y, Math.min(y, w.y + w.h));
    if (dx * dx + dy * dy < r * r) return w;
  }
  return null;
}

/** Push a circle out of any wall it overlaps. */
export function resolveWalls(p: Vec, r: number, walls: Rect[]): void {
  for (const w of walls) {
    const nx = Math.max(w.x, Math.min(p.x, w.x + w.w));
    const ny = Math.max(w.y, Math.min(p.y, w.y + w.h));
    const dx = p.x - nx, dy = p.y - ny;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) continue;
    if (d2 > 0) {
      const d = Math.sqrt(d2);
      p.x = nx + (dx / d) * r;
      p.y = ny + (dy / d) * r;
      continue;
    }
    // Centre is inside the wall: leave through the nearest face.
    const left = p.x - w.x, right = w.x + w.w - p.x, top = p.y - w.y, bottom = w.y + w.h - p.y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) p.x = w.x - r;
    else if (m === right) p.x = w.x + w.w + r;
    else if (m === top) p.y = w.y - r;
    else p.y = w.y + w.h + r;
  }
}

/** Seconds until the player can dash again. */
export const nextDash = (p: Mover): number => (p.doubleDash > 0 ? Math.min(p.dashCd, p.dash2Cd) : p.dashCd);

/** Advance one tick. Returns true if a dash started. */
export function stepMover(p: Mover, input: Input, walls: Rect[]): boolean {
  let { mx, my } = input;
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }

  p.dashCd = Math.max(0, p.dashCd - DT);
  p.dash2Cd = Math.max(0, p.dash2Cd - DT);
  p.speed = Math.max(0, p.speed - DT);
  p.doubleDash = Math.max(0, p.doubleDash - DT);
  const started = input.dash && nextDash(p) === 0;
  if (started) {
    // A second dash during the first one adds to it, so a quick double tap wastes nothing.
    p.dashT += DASH_TIME;
    if (p.dashCd === 0) p.dashCd = DASH_COOLDOWN;
    else p.dash2Cd = DASH_COOLDOWN;
    p.dashX = len > 0.1 ? mx / Math.hypot(mx, my) : Math.cos(input.aim);
    p.dashY = len > 0.1 ? my / Math.hypot(mx, my) : Math.sin(input.aim);
  }
  if (p.dashT > 0) {
    p.dashT = Math.max(0, p.dashT - DT);
    p.vx = p.dashX * DASH_SPEED;
    p.vy = p.dashY * DASH_SPEED;
  } else {
    const k = Math.min(1, 16 * DT);
    const speed = PLAYER_SPEED * (p.speed > 0 ? SPEED_BOOST : 1);
    p.vx += (mx * speed - p.vx) * k;
    p.vy += (my * speed - p.vy) * k;
  }
  p.x += p.vx * DT;
  p.y += p.vy * DT;
  resolveWalls(p, PLAYER_R, walls);
  return started;
}

export interface Flight {
  x: number; y: number; vx: number; vy: number;
  /** Walls it can still pass through. */
  pierce: number;
  /** True while passing through one. */
  inside: boolean;
  /** Blocks it has damaged on the way through. They still count as wall if that broke them. */
  struck: Rect[];
}

/**
 * Advance a projectile by `dt`. Returns the wall it touched, if any: it either
 * entered it (`inside` is now true) or was reflected. Touching blocks count as one wall.
 */
export function stepBullet(b: Flight, walls: Rect[], dt = DT): Rect | null {
  if (b.inside && !wallAt(b.x, b.y, BULLET_R, walls) && !wallAt(b.x, b.y, BULLET_R, b.struck)) b.inside = false;
  const solid = b.inside ? BORDER : walls;
  const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
  if (b.pierce > 0 && !b.inside) {
    const wall = wallAt(nx, ny, BULLET_R, walls);
    if (wall && !BORDER.includes(wall)) {
      b.pierce--;
      b.inside = true;
      b.x = nx;
      b.y = ny;
      return wall;
    }
  }
  let hit: Rect | null = null;
  const side = wallAt(nx, b.y, BULLET_R, solid);
  if (side) { b.vx = -b.vx; hit = side; } else b.x = nx;
  const cap = wallAt(b.x, ny, BULLET_R, solid);
  if (cap) { b.vy = -b.vy; hit = cap; } else b.y = ny;
  return hit;
}

export function clearPath(a: Vec, b: Vec, r: number, walls: Rect[]): boolean {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.ceil(d / 10);
  for (let i = 1; i < n; i++) {
    if (wallAt(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n, r, walls)) return false;
  }
  return true;
}
