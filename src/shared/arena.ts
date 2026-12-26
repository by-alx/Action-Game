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

/** A beam that sweeps between two x positions, comes from the top and the bottom in turn, and stops at permanent walls. */
export interface Laser { from: number; to: number }

/** All walls sit on the cell grid; enemy pathfinding relies on that. */
export interface ArenaMap {
  name: string;
  /** Permanent walls, the border included. */
  walls: Rect[];
  /** Breakable walls, one cell each. The arena stays connected even with all of them standing. */
  bricks: Rect[];
  spawns: Vec[];
  /**
   * Where crates and health appear: cell centres, clear of spawns, that leave every route open even if
   * all are filled. There are far more than are used at a time, so you can't just camp one.
   */
  spots: Vec[];
  laser: Laser | null;
}

const centre = (r: Rect): Vec => ({ x: r.x + CELL / 2, y: r.y + CELL / 2 });

const classic: ArenaMap = {
  name: 'Classic',
  walls: [
    ...BORDER,
    cells(18, 10, 1, 2), cells(21, 10, 1, 2),
    cells(13, 10, 1, 2), cells(26, 10, 1, 2),
    ...quad(7, 5, 2, 1), ...quad(11, 5, 1, 1), ...quad(7, 6, 1, 1), ...quad(16, 3, 1, 1),
  ],
  bricks: [
    ...quad(9, 5, 1, 1), ...quad(10, 5, 1, 1), ...quad(12, 5, 1, 1), ...quad(13, 5, 1, 1),
    ...quad(7, 7, 1, 1), ...quad(7, 8, 1, 1), ...quad(7, 9, 1, 1),
    ...quad(16, 4, 1, 1), ...quad(16, 5, 1, 1), ...quad(19, 5, 1, 1),
    ...quad(3, 8, 1, 1), ...quad(4, 8, 1, 1),
    ...quad(17, 10, 1, 1), ...quad(19, 10, 1, 1),
  ],
  spawns: [
    { x: 120, y: 120 }, { x: 1480, y: 760 }, { x: 1480, y: 120 }, { x: 120, y: 760 },
    { x: 800, y: 100 }, { x: 800, y: 780 }, { x: 100, y: 440 }, { x: 1500, y: 440 },
  ],
  spots: [
    ...quad(5, 6, 1, 1), ...quad(13, 2, 1, 1), ...quad(9, 7, 1, 1),
    ...quad(15, 8, 1, 1), ...quad(18, 7, 1, 1), ...quad(10, 9, 1, 1),
  ].map(centre),
  laser: null,
};

/** The top left quarter without the centre: # wall, % brick, S spawn, o pickup spot. The others mirror it. */
const COURTYARD = [
  '####################',
  '#...................',
  '#..S................',
  '#...............o...',
  '#......##%%%##......',
  '#......#............',
  '#......#...........o',
  '#..%...%..o.........',
  '#..%...%..........o.',
  '#..%...%............',
  '#..%................',
];
/** The left half of the centre, whose top and bottom differ. The right half mirrors it. */
const CENTRE = [
  '#..#..#',
  '%......',
  '%......',
  '##..##.',
];
const CENTRE_X = 13, CENTRE_Y = 9;
const find = (sign: string): Rect[] => COURTYARD.flatMap((row, y) =>
  [...row].flatMap((c, x) => (c === sign && x > 0 && y > 0 ? quad(x, y, 1, 1) : []))).concat(CENTRE.flatMap((row, y) =>
  [...row].flatMap((c, x) => (c === sign
    ? [cells(CENTRE_X + x, CENTRE_Y + y, 1, 1), cells(COLS - 1 - CENTRE_X - x, CENTRE_Y + y, 1, 1)] : []))));

const courtyard: ArenaMap = {
  name: 'Courtyard',
  walls: [...BORDER, ...find('#')],
  bricks: find('%'),
  // All outside the laser's reach.
  spawns: [...find('S').map(centre), { x: 80, y: 440 }, { x: 1520, y: 440 }, { x: 420, y: 440 }, { x: 1180, y: 440 }],
  spots: find('o').map(centre),
  laser: { from: 620, to: 980 },
};

export const MAPS = { classic, courtyard };
export type MapId = keyof typeof MAPS;

export const BRICK_HP = 5;
export const CRATE_HP = 2;

/** The cell a crate fills, given its centre. */
export const crateRect = (at: Vec): Rect => ({ x: at.x - CELL / 2, y: at.y - CELL / 2, w: CELL, h: CELL });

/** Everything solid right now, given the health of each brick wall and the crates standing around. */
export const solidWalls = (map: ArenaMap, brickHp: number[], crates: Rect[]): Rect[] =>
  [...map.walls, ...map.bricks.filter((_, i) => brickHp[i] > 0), ...crates];
