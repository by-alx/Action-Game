import { ALL_WALLS, type Rect } from '../shared/arena.ts';
import { newMover, nextDash, stepMover, type Input, type Mover } from '../shared/physics.ts';
import type { WorldSnap } from '../shared/protocol.ts';

/** How far behind the server everything but your own player is drawn, to hide network jitter. */
const DELAY_MS = 80;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function lerpAngle(a: number, b: number, t: number): number {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
}

/** Buffers server snapshots and blends between the two around the display time. */
export class Interpolator {
  private snaps: WorldSnap[] = [];
  private offset: number | null = null;

  push(snap: WorldSnap, now: number): void {
    this.snaps.push(snap);
    if (this.snaps.length > 40) this.snaps.shift();
    const offset = snap.time - now;
    // The fastest packets show the true clock offset; drift back slowly if latency rises.
    if (this.offset === null || offset > this.offset || this.offset - offset > 1000) this.offset = offset;
    else this.offset += (offset - this.offset) * 0.02;
  }

  sample(now: number): WorldSnap | null {
    if (this.offset === null || this.snaps.length === 0) return null;
    const t = now + this.offset - DELAY_MS;
    while (this.snaps.length > 2 && this.snaps[1].time <= t) this.snaps.shift();
    const [a, b] = this.snaps;
    if (!b || t <= a.time) return a;
    const k = Math.min(1, (t - a.time) / (b.time - a.time));

    const players = new Map(a.players.map((p) => [p.id, p]));
    const bullets = new Map(a.bullets.map((x) => [x[0], x]));
    const enemies = new Map(a.enemies.map((x) => [x[0], x]));
    return {
      ...b,
      players: b.players.map((p) => {
        const q = players.get(p.id);
        if (!q || !q.alive || !p.alive) return p; // do not slide across the arena on respawn
        return { ...p, x: lerp(q.x, p.x, k), y: lerp(q.y, p.y, k), aim: lerpAngle(q.aim, p.aim, k) };
      }),
      bullets: b.bullets.flatMap((x) => {
        const q = bullets.get(x[0]);
        return q ? [[x[0], lerp(q[1], x[1], k), lerp(q[2], x[2], k), x[3], x[4]]] : [];
      }),
      enemies: b.enemies.map((x) => {
        const q = enemies.get(x[0]);
        return q ? [x[0], x[1], lerp(q[2], x[2], k), lerp(q[3], x[3], k), x[4], x[5], x[6], x[7]] : x;
      }),
    };
  }
}

/** Runs your own movement immediately and corrects it whenever the server answers. */
export class Predictor {
  private mover: Mover = newMover({ x: 0, y: 0 });
  private prev = { x: 0, y: 0 };
  private error = { x: 0, y: 0 };
  private pending: Input[] = [];
  private seq = 0;
  alive = false;
  walls: Rect[] = ALL_WALLS;

  get dashCd() { return nextDash(this.mover); }

  step(controls: Omit<Input, 'seq'>): Input {
    const input = { ...controls, seq: ++this.seq };
    this.prev = { x: this.mover.x, y: this.mover.y };
    if (this.alive) stepMover(this.mover, input, this.walls);
    this.pending.push(input);
    if (this.pending.length > 120) this.pending.shift();
    return input;
  }

  correct(ack: number, state: Mover | null): void {
    this.pending = this.pending.filter((i) => i.seq > ack);
    if (!state) { this.alive = false; return; }
    const before = { x: this.mover.x, y: this.mover.y };
    this.mover = { ...state };
    for (const i of this.pending) stepMover(this.mover, i, this.walls);
    const dx = before.x - this.mover.x, dy = before.y - this.mover.y;
    this.prev.x -= dx;
    this.prev.y -= dy;
    if (!this.alive || Math.hypot(dx, dy) > 120) this.error = { x: 0, y: 0 }; // respawned: snap there
    else { this.error.x += dx; this.error.y += dy; }
    this.alive = true;
  }

  /** Position to draw; `alpha` is how far the frame is into the next tick. */
  position(alpha: number, dt: number): { x: number; y: number } {
    const decay = Math.exp(-dt * 14);
    this.error.x *= decay;
    this.error.y *= decay;
    return {
      x: lerp(this.prev.x, this.mover.x, alpha) + this.error.x,
      y: lerp(this.prev.y, this.mover.y, alpha) + this.error.y,
    };
  }
}

