import { ARENA_H, ARENA_W, BRICK_HP, CELL, CRATE_HP, MAPS, crateRect, type ArenaMap, type Laser, type Rect } from '../shared/arena.ts';
import { LASER_R, beam, laserAt } from '../shared/laser.ts';
import { BULLET_R, DASH_COOLDOWN, PLAYER_R, stepBullet } from '../shared/physics.ts';
import { ROBOT, hostile, type EnemyType, type EnemySnap, type GameEvent, type PlayerInfo, type PickupType, type PlayerSnap, type WorldSnap } from '../shared/protocol.ts';
import { BLAST_RADIUS, FLAME_R, KATANA_ARC, KATANA_REACH, WEAPONS, WEAPON_SECONDS, WEAPON_TYPES } from '../shared/weapons.ts';
import { Effects } from './effects.ts';
import { PICKUP_LABEL, POWER_COLOR, WEAPON_COLOR, blinkedOut, disc, drawArrow, drawPickup, drawWeapon, pickupColor } from './icons.ts';

export const COLORS = ['#ffd23f', '#3fc6ff', '#ff7ac8', '#7dff8a', '#ff9a3f', '#b68cff', '#f4eefb', '#2fe0c0'];
const ROBOT_COLOR = '#ff4d4d';
const CRATE_COLOR = '#c98a4b';
const ENEMY_R: Record<EnemyType, number> = { grunt: 16, gunner: 17, splitter: 19, boss: 48 };

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string }

interface Swing { by: number; aim: number; life: number }
interface Blast { x: number; y: number; life: number }
interface Zap { path: [number, number][]; life: number }
const ZAP_SECONDS = 0.2;
const SWING_SECONDS = 0.16;
const BLAST_SECONDS = 0.35;
const SHAKE = 1.5;

export class Renderer {
  map: ArenaMap = MAPS.classic;
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private swings: Swing[] = [];
  private blasts: Blast[] = [];
  private zaps: Zap[] = [];
  private trails = new Map<number, { x: number; y: number }[]>();
  private shake = 0;
  private readonly fx: Effects;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private scale = 1;
  private ox = 0;
  private oy = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
    this.fx = new Effects(this.g);
  }

  reset(): void { this.particles = []; this.swings = []; this.blasts = []; this.zaps = []; this.trails.clear(); this.shake = 0; this.fx.reset(); }

  toArena(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: (clientX - r.left - this.ox) / this.scale, y: (clientY - r.top - this.oy) / this.scale };
  }

  effect(e: GameEvent, colorOf: (id: number) => string, me: number): void {
    this.fx.event(e, colorOf);
    switch (e.k) {
      case 'bounce': this.burst(e.x, e.y, 5, 130, '#f4eefb', 2); break;
      case 'hit': this.burst(e.x, e.y, 9, 190, e.v === ROBOT ? ROBOT_COLOR : colorOf(e.v), 3); if (e.v === me) this.shake = Math.max(this.shake, 3 + e.damage * 6); break;
      case 'fire': if (e.w === 'katana') this.swings.push({ by: e.by, aim: e.aim, life: SWING_SECONDS }); break;
      case 'zap': this.zaps.push({ path: e.path, life: ZAP_SECONDS }); break;
      case 'heal': this.burst(e.x, e.y, 16, 150, POWER_COLOR.vampire, 5); break;
      case 'blast': this.blasts.push({ x: e.x, y: e.y, life: BLAST_SECONDS }); this.burst(e.x, e.y, 50, 420, '#ff9a3f', 6); this.shake = Math.max(this.shake, 14); break;
      case 'block': this.burst(e.x, e.y, 16, 220, POWER_COLOR.shield, 3); break;
      case 'dash': this.burst(e.x, e.y, 9, 90, colorOf(e.by), 4); break;
      case 'kill': this.burst(e.x, e.y, 42, 360, colorOf(e.v), 5); this.shake = Math.max(this.shake, e.v === me ? 18 : 7); break;
      case 'boom': this.burst(e.x, e.y, e.type === 'boss' ? 110 : 22, e.type === 'boss' ? 520 : 260, colorOf(e.owner), 4); this.shake = Math.max(this.shake, e.type === 'boss' ? 22 : 4); break;
      case 'break': this.burst(e.x, e.y, 24, 230, e.crate ? CRATE_COLOR : '#a08cc4', 6); break;
      case 'power': this.burst(e.x, e.y, 18, 200, pickupColor(e.type), 3); break;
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
    const wobble = this.calm.matches ? 0 : this.shake * SHAKE;
    const s = this.scale * dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(s, 0, 0, s,
      this.ox * dpr + (Math.random() - 0.5) * wobble * s, this.oy * dpr + (Math.random() - 0.5) * wobble * s);

    this.arena(dt);
    this.map.bricks.forEach((c, i) => this.brick(c, (world ? world.bricks[i] : BRICK_HP) / BRICK_HP));
    for (const [, x, y, hp] of world?.crates ?? []) this.crate(crateRect({ x, y }), hp / CRATE_HP);
    if (world) {
      const colorOf = (id: number) => (id === ROBOT ? ROBOT_COLOR : COLORS[info.get(id)?.color ?? 6]);
      this.fx.below(world, colorOf, dt);
      if (this.map.laser) this.laser(this.map.laser, world.time / 1000);
      for (const p of world.powers) if (!blinkedOut(p[4], world.time)) this.power(p[1], p[2], p[3], world.time);
      const mine = world.players.find((p) => p.id === me && p.alive);
      if (mine) this.aimLine(mine, colorOf(me), walls);
      for (const e of world.enemies) this.enemy(e, colorOf(e[6]), world);
      for (const p of world.players) if (p.alive) this.player(p, colorOf(p.id), info.get(p.id)?.name ?? '', p.id === me, dashCd, world.time);
      this.bullets(world, colorOf);
      this.fx.above(world, colorOf, dt);
    }
    this.drawBlasts(dt);
    this.drawZaps(dt);
    this.drawParticles(dt);
    this.swings = this.swings.filter((s) => (s.life -= dt) > 0);
  }

  private arena(dt: number): void {
    const { g } = this;
    g.fillStyle = '#1b1525';
    g.fillRect(0, 0, ARENA_W, ARENA_H);
    g.fillStyle = '#2b223a';
    for (let x = 2; x < ARENA_W / CELL - 1; x++) for (let y = 2; y < ARENA_H / CELL - 1; y++) g.fillRect(x * CELL - 1, y * CELL - 1, 2, 2);
    this.fx.ground(dt);
    // Outline first, fill second: the outline then only shows on a wall's outer edge.
    g.strokeStyle = '#a08cc4';
    g.lineWidth = 6;
    g.lineJoin = 'round';
    for (const w of this.map.walls) g.strokeRect(w.x, w.y, w.w, w.h);
    g.fillStyle = '#4a3d63';
    for (const w of this.map.walls) g.fillRect(w.x, w.y, w.w, w.h);
  }

  /** Its two emitters show where it is even when it's off; the one it comes from lights up. */
  private laser(laser: Laser, time: number): void {
    const { g } = this;
    const { x, state, end } = laserAt(laser, time);
    const top = CELL / 2, bottom = ARENA_H - CELL / 2;
    const line = (from: number, y1: number, to: number, y2: number) => { g.beginPath(); g.moveTo(from, y1); g.lineTo(to, y2); g.stroke(); };
    const reach = beam(this.map.walls, x, end);
    const [start, stop] = end === 'top' ? [top, reach[1]] : [bottom, reach[0]];
    const ray = () => line(x, start, x, stop);
    g.lineCap = 'round';
    g.lineWidth = 6;
    g.strokeStyle = '#2b223a';
    for (const y of [top, bottom]) line(laser.from, y, laser.to, y);
    g.lineCap = 'butt';
    if (state === 'on') {
      g.globalCompositeOperation = 'lighter';
      const flicker = 1 + 0.12 * Math.sin(time * 70);
      for (const [width, color] of [[70, '#ff2a4a14'], [40, '#ff2a4a28'], [LASER_R * 2 + 6, '#ff3355aa']] as const) {
        g.lineWidth = width * flicker;
        g.strokeStyle = color;
        ray();
      }
      g.globalCompositeOperation = 'source-over';
      g.lineWidth = LASER_R;
      g.strokeStyle = '#ffe9ee';
      ray();
      // It burns where a wall stops it.
      this.burst(x, stop, 1, 220, '#ffb0bd', 4);
      disc(g, x, stop, 9 * flicker);
      g.fillStyle = '#ffe9ee';
      g.fill();
    } else if (state === 'warning') {
      g.globalAlpha = 0.45 + 0.35 * Math.sin(time * 30);
      g.lineWidth = 3;
      g.strokeStyle = '#ff5570';
      g.setLineDash([4, 14]);
      g.lineDashOffset = -time * 90; // runs the way the beam will go
      ray();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    for (const y of [top, bottom]) {
      disc(g, x, y, 13);
      g.fillStyle = '#100c16';
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = state !== 'off' && y === start ? '#ff5570' : '#8a4a5a';
      g.stroke();
    }
  }

  /** A breakable wall. */
  private brick(c: Rect, health: number): void {
    if (health <= 0) return;
    const { g } = this;
    const { x, y, w, h } = c;
    g.lineWidth = 3;
    g.fillStyle = '#6a5a8c';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#3a2f4f';
    g.beginPath();
    for (const row of [0, 1, 2, 3]) {
      const top = y + row * 10;
      g.moveTo(x, top + 10); g.lineTo(x + w, top + 10);
      for (const seam of row % 2 ? [10, 30] : [20]) { g.moveTo(x + seam, top); g.lineTo(x + seam, top + 10); }
    }
    g.stroke();
    g.strokeStyle = '#a08cc4';
    g.strokeRect(x + 1, y + 1, w - 2, h - 2);
    this.cracks(c, health);
  }

  /** A crate with an unknown pickup inside. */
  private crate(c: Rect, health: number): void {
    const { g } = this;
    const { x, y, w, h } = c;
    g.fillStyle = '#6b4526';
    g.fillRect(x + 1, y + 1, w - 2, h - 2);
    g.lineWidth = 4;
    g.strokeStyle = CRATE_COLOR;
    g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    g.font = '700 25px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.fillStyle = WEAPON_COLOR;
    g.fillText('?', x + w / 2, y + h / 2 + 9);
    this.cracks(c, health);
  }

  private cracks({ x, y, w, h }: Rect, health: number): void {
    const { g } = this;
    g.beginPath();
    g.strokeStyle = '#1b1525';
    g.lineWidth = 4;
    if (health <= 0.8) { g.moveTo(x + 8, y); g.lineTo(x + 17, y + 14); g.lineTo(x + 11, y + 24); g.lineTo(x + 20, y + h); }
    if (health <= 0.4) { g.moveTo(x + w, y + 9); g.lineTo(x + 26, y + 16); g.lineTo(x + 31, y + 26); g.lineTo(x + 11, y + 24); }
    g.stroke();
  }

  /** Dotted preview of the shot: up to the wall that stops it, or just past its first bounce. */
  private aimLine(p: PlayerSnap, color: string, walls: Rect[]): void {
    if (p.weapon === 'katana' || p.weapon === 'flame') return;
    const { g } = this;
    const { pierce, bounces } = WEAPONS[p.weapon];
    const speed = 560;
    const b = { x: p.x, y: p.y, vx: Math.cos(p.aim) * speed, vy: Math.sin(p.aim) * speed, pierce, inside: false, struck: [] };
    g.strokeStyle = color;
    g.globalAlpha = 0.32;
    g.lineWidth = 2;
    g.setLineDash([3, 11]);
    g.beginPath();
    g.moveTo(b.x, b.y);
    let after = -1;
    for (let i = 0; i < 240 && after !== 0; i++) {
      const wall = stepBullet(b, walls);
      if (after > 0) after--;
      else if (wall && !b.inside) { g.lineTo(b.x, b.y); after = bounces && p.bounce > 0 ? 16 : 0; }
    }
    g.lineTo(b.x, b.y);
    g.stroke();
    if (p.weapon === 'rocket') { disc(g, b.x, b.y, BLAST_RADIUS); g.stroke(); }
    g.setLineDash([]);
    g.globalAlpha = 1;
  }

  private player(p: PlayerSnap, color: string, name: string, mine: boolean, dashCd: number, time: number): void {
    const { g } = this;
    this.auras(p, time);
    if (p.speed > 0) this.burst(p.x, p.y, 1, 40, POWER_COLOR.speed, 6); // leaves a trail
    g.globalAlpha = p.safe && Math.floor(time / 90) % 2 ? 0.45 : 1;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.aim);
    drawWeapon(g, p.weapon, p.draw);
    g.restore();
    this.swing(p, color);
    disc(g, p.x, p.y, PLAYER_R);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = mine ? '#fff' : '#100c16';
    g.stroke();
    if (p.shield) {
      disc(g, p.x, p.y, PLAYER_R + 11);
      g.strokeStyle = POWER_COLOR.shield;
      g.stroke();
    }
    g.fillStyle = '#100c16';
    for (const side of [-0.45, 0.45]) {
      disc(g, p.x + Math.cos(p.aim + side) * 10, p.y + Math.sin(p.aim + side) * 10, 3);
      g.fill();
    }
    g.globalAlpha = 1;
    if (p.weapon !== 'pistol' && p.alive) this.weaponTimer(p, time);
    if (mine && dashCd > 0) {
      g.lineWidth = 3;
      g.beginPath();
      g.arc(p.x, p.y, PLAYER_R + 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - dashCd / DASH_COOLDOWN));
      g.strokeStyle = 'rgba(255,255,255,.4)';
      g.stroke();
    }
    g.font = '700 15px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.lineWidth = 4;
    g.strokeStyle = '#100c16';
    g.fillStyle = '#f4eefb';
    g.strokeText(name, p.x, p.y - 46);
    g.fillText(name, p.x, p.y - 46);
    const pip = 11;
    for (let i = 0; i < p.maxHp; i++) {
      const x = p.x - (p.maxHp * pip) / 2 + i * pip + 1;
      g.fillStyle = '#4a3d63';
      g.fillRect(x, p.y - 39, pip - 2, 5);
      g.fillStyle = color;
      g.fillRect(x, p.y - 39, (pip - 2) * Math.max(0, Math.min(1, p.hp - i)), 5);
    }
  }

  private enemy([id, type, x, y, hp, spawning, owner, left]: EnemySnap, color: string, world: WorldSnap): void {
    const { g } = this;
    const ally = owner !== ROBOT;
    if (ally && !spawning && left < 3 && world.time % 400 < 130) return; // blinks before it leaves
    const r = ENEMY_R[type];
    let near = { x: ARENA_W / 2, y: ARENA_H / 2 }, best = Infinity;
    const look = (at: { x: number; y: number }, side: number) => {
      const d = Math.hypot(at.x - x, at.y - y);
      if (hostile(world.wave > 0, owner, side) && d < best) { best = d; near = at; }
    };
    for (const p of world.players) if (p.alive) look(p, p.id);
    for (const e of world.enemies) if (e[0] !== id && !e[5]) look({ x: e[2], y: e[3] }, e[6]);
    const spin = type === 'splitter' ? world.time / 700 : Math.atan2(near.y - y, near.x - x);
    const sides = { grunt: 3, gunner: 4, splitter: 6, boss: 8 }[type];
    g.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = spin + (i / sides) * Math.PI * 2;
      g.lineTo(x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 1.2);
    }
    g.closePath();
    g.lineWidth = 3;
    g.strokeStyle = color;
    if (spawning) {
      g.setLineDash([5, 5]);
      g.stroke();
      g.setLineDash([]);
      return;
    }
    g.fillStyle = ally ? '#2b223a' : '#7c1f30';
    g.fill();
    g.stroke();
    disc(g, x + Math.cos(spin) * r * 0.3, y + Math.sin(spin) * r * 0.3, r * 0.3);
    g.fillStyle = ally ? color : '#ffd9d2';
    g.fill();
    if (hp < 1) {
      g.fillStyle = '#4a3d63';
      g.fillRect(x - r, y - r * 1.2 - 12, r * 2, 5);
      g.fillStyle = color;
      g.fillRect(x - r, y - r * 1.2 - 12, r * 2 * hp, 5);
    }
  }

  private bullets(world: WorldSnap, colorOf: (id: number) => string): void {
    const { g } = this;
    const live = new Map<number, { x: number; y: number }[]>();
    g.lineCap = 'butt';
    for (const [id, x, y, owner, kind] of world.bullets) {
      const trail = this.trails.get(id) ?? [];
      trail.push({ x, y });
      if (trail.length > 9) trail.shift();
      live.set(id, trail);
      const color = colorOf(owner);
      const weapon = WEAPON_TYPES[kind];
      if (weapon === 'flame') { this.flame(x, y, trail, id); continue; }
      const size = owner !== ROBOT && weapon === 'mp' ? BULLET_R * 0.7 : BULLET_R;
      g.strokeStyle = color;
      for (let i = 1; i < trail.length; i++) {
        g.globalAlpha = (i / trail.length) * 0.5;
        g.lineWidth = (i / trail.length) * size * 2;
        g.beginPath();
        g.moveTo(trail[i - 1].x, trail[i - 1].y);
        g.lineTo(trail[i].x, trail[i].y);
        g.stroke();
      }
      g.globalAlpha = 1;
      if (weapon === 'bow') {
        const from = trail.at(-2);
        if (!from) continue;
        g.save();
        g.translate(x, y);
        g.rotate(Math.atan2(y - from.y, x - from.x));
        g.scale(1.25, 1.25);
        drawArrow(g, color);
        g.restore();
        continue;
      }
      if (weapon === 'rocket') {
        const from = trail[0];
        g.save();
        g.translate(x, y);
        g.rotate(Math.atan2(y - from.y, x - from.x));
        g.fillStyle = '#f4eefb';
        g.fillRect(-11, -5, 20, 10);
        g.fillStyle = color;
        g.fillRect(4, -5, 8, 10);
        g.restore();
        this.burst(x, y, 1, 30, '#ff9a3f', 5);
        continue;
      }
      disc(g, x, y, size + 1);
      g.fillStyle = color;
      g.fill();
      g.lineWidth = 2.5;
      g.stroke();
    }
    this.trails = live;
  }

  /** Flames swell and redden over their short life; the trail tells how old one is. */
  private flame(x: number, y: number, trail: { x: number; y: number }[], id: number): void {
    const { g } = this;
    const age = Math.min(1, Math.hypot(x - trail[0].x, y - trail[0].y) / 55);
    const r = 8 + age * FLAME_R;
    g.globalAlpha = 0.8 - age * 0.2;
    g.fillStyle = id % 2 ? '#ff8a2f' : '#f2542d';
    disc(g, x, y, r);
    g.fill();
    g.fillStyle = '#ffe07a';
    disc(g, x, y, r * (0.75 - age * 0.35));
    g.fill();
    g.globalAlpha = 1;
  }

  /** Ring that empties as the weapon runs out; red and blinking for the last three seconds. */
  private weaponTimer(p: PlayerSnap, time: number): void {
    const { g } = this;
    const r = PLAYER_R + 6;
    const low = p.weaponLeft < 3;
    g.lineWidth = 5;
    g.strokeStyle = '#4a3d63';
    disc(g, p.x, p.y, r);
    g.stroke();
    if (low && Math.floor(time / 150) % 2) return;
    g.beginPath();
    g.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p.weaponLeft / WEAPON_SECONDS));
    g.strokeStyle = low ? ROBOT_COLOR : WEAPON_COLOR;
    g.stroke();
  }

  private swing(p: PlayerSnap, color: string): void {
    const s = this.swings.find((q) => q.by === p.id);
    if (!s) return;
    const { g } = this;
    const done = 1 - s.life / SWING_SECONDS;
    g.beginPath();
    g.arc(p.x, p.y, KATANA_REACH - 8, s.aim - KATANA_ARC, s.aim - KATANA_ARC + KATANA_ARC * 2 * Math.min(1, done + 0.3));
    g.globalAlpha = 1 - done * 0.6;
    g.lineWidth = 15;
    g.strokeStyle = color;
    g.stroke();
    g.lineWidth = 5;
    g.strokeStyle = '#fff';
    g.stroke();
    g.globalAlpha = 1;
  }

  private drawBlasts(dt: number): void {
    const { g } = this;
    this.blasts = this.blasts.filter((b) => (b.life -= dt) > 0);
    for (const b of this.blasts) {
      const left = b.life / BLAST_SECONDS;
      disc(g, b.x, b.y, BLAST_RADIUS * (1 - left * left * 0.6));
      g.globalAlpha = left * 0.45;
      g.fillStyle = '#ff9a3f';
      g.fill();
      g.globalAlpha = left;
      g.lineWidth = 5;
      g.strokeStyle = '#ffe07a';
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  private drawZaps(dt: number): void {
    const { g } = this;
    this.zaps = this.zaps.filter((z) => (z.life -= dt) > 0);
    for (const z of this.zaps) {
      g.beginPath();
      g.moveTo(...z.path[0]);
      for (let i = 1; i < z.path.length; i++) {
        const [ax, ay] = z.path[i - 1], [bx, by] = z.path[i];
        const steps = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 22));
        for (let s = 1; s < steps; s++) {
          g.lineTo(ax + ((bx - ax) * s) / steps + (Math.random() - 0.5) * 20, ay + ((by - ay) * s) / steps + (Math.random() - 0.5) * 20);
        }
        g.lineTo(bx, by);
      }
      g.globalAlpha = z.life / ZAP_SECONDS;
      g.lineWidth = 8;
      g.strokeStyle = '#6f8cff';
      g.stroke();
      g.lineWidth = 3;
      g.strokeStyle = '#fff';
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  /** What opponents should know about: a pulsing glow for berserk, circling dots for the others. */
  private auras(p: PlayerSnap, time: number): void {
    const { g } = this;
    if (p.berserk > 0) {
      disc(g, p.x, p.y, PLAYER_R + 16 + Math.sin(time / 90) * 4);
      g.fillStyle = 'rgba(255, 70, 40, .4)';
      g.fill();
    }
    const circling = (['shock', 'vampire'] as const).filter((b) => p[b] > 0);
    circling.forEach((b, i) => {
      for (const half of [0, Math.PI]) {
        const a = time / 220 + half + (i * Math.PI) / 2;
        disc(g, p.x + Math.cos(a) * (PLAYER_R + 14), p.y + Math.sin(a) * (PLAYER_R + 14), 4);
        g.fillStyle = POWER_COLOR[b];
        g.fill();
      }
    });
  }

  private label(type: PickupType, x: number, y: number): void {
    const { g } = this;
    g.font = '700 14px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.lineWidth = 4;
    g.strokeStyle = '#100c16';
    g.strokeText(PICKUP_LABEL[type], x, y);
    g.fillStyle = pickupColor(type);
    g.fillText(PICKUP_LABEL[type], x, y);
  }

  private power(type: PickupType, x: number, y: number, time: number): void {
    const { g } = this;
    const bob = Math.sin(time / 300) * 3;
    drawPickup(g, type, x, y + bob);
    if (type !== 'health') this.label(type, x, y + (type in WEAPONS ? 33 : 38));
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
