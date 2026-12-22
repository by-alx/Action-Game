import { ARENA_H, ARENA_W, CELL, CRATES, CRATE_HP, WALLS, type Rect } from '../shared/arena.ts';
import { BULLET_R, BULLET_SPEED, DASH_COOLDOWN, PLAYER_R, stepBullet } from '../shared/physics.ts';
import { ROBOT, type EnemyType, type GameEvent, type PlayerInfo, type PlayerSnap, type PowerType, type WorldSnap } from '../shared/protocol.ts';

export const COLORS = ['#ffd23f', '#3fc6ff', '#ff7ac8', '#7dff8a', '#ff9a3f', '#b68cff', '#f4eefb', '#2fe0c0'];
const ROBOT_COLOR = '#ff4d4d';
export const POWER_LABEL: Record<PowerType, string> = { triple: 'Triple shot', shield: 'Shield', bounce: 'Extra bounces', health: 'Health' };
const POWER_COLOR: Record<PowerType, string> = { triple: '#ff9a3f', shield: '#3fc6ff', bounce: '#b68cff', health: '#7dff8a' };
const CRATE_COLOR = '#c98a4b';
const ENEMY_R: Record<EnemyType, number> = { grunt: 16, gunner: 17, splitter: 19, boss: 48 };

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string }

export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private trails = new Map<number, { x: number; y: number }[]>();
  private shake = 0;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private scale = 1;
  private ox = 0;
  private oy = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
  }

  reset(): void { this.particles = []; this.trails.clear(); this.shake = 0; }

  toArena(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: (clientX - r.left - this.ox) / this.scale, y: (clientY - r.top - this.oy) / this.scale };
  }

  effect(e: GameEvent, colorOf: (id: number) => string, me: number): void {
    switch (e.k) {
      case 'bounce': this.burst(e.x, e.y, 5, 130, '#f4eefb', 2); break;
      case 'hit': this.burst(e.x, e.y, 9, 190, e.v === ROBOT ? ROBOT_COLOR : colorOf(e.v), 3); if (e.v === me) this.shake = 9; break;
      case 'block': this.burst(e.x, e.y, 16, 220, POWER_COLOR.shield, 3); break;
      case 'dash': this.burst(e.x, e.y, 9, 90, colorOf(e.by), 4); break;
      case 'kill': this.burst(e.x, e.y, 42, 360, colorOf(e.v), 5); this.shake = Math.max(this.shake, e.v === me ? 18 : 7); break;
      case 'boom': this.burst(e.x, e.y, e.type === 'boss' ? 110 : 22, e.type === 'boss' ? 520 : 260, ROBOT_COLOR, 4); this.shake = Math.max(this.shake, e.type === 'boss' ? 22 : 4); break;
      case 'break': this.burst(e.x, e.y, 24, 230, CRATE_COLOR, 6); break;
      case 'power': this.burst(e.x, e.y, 18, 200, POWER_COLOR[e.type], 3); break;
    }
  }

  private burst(x: number, y: number, n: number, speed: number, color: string, size: number): void {
    for (let i = 0; i < n && this.particles.length < 600; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7), max = 0.25 + Math.random() * 0.4;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: max, max, size, color });
    }
  }

  draw(world: WorldSnap | null, info: Map<number, PlayerInfo>, me: number, dashCd: number, walls: Rect[], dt: number): void {
    const { g, canvas } = this;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    this.scale = Math.min(w / ARENA_W, h / ARENA_H);
    this.ox = (w - ARENA_W * this.scale) / 2;
    this.oy = (h - ARENA_H * this.scale) / 2;
    this.shake *= Math.exp(-dt * 9);
    const wobble = this.calm.matches ? 0 : this.shake;
    const s = this.scale * dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(s, 0, 0, s,
      this.ox * dpr + (Math.random() - 0.5) * wobble * s, this.oy * dpr + (Math.random() - 0.5) * wobble * s);

    this.arena();
    CRATES.forEach((c, i) => this.crate(c, world ? world.crates[i] : CRATE_HP));
    if (world) {
      const colorOf = (id: number) => (id === ROBOT ? ROBOT_COLOR : COLORS[info.get(id)?.color ?? 6]);
      for (const p of world.powers) this.power(p[1], p[2], p[3], world.time);
      const mine = world.players.find((p) => p.id === me && p.alive);
      if (mine) this.aimLine(mine, colorOf(me), walls);
      for (const e of world.enemies) this.enemy(e[1], e[2], e[3], e[4], e[5] === 1, world);
      for (const p of world.players) if (p.alive) this.player(p, colorOf(p.id), info.get(p.id)?.name ?? '', p.id === me, dashCd, world.time);
      this.bullets(world, colorOf);
    }
    this.drawParticles(dt);
  }

  private arena(): void {
    const { g } = this;
    g.fillStyle = '#1b1525';
    g.fillRect(0, 0, ARENA_W, ARENA_H);
    g.fillStyle = '#2b223a';
    for (let x = 2; x < ARENA_W / CELL - 1; x++) for (let y = 2; y < ARENA_H / CELL - 1; y++) g.fillRect(x * CELL - 1, y * CELL - 1, 2, 2);
    // Outline first, fill second: the outline then only shows on a wall's outer edge.
    g.strokeStyle = '#a08cc4';
    g.lineWidth = 6;
    g.lineJoin = 'round';
    for (const w of WALLS) g.strokeRect(w.x, w.y, w.w, w.h);
    g.fillStyle = '#4a3d63';
    for (const w of WALLS) g.fillRect(w.x, w.y, w.w, w.h);
  }

  /** A breakable wall; cracks show how much it has taken. */
  private crate(c: Rect, hp: number): void {
    if (hp <= 0) return;
    const { g } = this;
    const { x, y, w, h } = c;
    g.fillStyle = '#6b4526';
    g.fillRect(x + 2, y + 2, w - 4, h - 4);
    g.strokeStyle = CRATE_COLOR;
    g.lineWidth = 3;
    g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    g.beginPath();
    if (hp === CRATE_HP) { g.moveTo(x + 4, y + 4); g.lineTo(x + w - 4, y + h - 4); }
    g.stroke();
    g.beginPath();
    g.strokeStyle = '#1b1525';
    if (hp < CRATE_HP) { g.moveTo(x + 8, y); g.lineTo(x + 17, y + 14); g.lineTo(x + 11, y + 24); g.lineTo(x + 20, y + h); }
    if (hp === 1) { g.moveTo(x + w, y + 9); g.lineTo(x + 26, y + 16); g.lineTo(x + 31, y + 26); g.lineTo(x + 11, y + 24); }
    g.stroke();
  }

  /** Dotted preview of the shot up to and just past its first bounce. */
  private aimLine(p: PlayerSnap, color: string, walls: Rect[]): void {
    const { g } = this;
    const b = { x: p.x, y: p.y, vx: Math.cos(p.aim) * BULLET_SPEED, vy: Math.sin(p.aim) * BULLET_SPEED };
    g.beginPath();
    g.moveTo(b.x, b.y);
    let after = -1;
    for (let i = 0; i < 240 && after !== 0; i++) {
      if (stepBullet(b, walls) && after < 0) { g.lineTo(b.x, b.y); after = 16; }
      else if (after > 0) after--;
    }
    g.lineTo(b.x, b.y);
    g.strokeStyle = color;
    g.globalAlpha = 0.32;
    g.lineWidth = 2;
    g.setLineDash([3, 11]);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }

  private player(p: PlayerSnap, color: string, name: string, mine: boolean, dashCd: number, time: number): void {
    const { g } = this;
    g.globalAlpha = p.safe && Math.floor(time / 90) % 2 ? 0.45 : 1;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.aim);
    g.fillStyle = '#f4eefb';
    g.fillRect(6, -5, 21, 10);
    g.restore();
    disc(g, p.x, p.y, PLAYER_R);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = mine ? '#fff' : '#100c16';
    g.stroke();
    if (p.shield) {
      disc(g, p.x, p.y, PLAYER_R + 8);
      g.strokeStyle = POWER_COLOR.shield;
      g.stroke();
    }
    g.fillStyle = '#100c16';
    for (const side of [-0.45, 0.45]) {
      disc(g, p.x + Math.cos(p.aim + side) * 10, p.y + Math.sin(p.aim + side) * 10, 3);
      g.fill();
    }
    g.globalAlpha = 1;
    if (mine && dashCd > 0) {
      g.beginPath();
      g.arc(p.x, p.y, PLAYER_R + 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - dashCd / DASH_COOLDOWN));
      g.strokeStyle = 'rgba(255,255,255,.4)';
      g.stroke();
    }
    g.font = '700 15px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.lineWidth = 4;
    g.strokeStyle = '#100c16';
    g.fillStyle = '#f4eefb';
    g.strokeText(name, p.x, p.y - 40);
    g.fillText(name, p.x, p.y - 40);
    const pip = 11;
    for (let i = 0; i < p.maxHp; i++) {
      g.fillStyle = i < p.hp ? color : '#4a3d63';
      g.fillRect(p.x - (p.maxHp * pip) / 2 + i * pip + 1, p.y - 33, pip - 2, 5);
    }
  }

  private enemy(type: EnemyType, x: number, y: number, hp: number, spawning: boolean, world: WorldSnap): void {
    const { g } = this;
    const r = ENEMY_R[type];
    let near = { x: ARENA_W / 2, y: ARENA_H / 2 }, best = Infinity;
    for (const p of world.players) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (p.alive && d < best) { best = d; near = p; }
    }
    const spin = type === 'splitter' ? world.time / 700 : Math.atan2(near.y - y, near.x - x);
    const sides = { grunt: 3, gunner: 4, splitter: 6, boss: 8 }[type];
    g.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = spin + (i / sides) * Math.PI * 2;
      g.lineTo(x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 1.2);
    }
    g.closePath();
    g.lineWidth = 3;
    g.strokeStyle = ROBOT_COLOR;
    if (spawning) {
      g.setLineDash([5, 5]);
      g.stroke();
      g.setLineDash([]);
      return;
    }
    g.fillStyle = '#7c1f30';
    g.fill();
    g.stroke();
    disc(g, x + Math.cos(spin) * r * 0.3, y + Math.sin(spin) * r * 0.3, r * 0.3);
    g.fillStyle = '#ffd9d2';
    g.fill();
    if (hp < 1) {
      g.fillStyle = '#4a3d63';
      g.fillRect(x - r, y - r * 1.2 - 12, r * 2, 5);
      g.fillStyle = ROBOT_COLOR;
      g.fillRect(x - r, y - r * 1.2 - 12, r * 2 * hp, 5);
    }
  }

  private bullets(world: WorldSnap, colorOf: (id: number) => string): void {
    const { g } = this;
    const live = new Map<number, { x: number; y: number }[]>();
    g.lineCap = 'butt';
    for (const [id, x, y, owner, bounced] of world.bullets) {
      const trail = this.trails.get(id) ?? [];
      trail.push({ x, y });
      if (trail.length > 9) trail.shift();
      live.set(id, trail);
      const color = colorOf(owner);
      g.strokeStyle = color;
      for (let i = 1; i < trail.length; i++) {
        g.globalAlpha = (i / trail.length) * 0.5;
        g.lineWidth = (i / trail.length) * BULLET_R * 2;
        g.beginPath();
        g.moveTo(trail[i - 1].x, trail[i - 1].y);
        g.lineTo(trail[i].x, trail[i].y);
        g.stroke();
      }
      g.globalAlpha = 1;
      disc(g, x, y, BULLET_R + 1);
      g.fillStyle = bounced ? '#fff' : color; // white core: this one can hit anybody
      g.fill();
      g.lineWidth = 2.5;
      g.stroke();
    }
    this.trails = live;
  }

  private power(type: PowerType, x: number, y: number, time: number): void {
    const { g } = this;
    const bob = Math.sin(time / 300) * 3;
    disc(g, x, y + bob, 18);
    g.fillStyle = '#100c16';
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = POWER_COLOR[type];
    g.stroke();
    g.beginPath();
    if (type === 'triple') for (const a of [-0.6, 0, 0.6]) { g.moveTo(x - 8, y + bob); g.lineTo(x - 8 + Math.cos(a) * 17, y + bob + Math.sin(a) * 17); }
    else if (type === 'bounce') { g.moveTo(x - 10, y + bob - 5); g.lineTo(x - 3, y + bob + 6); g.lineTo(x + 4, y + bob - 6); g.lineTo(x + 10, y + bob + 5); }
    else if (type === 'health') { g.moveTo(x - 9, y + bob); g.lineTo(x + 9, y + bob); g.moveTo(x, y + bob - 9); g.lineTo(x, y + bob + 9); }
    else { g.moveTo(x - 7, y + bob - 7); g.lineTo(x + 7, y + bob - 7); g.lineTo(x + 6, y + bob + 3); g.lineTo(x, y + bob + 9); g.lineTo(x - 6, y + bob + 3); g.closePath(); }
    g.stroke();
  }

  private drawParticles(dt: number): void {
    const { g } = this;
    this.particles = this.particles.filter((p) => (p.life -= dt) > 0);
    for (const p of this.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 1 - 3 * dt; p.vy *= 1 - 3 * dt;
      g.globalAlpha = p.life / p.max;
      g.fillStyle = p.color;
      g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    g.globalAlpha = 1;
  }
}

function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
}
