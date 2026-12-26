import { ARENA_H, ARENA_W, CELL } from '../shared/arena.ts';
import { PLAYER_R } from '../shared/physics.ts';
import { ROBOT, type GameEvent, type WorldSnap } from '../shared/protocol.ts';
import { BLAST_RADIUS, WEAPON_TYPES } from '../shared/weapons.ts';
import { blinkedOut, disc, pickupColor } from './icons.ts';

type Kind = 'streak' | 'shard' | 'smoke';
interface Bit { kind: Kind; x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; turn: number; spin: number }
interface Wave { x: number; y: number; r: number; life: number; max: number; color: string; width: number }
interface Flash { x: number; y: number; r: number; life: number; max: number; color: string }
interface Muzzle { x: number; y: number; aim: number; size: number; life: number }
interface Mark { x: number; y: number; life: number; color: string; blobs: [number, number, number][]; scorch: boolean }
interface Tracer { ax: number; ay: number; bx: number; by: number; life: number; color: string }
interface Ghost { x: number; y: number; life: number; color: string }

const MUZZLE = 0.07, TRACER = 0.3, GHOST = 0.28, MARK = 12, MAX_BITS = 900;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const sprites = new Map<string, HTMLCanvasElement>();
/** A soft round light, drawn once per colour; far cheaper than canvas shadows. */
function light(color: string): HTMLCanvasElement {
  let c = sprites.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const fade = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    fade.addColorStop(0, color);
    fade.addColorStop(0.25, `${color}88`);
    fade.addColorStop(0.6, `${color}22`);
    fade.addColorStop(1, `${color}00`);
    g.fillStyle = fade;
    g.fillRect(0, 0, 128, 128);
    sprites.set(color, c);
  }
  return c;
}

/** Light, sparks, smoke and marks, drawn around what the Renderer draws. */
export class Effects {
  private bits: Bit[] = [];
  private waves: Wave[] = [];
  private flashes: Flash[] = [];
  private muzzles: Muzzle[] = [];
  private marks: Mark[] = [];
  private tracers: Tracer[] = [];
  private ghosts: Ghost[] = [];
  private struck = new Map<number, number>();
  private dashing = new Map<number, number>();
  private before = new Map<number, [number, number]>();
  private readonly g: CanvasRenderingContext2D;

  constructor(g: CanvasRenderingContext2D) { this.g = g; }

  reset(): void {
    this.bits = []; this.waves = []; this.flashes = []; this.muzzles = []; this.marks = []; this.tracers = []; this.ghosts = [];
    this.struck.clear(); this.dashing.clear(); this.before.clear();
  }

  private spray(kind: Kind, n: number, x: number, y: number, speed: number, color: string, size: number, life: number, aim = 0, spread = Math.PI): void {
    for (let i = 0; i < n && this.bits.length < MAX_BITS; i++) {
      const a = aim + rnd(-spread, spread), s = speed * rnd(0.25, 1), max = life * rnd(0.5, 1);
      this.bits.push({ kind, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: max, max, size: size * rnd(0.6, 1.3), color, turn: rnd(0, 6), spin: rnd(-14, 14) });
    }
  }
  private flash(x: number, y: number, r: number, max: number, color: string): void { this.flashes.push({ x, y, r, life: max, max, color }); }
  private wave(x: number, y: number, r: number, max: number, color: string, width: number): void { this.waves.push({ x, y, r, life: max, max, color, width }); }
  private mark(x: number, y: number, color: string, scorch: boolean, reach: number): void {
    const blobs = Array.from({ length: scorch ? 9 : 14 }, (): [number, number, number] => {
      const a = rnd(0, Math.PI * 2), d = reach * Math.random() ** (scorch ? 1 : 0.7);
      return [Math.cos(a) * d, Math.sin(a) * d, rnd(0.1, 0.35) * (reach - d * 0.6)];
    });
    this.marks.push({ x, y, life: MARK, color, blobs, scorch });
    if (this.marks.length > 40) this.marks.shift();
  }

  event(e: GameEvent, colorOf: (id: number) => string): void {
    switch (e.k) {
      case 'fire': {
        if (e.w === 'flame' || e.w === 'katana' || e.w === 'bow') break;
        const size = { pistol: 19, mp: 14, sniper: 33, rocket: 33 }[e.w];
        const reach = e.w === 'sniper' ? 42 : e.w === 'rocket' ? 38 : 28;
        const x = e.x + Math.cos(e.aim) * reach, y = e.y + Math.sin(e.aim) * reach;
        this.muzzles.push({ x, y, aim: e.aim, size, life: MUZZLE });
        this.spray('streak', e.w === 'mp' ? 2 : 5, x, y, 420, '#ffd98a', 2.5, 0.16, e.aim, 0.4);
        if (e.w === 'rocket') this.spray('smoke', 5, e.x - Math.cos(e.aim) * 24, e.y - Math.sin(e.aim) * 24, 130, '#8a8099', 12, 0.6, e.aim + Math.PI, 0.5);
        break;
      }
      case 'bounce': this.spray('streak', 5, e.x, e.y, 300, '#ffe9b8', 2, 0.22); break;
      case 'reflect':
        this.flash(e.x, e.y, 60, 0.16, '#ffffff');
        this.wave(e.x, e.y, 38, 0.22, colorOf(e.by), 4);
        this.spray('streak', 12, e.x, e.y, 520, '#ffffff', 2.5, 0.25);
        break;
      case 'hit':
        if (e.v !== ROBOT) this.struck.set(e.v, 0.12);
        this.flash(e.x, e.y, 40, 0.12, '#ffffff');
        this.spray('streak', Math.ceil(7 * Math.min(1.5, 0.4 + e.damage)), e.x, e.y, 380, e.v === ROBOT ? '#ff7a66' : colorOf(e.v), 3, 0.28);
        break;
      case 'dash': this.dashing.set(e.by, 0.17); break;
      case 'block': this.wave(e.x, e.y, 60, 0.3, '#3fc6ff', 5); this.spray('shard', 8, e.x, e.y, 260, '#9fe2ff', 6, 0.45); break;
      case 'blast':
        this.mark(e.x, e.y, '#0d0912', true, BLAST_RADIUS * 0.62);
        this.flash(e.x, e.y, BLAST_RADIUS * 1.65, 0.3, '#ffb347');
        this.flash(e.x, e.y, BLAST_RADIUS * 0.8, 0.14, '#fff6d8');
        this.wave(e.x, e.y, BLAST_RADIUS * 1.4, 0.42, '#ffd9a0', 7);
        this.spray('smoke', 9, e.x, e.y, 170, '#6d6379', 24, 1);
        this.spray('streak', 16, e.x, e.y, 760, '#ffc46b', 3.5, 0.42);
        break;
      case 'boom': {
        const boss = e.type === 'boss', color = colorOf(e.owner);
        this.mark(e.x, e.y, '#0d0912', true, boss ? 110 : 34);
        this.flash(e.x, e.y, (boss ? 300 : 75) * 1.1, boss ? 0.5 : 0.24, color);
        this.wave(e.x, e.y, boss ? 330 : 70, boss ? 0.7 : 0.32, color, boss ? 10 : 5);
        this.spray('shard', boss ? 30 : 7, e.x, e.y, boss ? 520 : 300, color, boss ? 15 : 9, boss ? 1 : 0.6);
        this.spray('smoke', boss ? 16 : 3, e.x, e.y, 110, '#6d6379', boss ? 34 : 15, 0.9);
        break;
      }
      case 'kill':
        this.mark(e.x, e.y, colorOf(e.v), false, 46);
        this.flash(e.x, e.y, 143, 0.3, colorOf(e.v));
        this.wave(e.x, e.y, 150, 0.45, colorOf(e.v), 7);
        this.spray('shard', 12, e.x, e.y, 430, colorOf(e.v), 11, 0.8);
        this.spray('streak', 12, e.x, e.y, 620, '#ffffff', 3, 0.35);
        break;
      case 'break':
        this.spray('shard', 8, e.x, e.y, 240, e.crate ? '#c98a4b' : '#8a78b0', 9, 0.65);
        this.spray('smoke', 4, e.x, e.y, 70, e.crate ? '#8d7259' : '#7b7090', 18, 0.7);
        break;
      case 'power': this.wave(e.x, e.y, 60, 0.35, pickupColor(e.type), 5); this.flash(e.x, e.y, 90, 0.3, pickupColor(e.type)); break;
      case 'zap': for (const [x, y] of e.path) this.flash(x, y, 70, 0.22, '#8fa6ff'); break;
      case 'heal': this.wave(e.x, e.y, 46, 0.4, '#e0447c', 4); break;
    }
  }

  private glow(x: number, y: number, r: number, color: string, alpha: number): void {
    this.g.globalAlpha = alpha;
    this.g.drawImage(light(color), x - r, y - r, r * 2, r * 2);
  }

  /** On the floor, under the walls: marks and the dots, which a shock wave pushes aside. */
  ground(dt: number): void {
    const { g } = this;
    this.marks = this.marks.filter((m) => (m.life -= dt) > 0);
    for (const m of this.marks) {
      g.globalAlpha = Math.min(1, m.life / 4) * (m.scorch ? 0.35 : 0.19);
      g.fillStyle = m.color;
      g.beginPath();
      for (const [x, y, r] of m.blobs) { g.moveTo(m.x + x + r, m.y + y); g.arc(m.x + x, m.y + y, r, 0, Math.PI * 2); }
      g.fill();
    }
    g.globalAlpha = 1;
    if (this.waves.length === 0) return;
    for (let x = CELL * 2; x < ARENA_W - CELL; x += CELL) for (let y = CELL * 2; y < ARENA_H - CELL; y += CELL) {
      for (const w of this.waves) {
        const d = Math.hypot(x - w.x, y - w.y) || 1, front = w.r * 1.5 * (1 - w.life / w.max);
        const near = 1 - Math.abs(d - front) / 45;
        if (near <= 0) continue;
        const push = near * 9 * (w.life / w.max);
        g.globalAlpha = near * (w.life / w.max);
        g.fillStyle = w.color;
        g.fillRect(x + ((x - w.x) / d) * push - 2, y + ((y - w.y) / d) * push - 2, 4, 4);
      }
    }
    g.globalAlpha = 1;
  }

  /** Light under players and robots, and ghosts behind a dash. */
  below(world: WorldSnap, colorOf: (id: number) => string, dt: number): void {
    const { g } = this;
    for (const [id, t] of this.dashing) {
      if (t <= 0) { this.dashing.delete(id); continue; }
      this.dashing.set(id, t - dt);
      const p = world.players.find((q) => q.id === id);
      if (p?.alive) this.ghosts.push({ x: p.x, y: p.y, life: GHOST, color: colorOf(id) });
    }
    this.ghosts = this.ghosts.filter((s) => (s.life -= dt) > 0);
    for (const s of this.ghosts) {
      g.globalAlpha = (s.life / GHOST) * 0.22;
      g.fillStyle = s.color;
      disc(g, s.x, s.y, PLAYER_R * (0.5 + 0.5 * s.life / GHOST));
      g.fill();
    }
    g.globalCompositeOperation = 'lighter';
    const pulse = 0.85 + 0.15 * Math.sin(world.time / 260);
    for (const p of world.players) if (p.alive) this.glow(p.x, p.y, 70, colorOf(p.id), 0.26);
    for (const e of world.enemies) if (!e[5]) this.glow(e[2], e[3], e[1] === 'boss' ? 150 : 55, colorOf(e[6]), 0.25);
    for (const u of world.powers) if (!blinkedOut(u[4], world.time)) this.glow(u[2], u[3], 62 * pulse, pickupColor(u[1]), 0.35);
    for (const c of world.crates) this.glow(c[1], c[2], 55, '#ffd23f', 0.15);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }

  /** Everything bright, on top. */
  above(world: WorldSnap, colorOf: (id: number) => string, dt: number): void {
    const { g } = this;
    for (const [id, t] of this.struck) {
      if (t <= 0) { this.struck.delete(id); continue; }
      this.struck.set(id, t - dt);
      const p = world.players.find((q) => q.id === id);
      if (!p?.alive) continue;
      g.globalAlpha = Math.min(1, t / 0.12) * 0.85;
      g.fillStyle = '#fff';
      disc(g, p.x, p.y, PLAYER_R);
      g.fill();
    }

    this.bits = this.bits.filter((b) => (b.life -= dt) > 0);
    for (const b of this.bits) {
      const left = b.life / b.max, drag = Math.exp(-dt * (b.kind === 'smoke' ? 3 : 4));
      b.vx *= drag; b.vy *= drag; b.x += b.vx * dt; b.y += b.vy * dt; b.turn += b.spin * dt;
      if (b.kind === 'smoke') {
        g.globalAlpha = left * 0.22;
        g.fillStyle = b.color;
        disc(g, b.x, b.y, b.size * (1.7 - left));
        g.fill();
      } else if (b.kind === 'shard') {
        g.globalAlpha = Math.min(1, left * 1.6);
        g.fillStyle = b.color;
        const c = Math.cos(b.turn) * b.size * 0.6, s = Math.sin(b.turn) * b.size * 0.6;
        g.beginPath();
        g.moveTo(b.x + c, b.y + s); g.lineTo(b.x - s * 0.7 - c * 0.6, b.y + c * 0.7 - s * 0.6); g.lineTo(b.x + s * 0.7 - c * 0.3, b.y - c * 0.7 - s * 0.3);
        g.fill();
      }
    }

    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    for (const b of this.bits) {
      if (b.kind !== 'streak') continue;
      g.globalAlpha = b.life / b.max;
      g.strokeStyle = b.color;
      g.lineWidth = b.size;
      g.beginPath();
      g.moveTo(b.x, b.y);
      g.lineTo(b.x - b.vx * 0.045, b.y - b.vy * 0.045);
      g.stroke();
    }

    const now = new Map<number, [number, number]>();
    for (const [id, x, y, owner, kind] of world.bullets) {
      const weapon = WEAPON_TYPES[kind], color = colorOf(owner), was = this.before.get(id);
      now.set(id, [x, y]);
      if (weapon === 'sniper' && was) this.tracers.push({ ax: was[0], ay: was[1], bx: x, by: y, life: TRACER, color });
      if (weapon === 'bow') this.glow(x, y, 30, color, 0.4);
      else if (weapon === 'flame') this.glow(x, y, 48, '#ff7a2a', 0.2);
      else if (weapon === 'rocket') this.glow(x, y, 75, '#ff9a3f', 0.6);
      else this.glow(x, y, weapon === 'mp' ? 25 : 37, color, 0.6);
    }
    this.before = now;

    this.tracers = this.tracers.filter((t) => (t.life -= dt) > 0);
    g.lineCap = 'butt';
    for (const t of this.tracers) {
      const left = t.life / TRACER;
      for (const [width, alpha, color] of [[10, 0.25, t.color], [2.5, 0.7, '#ffffff']] as const) {
        g.globalAlpha = left * alpha;
        g.strokeStyle = color;
        g.lineWidth = width * left;
        g.beginPath(); g.moveTo(t.ax, t.ay); g.lineTo(t.bx, t.by); g.stroke();
      }
    }

    // A fully drawn bow glints at the tip: time to let go.
    for (const p of world.players) {
      if (p.alive && p.draw === 1) this.glow(p.x + Math.cos(p.aim) * 43, p.y + Math.sin(p.aim) * 43, 20 + 5 * Math.sin(world.time / 60), '#fff0c2', 0.9);
    }

    this.muzzles = this.muzzles.filter((m) => (m.life -= dt) > 0);
    for (const m of this.muzzles) {
      const s = m.size * (0.5 + 0.5 * m.life / MUZZLE), c = Math.cos(m.aim), n = Math.sin(m.aim);
      this.glow(m.x, m.y, s * 2.6, '#ffc15a', 0.7);
      g.globalAlpha = 1;
      g.fillStyle = '#fff0c2';
      g.beginPath();
      for (const [f, side] of [[1.5, 0], [0.3, 0.25], [0.2, 0.8], [-0.1, 0.2], [-0.1, -0.2], [0.2, -0.8], [0.3, -0.25]]) {
        g.lineTo(m.x + (c * f - n * side) * s, m.y + (n * f + c * side) * s);
      }
      g.fill();
    }

    this.flashes = this.flashes.filter((f) => (f.life -= dt) > 0);
    for (const f of this.flashes) this.glow(f.x, f.y, f.r * (1.15 - 0.3 * f.life / f.max), f.color, f.life / f.max);
    this.waves = this.waves.filter((w) => (w.life -= dt) > 0);
    for (const w of this.waves) {
      const left = w.life / w.max;
      g.globalAlpha = left * 0.8;
      g.strokeStyle = w.color;
      g.lineWidth = Math.max(0.5, w.width * left);
      disc(g, w.x, w.y, w.r * (1 - left * left));
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }
}
