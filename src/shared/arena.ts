export interface Rect { x: number; y: number; w: number; h: number }
export interface Vec { x: number; y: number }

export const CELL = 40;
export const COLS = 40;
export const ROWS = 22;
export const ARENA_W = COLS * CELL;
export const ARENA_H = ROWS * CELL;

const cells = (x: number, y: number, w: number, h: number): Rect =>
  ({ x: x * CELL, y: y * CELL, w: w * CELL, h: h * CELL });

/** Mirror a block into all four quadrants, so no spawn has an advantage. */
const quad = (x: number, y: number, w: number, h: number): Rect[] => [
  cells(x, y, w, h), cells(COLS - x - w, y, w, h),
  cells(x, ROWS - y - h, w, h), cells(COLS - x - w, ROWS - y - h, w, h),
];

const mirrored = (x: number, y: number): Vec[] =>
  [{ x, y }, { x: ARENA_W - x, y }, { x, y: ARENA_H - y }, { x: ARENA_W - x, y: ARENA_H - y }];

/** The outer walls, which nothing gets through. */
export const BORDER: Rect[] = [
  cells(0, 0, COLS, 1), cells(0, ROWS - 1, COLS, 1),
  cells(0, 1, 1, ROWS - 2), cells(COLS - 1, 1, 1, ROWS - 2),
];
/** All walls sit on the cell grid; enemy pathfinding relies on that. */
export const WALLS: Rect[] = [
  ...BORDER,
  cells(18, 10, 1, 2), cells(21, 10, 1, 2),
  cells(13, 10, 1, 2), cells(26, 10, 1, 2),
  ...quad(7, 5, 2, 1), ...quad(11, 5, 1, 1), ...quad(7, 6, 1, 1), ...quad(16, 3, 1, 1),
];

const BOXES: Rect[] = [
  ...quad(12, 5, 1, 1), ...quad(13, 5, 1, 1), ...quad(7, 9, 1, 1), ...quad(19, 5, 1, 1),
  ...quad(3, 8, 1, 1), ...quad(4, 8, 1, 1), ...quad(17, 10, 1, 1),
];

/** Parts of the big walls that can be shot out, which opens new routes. */
const SEGMENTS: Rect[] = [
  ...quad(9, 5, 1, 1), ...quad(10, 5, 1, 1), ...quad(7, 7, 1, 1), ...quad(7, 8, 1, 1),
  ...quad(16, 4, 1, 1), ...quad(16, 5, 1, 1), ...quad(19, 10, 1, 1),
];

/** Everything breakable, one cell each. The arena stays connected even with all of it standing. */
export const CRATES: Rect[] = [...BOXES, ...SEGMENTS];
export const isSegment = (index: number) => index >= BOXES.length;
export const crateMaxHp = (index: number) => (isSegment(index) ? 5 : 3);

/** Everything solid right now, given the health of each crate. */
export const solidWalls = (crateHp: number[]): Rect[] => [...WALLS, ...CRATES.filter((_, i) => crateHp[i] > 0)];
export const ALL_WALLS: Rect[] = [...WALLS, ...CRATES];

export const SPAWNS: Vec[] = [
  { x: 120, y: 120 }, { x: 1480, y: 760 }, { x: 1480, y: 120 }, { x: 120, y: 760 },
  { x: 800, y: 100 }, { x: 800, y: 780 }, { x: 100, y: 440 }, { x: 1500, y: 440 },
];

/** Far more spots than there are pickups at any time, so you can't just camp one. */
export const PICKUP_SPOTS: Vec[] = [
  { x: 800, y: 260 }, { x: 800, y: 620 }, { x: 400, y: 440 }, { x: 1200, y: 440 },
  { x: 390, y: 290 }, { x: 1210, y: 290 }, { x: 390, y: 590 }, { x: 1210, y: 590 },
  { x: 300, y: 440 }, { x: 1300, y: 440 }, { x: 620, y: 440 }, { x: 980, y: 440 },
  ...mirrored(240, 240), ...mirrored(560, 130), ...mirrored(600, 320),
];
