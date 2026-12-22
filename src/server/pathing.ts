import { CELL, COLS, ROWS, type Rect, type Vec } from '../shared/arena.ts';

export type Grid = Uint8Array;

export function blockedGrid(walls: Rect[]): Grid {
  const blocked = new Uint8Array(COLS * ROWS);
  for (const w of walls) {
    for (let y = w.y / CELL; y < (w.y + w.h) / CELL; y++) {
      for (let x = w.x / CELL; x < (w.x + w.w) / CELL; x++) blocked[y * COLS + x] = 1;
    }
  }
  return blocked;
}

const open = (blocked: Grid, x: number, y: number) =>
  x >= 0 && y >= 0 && x < COLS && y < ROWS && !blocked[y * COLS + x];

/** Distance in cells from every open cell to the nearest target. */
export function flowField(targets: Vec[], blocked: Grid): Int16Array {
  const dist = new Int16Array(COLS * ROWS).fill(-1);
  const queue: number[] = [];
  for (const t of targets) {
    const i = Math.floor(t.y / CELL) * COLS + Math.floor(t.x / CELL);
    if (dist[i] === -1) { dist[i] = 0; queue.push(i); }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const x = i % COLS, y = Math.floor(i / COLS);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = (y + dy) * COLS + x + dx;
      if (open(blocked, x + dx, y + dy) && dist[n] === -1) { dist[n] = dist[i] + 1; queue.push(n); }
    }
  }
  return dist;
}

/** Centre of the neighbouring cell closest to a target; diagonals never cut corners. */
export function nextStep(dist: Int16Array, from: Vec, blocked: Grid): Vec {
  const x = Math.floor(from.x / CELL), y = Math.floor(from.y / CELL);
  let best = dist[y * COLS + x], bx = x, by = y;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!open(blocked, x + dx, y + dy) || !open(blocked, x + dx, y) || !open(blocked, x, y + dy)) continue;
      const d = dist[(y + dy) * COLS + x + dx];
      if (d >= 0 && (best < 0 || d < best)) { best = d; bx = x + dx; by = y + dy; }
    }
  }
  return { x: (bx + 0.5) * CELL, y: (by + 0.5) * CELL };
}
