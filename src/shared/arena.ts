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

/** Breakable walls, one cell each. The arena stays connected even with all of them standing. */
export const BRICKS: Rect[] = [
  ...quad(9, 5, 1, 1), ...quad(10, 5, 1, 1), ...quad(12, 5, 1, 1), ...quad(13, 5, 1, 1),
  ...quad(7, 7, 1, 1), ...quad(7, 8, 1, 1), ...quad(7, 9, 1, 1),
  ...quad(16, 4, 1, 1), ...quad(16, 5, 1, 1), ...quad(19, 5, 1, 1),
  ...quad(3, 8, 1, 1), ...quad(4, 8, 1, 1),
  ...quad(17, 10, 1, 1), ...quad(19, 10, 1, 1),
];
export const BRICK_HP = 5;
export const CRATE_HP = 2;

/** The cell a crate fills, given its centre. */
export const crateRect = (at: Vec): Rect => ({ x: at.x - CELL / 2, y: at.y - CELL / 2, w: CELL, h: CELL });

/** Everything solid right now, given the health of each brick wall and the crates standing around. */
export const solidWalls = (brickHp: number[], crates: Rect[]): Rect[] =>
  [...WALLS, ...BRICKS.filter((_, i) => brickHp[i] > 0), ...crates];
export const ALL_WALLS: Rect[] = [...WALLS, ...BRICKS];

export const SPAWNS: Vec[] = [
  { x: 120, y: 120 }, { x: 1480, y: 760 }, { x: 1480, y: 120 }, { x: 120, y: 760 },
  { x: 800, y: 100 }, { x: 800, y: 780 }, { x: 100, y: 440 }, { x: 1500, y: 440 },
];

/**
 * Where crates and health appear: cell centres, clear of spawns, that leave every route open even if
 * all are filled. There are far more than are used at a time, so you can't just camp one.
 */
export const PICKUP_SPOTS: Vec[] = [
  ...quad(5, 6, 1, 1), ...quad(13, 2, 1, 1), ...quad(9, 7, 1, 1),
  ...quad(15, 8, 1, 1), ...quad(18, 7, 1, 1), ...quad(10, 9, 1, 1),
].map((r) => ({ x: r.x + CELL / 2, y: r.y + CELL / 2 }));
