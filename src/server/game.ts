import {
  ARENA_H, ARENA_W, BRICK_HP, CELL, CRATE_HP, MAPS, crateRect, solidWalls, type ArenaMap, type Rect, type Vec,
} from '../shared/arena.ts';
import {
  ALLIES, ALLY_HP, ALLY_SECONDS, BERSERK_FACTOR, BONUSES, BONUS_SECONDS, BOUNCES_BOOSTED, HEAL, MAX_HP, PICKUP_SECONDS, SHOCK_JUMPS, SHOCK_REACH, SHOCK_SHARE, TIMED,
  VAMPIRE_HEAL, WAVE_HEAL, type TimedBonus,
} from '../shared/bonuses.ts';
import { COUNTDOWN, LASER_DAMAGE, LASER_PAUSE, LASER_R, beam, laserAt } from '../shared/laser.ts';
import {
  BULLET_R, DT, PLAYER_R, clearPath, newMover, resolveWalls, stepBullet, stepMover, wallAt,
  type Flight, type Input, type Mover,
} from '../shared/physics.ts';
import {
  LASER, ROBOT, hostile, type EnemyType, type GameEvent, type Mode, type PickupType, type PowerType, type Result, type WorldSnap,
} from '../shared/protocol.ts';
import {
  BLAST_RADIUS, BOW_DRAW_SECONDS, FLAME_R, KATANA_ARC, KATANA_REACH, PLAYER_KILL_SECONDS, REFLECT_SECONDS,
  ROBOT_KILL_SECONDS, WEAPONS, WEAPON_PICKUPS, WEAPON_SECONDS, WEAPON_TYPES, arrow, type WeaponType,
} from '../shared/weapons.ts';
import { blockedGrid, flowField, nextStep, type Grid } from './pathing.ts';

export const ROUND_SECONDS = 120;
/** After touching a robot, and after a shield breaks. Bullets give no protection. */
const TOUCH_IMMUNITY = 0.8;
const SHIELD_IMMUNITY = 0.5;
const RESPAWN_SECONDS = 2;
const FOLLOW_DISTANCE = 90;
/** At most seven pickups are around, in crates or lying open: these, plus one health. */
const MAX_WEAPONS = 3;
const MAX_POWERS = 3;
const WEAPON_SPAWN_SECONDS = 6;
/** Wait before health appears, and again after someone takes it. */
const HEALTH_SECONDS = 10;
const BRICK_REBUILD_SECONDS = 20;
const INTERMISSION = 3;
const MAX_ACTIVE_ENEMIES = 14;
/** Inputs a player may bank during a network hiccup, so a sped-up client gains nothing lasting. */
const INPUT_BANK = 12;

interface Player extends Mover {
  id: number; aim: number; hp: number; alive: boolean; respawn: number;
  safe: number; immune: number; fireCd: number;
  weapon: WeaponType; weaponLeft: number;
  /** How far the bow is drawn, 0 to 1. */
  draw: number;
  /** Seconds left in which the katana swing reflects shots. */
  reflect: number;
  shield: boolean; triple: number; bounce: number; shock: number; vampire: number; berserk: number;
  score: number; deaths: number; stats: Stats;
  queue: Input[]; budget: number; ack: number;
}

interface Stats {
  dealt: number; taken: number;
  /** Damage by weapon. Allied robots only count towards the total. */
  weaponDamage: Map<WeaponType, number>;
  bonuses: Map<PowerType, number>; weapons: number;
}

const count = <T>(map: Map<T, number>, key: T, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
/** The key with the highest value; the first one on a tie. */
const top = <T>(map: Map<T, number>): T | null =>
  [...map].reduce<[T | null, number]>((a, b) => (b[1] > a[1] ? b : a), [null, 0])[0];

interface Bullet extends Flight {
  id: number; owner: number; bouncesLeft: number; bounced: boolean; life: number; damage: number;
  /** Fired by an allied robot, for its owner. */
  ally: boolean;
  /** Sent back by a katana, which gets the credit. */
  reflected: boolean;
  /** What fired it; robots use plain bullets. */
  weapon: WeaponType;
  /** Damage this trigger pull has dealt to each player. Shared by a triple shot, which only counts its best hit. */
  dealt: Dealt;
  /** How many more enemies it can go through, and those it already has. */
  pierceEnemies: number; passed: Set<Player | Enemy>;
}

type Dealt = Map<number, number>;

/** Only a player's own weapon gets their bonuses. Lightning doesn't chain again, and allied robots just score. */
type Source = 'weapon' | 'chain' | 'ally';

interface Hit { by: number; damage: number; bounced: boolean; weapon: WeaponType | null }

interface Enemy {
  id: number; type: EnemyType; x: number; y: number; r: number; hp: number; maxHp: number;
  speed: number; spawn: number; cooldown: number; spin: number; strafe: number;
  /** ROBOT, or the player it fights for. */
  owner: number;
  /** Seconds until an ally leaves; wild robots stay. */
  left: number;
  /** Wait before it can ram another robot again. */
  ram: number;
}

/** Hides a weapon or bonus until someone destroys it. */
interface Crate { id: number; x: number; y: number; rect: Rect; hp: number; type: PickupType }

interface Power {
  id: number; type: PickupType; x: number; y: number;
  /** Seconds until it vanishes. Without it, it stays. */
  left?: number;
}

const ENEMY: Record<EnemyType, { r: number; hp: number; speed: number }> = {
  grunt: { r: 16, hp: 2, speed: 150 },
  gunner: { r: 17, hp: 2, speed: 110 },
  splitter: { r: 19, hp: 3, speed: 90 },
  boss: { r: 48, hp: 30, speed: 65 },
};

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
/** Whether something of radius r is within a katana swing. */
function inSwing(p: Player, at: Vec, r: number): boolean {
  if (dist(p, at) > KATANA_REACH + r) return false;
  const off = Math.atan2(at.y - p.y, at.x - p.x) - p.aim;
  return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < KATANA_ARC;
}
const power = (p: Player) => (p.berserk > 0 ? BERSERK_FACTOR : 1);
const round = (n: number) => Math.round(n * 100) / 100;

/** One match, with no networking. The room feeds it inputs and broadcasts its snapshots. */
export class Game {
  readonly mode: Mode;
  readonly players = new Map<number, Player>();
  bullets: Bullet[] = [];
  enemies: Enemy[] = [];
  powers: Power[] = [];
  readonly map: ArenaMap;
  readonly bricks: { hp: number; rebuild: number }[];
  crates: Crate[] = [];
  walls: Rect[] = [];
  time = 0;
  countdown = COUNTDOWN;
  left = ROUND_SECONDS;
  wave = 0;
  over = false;

  private events: GameEvent[] = [];
  private nextId = 1;
  private spawnQueue: EnemyType[] = [];
  private spawnTimer = 0;
  private intermission = 0;
  private powerTimer = 5;
  private healthTimer = HEALTH_SECONDS;
  private weaponTimer = 2;
  /** The way to the nearest target, for each side that has robots. */
  private fields = new Map<number, Int16Array>();
  private fieldTimer = 0;
  private grid: Grid = new Uint8Array();
  private laserOn = false;
  /** Seconds until the laser can hit someone again. */
  private lasered = new Map<Player | Enemy, number>();
  private readonly random: () => number;

  constructor(mode: Mode, ids: number[], random: () => number = Math.random, map: ArenaMap = MAPS.classic) {
    this.mode = mode;
    this.map = map;
    this.bricks = map.bricks.map(() => ({ hp: BRICK_HP, rebuild: 0 }));
    this.random = random;
    this.updateWalls();
    for (const id of ids) this.addPlayer(id);
  }

  /** `waiting` players come in like after a death, so switching out and back is no free revive or healing. */
  addPlayer(id: number, waiting = false): void {
    const p: Player = {
      ...newMover(this.pickSpawn()), id, aim: 0, hp: MAX_HP, alive: true, respawn: 0,
      safe: 1.5, immune: 0, fireCd: 0, weapon: 'pistol', weaponLeft: 0, draw: 0, reflect: 0, shield: false, triple: 0, bounce: 0,
      shock: 0, vampire: 0, berserk: 0,
      score: 0, deaths: 0, stats: { dealt: 0, taken: 0, weaponDamage: new Map(), bonuses: new Map(), weapons: 0 }, queue: [], budget: 0, ack: 0,
    };
    const waveRunning = this.wave > 0 && this.intermission === 0;
    if (waiting && this.countdown === 0) {
      if (this.mode === 'deathmatch' || waveRunning) Object.assign(p, { alive: false, hp: 0, respawn: RESPAWN_SECONDS });
      else p.hp = WAVE_HEAL; // between waves, like the fallen
    }
    this.players.set(id, p);
  }

  removePlayer(id: number): void {
    this.players.delete(id);
    this.enemies = this.enemies.filter((e) => e.owner !== id);
  }

  private hostile(a: number, b: number): boolean { return hostile(this.mode === 'coop', a, b); }

  input(id: number, input: Input): void {
    const p = this.players.get(id);
    if (!p || input.seq <= (p.queue.at(-1)?.seq ?? p.ack)) return;
    p.queue.push(input);
    if (p.queue.length > 60) p.queue.shift();
  }

  results(): Result[] {
    return [...this.players.values()]
      .map(({ id, score, deaths, stats }) => ({
        id, score, deaths, dealt: round(stats.dealt), taken: round(stats.taken),
        bonuses: [...stats.bonuses.values()].reduce((a, b) => a + b, 0), weapons: stats.weapons,
        favoriteBonus: top(stats.bonuses), favoriteWeapon: top(stats.weaponDamage),
      }))
      .sort((a, b) => b.score - a.score || a.deaths - b.deaths);
  }

  step(): void {
    if (this.over) return;
    this.time += DT;
    if (this.countdown > 0) this.countdown = Math.max(0, this.countdown - DT);
    for (const p of this.players.values()) this.stepPlayer(p);
    if (this.countdown > 0) return;

    this.stepBullets();
    this.stepBricks();
    this.stepPowers();
    this.stepLaser();
    this.stepEnemies();
    if (this.mode === 'coop') {
      this.stepWave(); // after the enemies, so a cleared wave counts in the same tick
      if (this.players.size > 0 && [...this.players.values()].every((p) => !p.alive)) this.over = true;
    } else {
      this.left -= DT;
      if (this.left <= 0) this.over = true;
    }
  }

  /** World state for clients. Clears the pending events, so call it once per broadcast. */
  snapshot(): WorldSnap {
    const events = this.events;
    this.events = [];
    return {
      time: round(this.time * 1000), countdown: round(this.countdown), left: Math.max(0, round(this.left)), wave: this.wave,
      players: [...this.players.values()].map((p) => ({
        id: p.id, x: round(p.x), y: round(p.y), aim: round(p.aim), hp: p.hp, maxHp: MAX_HP, alive: p.alive,
        safe: p.safe > 0, shield: p.shield, triple: round(p.triple), bounce: round(p.bounce), speed: round(p.speed), doubleDash: round(p.doubleDash),
        shock: round(p.shock), vampire: round(p.vampire), berserk: round(p.berserk),
        score: p.score, respawn: this.mode === 'coop' ? 0 : round(p.respawn),
        weapon: p.weapon, weaponLeft: round(p.weaponLeft), draw: round(p.draw),
      })),
      bullets: this.bullets.map((b) => [b.id, Math.round(b.x), Math.round(b.y), b.owner, WEAPON_TYPES.indexOf(b.weapon)]),
      enemies: this.enemies.map((e) =>
        [e.id, e.type, Math.round(e.x), Math.round(e.y), round(e.hp / e.maxHp), e.spawn > 0 ? 1 : 0, e.owner, e.owner === ROBOT ? 0 : round(e.left)]),
      powers: this.powers.map((u) => [u.id, u.type, u.x, u.y, round(u.left ?? 0)]),
      bricks: this.bricks.map((c) => round(c.hp)),
      crates: this.crates.map((c) => [c.id, c.x, c.y, round(c.hp)]),
      events,
    };
  }

  /** The exact state a client needs to replay its unacknowledged inputs. */
  moverOf(id: number): { ack: number; me: Mover | null } {
    const p = this.players.get(id);
    if (!p) return { ack: 0, me: null };
    const { x, y, vx, vy, dashT, dashCd, dashX, dashY, speed, doubleDash, dash2Cd } = p;
    return { ack: p.ack, me: p.alive ? { x, y, vx, vy, dashT, dashCd, dashX, dashY, speed, doubleDash, dash2Cd } : null };
  }

  // --- players ---

  private stepPlayer(p: Player): void {
    // These run on server time, not on inputs, so a silent client cannot freeze its own invulnerability.
    p.safe = Math.max(0, p.safe - DT);
    p.immune = Math.max(0, p.immune - DT);
    p.fireCd = Math.max(0, p.fireCd - DT);
    p.reflect = Math.max(0, p.reflect - DT);
    // Speed and double dash run on inputs instead, in stepMover, so clients can predict them.
    for (const b of ['triple', 'bounce', 'shock', 'vampire', 'berserk'] as const) p[b] = Math.max(0, p[b] - DT);
    p.weaponLeft = Math.max(0, p.weaponLeft - DT);
    if (p.weaponLeft === 0) p.weapon = 'pistol';
    if (p.weapon !== 'bow') p.draw = 0;

    if (!p.alive && this.mode === 'deathmatch') {
      p.respawn -= DT;
      if (p.respawn <= 0) this.revive(p);
    }

    p.budget = Math.min(INPUT_BANK, p.budget + 1);
    while (p.budget >= 1 && p.queue.length > 0) {
      const input = p.queue.shift()!;
      p.budget--;
      p.ack = input.seq;
      if (!p.alive) continue;
      p.aim = input.aim;
      if (stepMover(p, input, this.walls)) {
        p.safe = Math.max(p.safe, p.dashT + DT);
        this.events.push({ k: 'dash', x: round(p.x), y: round(p.y), by: p.id });
      }
      if (this.countdown > 0) continue;
      if (p.weapon === 'bow') this.drawBow(p, input.fire);
      else if (input.fire && p.fireCd === 0) this.fire(p);
    }
  }

  /** Holding fire draws the bow, letting go shoots. */
  private drawBow(p: Player, held: boolean): void {
    if (held) {
      if (p.fireCd === 0) p.draw = Math.min(1, p.draw + DT / BOW_DRAW_SECONDS);
    } else if (p.draw > 0) {
      this.fire(p);
      p.draw = 0;
    }
  }

  private fire(p: Player): void {
    const w = WEAPONS[p.weapon];
    p.fireCd = w.cooldown;
    if (p.dashT === 0) p.safe = 0; // shooting gives up spawn protection
    this.events.push({ k: 'fire', x: round(p.x), y: round(p.y), by: p.id, w: p.weapon, aim: round(p.aim) });
    if (p.weapon === 'katana') { this.swing(p); return; }
    const angles = p.triple > 0 ? [-w.fan, 0, w.fan] : [0];
    const dealt: Dealt = new Map();
    const { damage, speed } = p.weapon === 'bow' ? arrow(p.draw) : w;
    for (const a of angles) {
      const angle = p.aim + a + (this.random() * 2 - 1) * w.spread;
      this.shoot(p, angle, speed, p.id, w.bounces && p.bounce > 0 ? BOUNCES_BOOSTED : 0, p.weapon, dealt);
      this.bullets.at(-1)!.damage = damage;
    }
  }

  private shoot(
    from: Vec, angle: number, speed: number, owner: number, bounces: number, weapon: WeaponType, dealt: Dealt,
    ally = false,
  ): void {
    const { damage, life, pierce, pierceEnemies } = WEAPONS[weapon];
    this.bullets.push({
      id: this.nextId++, x: from.x, y: from.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      owner, bouncesLeft: bounces, bounced: false, life, damage, pierce, inside: false, struck: [], weapon, dealt, ally, reflected: false,
      pierceEnemies, passed: new Set(),
    });
  }

  /** A katana hits everything in an arc in front of the player, but not through walls. */
  private swing(p: Player): void {
    const { damage } = WEAPONS.katana;
    p.reflect = REFLECT_SECONDS;
    const inArc = (at: Vec, r: number) => inSwing(p, at, r);
    const reaches = (at: Vec, r: number) => inArc(at, r) && clearPath(p, at, 1, this.walls);
    const players = [...this.players.values()].filter((q) => this.hostile(p.id, q.id) && q.alive && reaches(q, PLAYER_R));
    const enemies = this.enemies.filter((e) => this.hostile(p.id, e.owner) && inArc(e, e.r) && (e.type === 'boss' || reaches(e, e.r)));
    for (const q of players) this.hurtPlayer(q, { by: p.id, damage, bounced: false, weapon: 'katana' });
    for (const e of enemies) this.hurtEnemy(e, damage, p.id, e, 'katana');
    this.damageWalls((at) => inArc(at, 0), damage);
  }

  /** Splash damage: hurts every enemy nearby and the shooter, but no teammates or allied robots. Walls give cover. */
  private explode(b: Bullet): void {
    this.events.push({ k: 'blast', x: Math.round(b.x), y: Math.round(b.y) });
    const damageAt = (at: Vec, r: number) => {
      const gap = dist(b, at) - r;
      if (gap > BLAST_RADIUS || !clearPath(b, at, 1, this.walls)) return 0;
      return gap < BLAST_RADIUS / 3 ? b.damage : gap < (BLAST_RADIUS * 2) / 3 ? b.damage - 1 : b.damage - 2;
    };
    // Work everything out before walls break, so they still count as cover.
    const players = [...this.players.values()].filter((p) => p.alive && (p.id === b.owner || this.hostile(b.owner, p.id)))
      .map((p) => ({ p, damage: damageAt(p, PLAYER_R) }));
    const enemies = this.enemies.filter((e) => this.hostile(b.owner, e.owner)).map((e) => ({ e, damage: damageAt(e, e.r) }));
    for (const { p, damage } of players) {
      this.bulletHurts(b, p, damage);
    }
    for (const { e, damage } of enemies) if (damage > 0) this.hurtEnemy(e, damage, b.owner, e, this.creditOf(b));
    this.damageWalls((at) => dist(b, at) < BLAST_RADIUS, b.damage);
  }

  private revive(p: Player, hp = MAX_HP): void {
    if (!p.alive) {
      Object.assign(p, newMover(this.pickSpawn()));
      p.alive = true;
      p.safe = 1.5;
    }
    p.hp = hp;
  }

  /** The spawn point farthest from anything dangerous. */
  private pickSpawn(): Vec {
    const others: Vec[] = [...this.players.values()].filter((p) => p.alive);
    others.push(...this.enemies);
    let best = this.map.spawns[0], bestD = -1;
    for (const s of this.map.spawns) {
      const d = Math.min(9999, ...others.map((o) => dist(o, s)));
      if (d > bestD) { best = s; bestD = d; }
    }
    return best;
  }

  /** Returns false if the player could not be hurt. */
  private hurtPlayer(p: Player, hit: Hit, source: Source = 'weapon'): boolean {
    if (!p.alive || p.safe > 0 || p.immune > 0) return false;
    if (p.shield) {
      p.shield = false;
      p.immune = SHIELD_IMMUNITY; // otherwise fast weapons would burn it off for nothing
      this.events.push({ k: 'block', x: round(p.x), y: round(p.y) });
      return true;
    }
    const attacker = this.players.get(hit.by);
    const damage = hit.damage * (p.berserk > 0 ? BERSERK_FACTOR : 1) * (attacker && attacker !== p && source !== 'ally' ? power(attacker) : 1);
    if (source === 'weapon' && attacker && attacker !== p) this.shock(attacker, p, hit.damage, hit.weapon);
    const lost = Math.min(p.hp, damage);
    p.stats.taken += lost;
    if (attacker && attacker !== p) this.countDamage(attacker, lost, hit.weapon);
    p.hp -= damage;
    if (p.hp > 0) {
      this.events.push({ k: 'hit', x: round(p.x), y: round(p.y), v: p.id, damage });
      return true;
    }
    p.hp = 0;
    p.alive = false;
    p.deaths++;
    p.respawn = RESPAWN_SECONDS;
    for (const b of TIMED) p[b] = 0;
    p.weaponLeft = 0;
    p.weapon = 'pistol';
    p.draw = 0;
    if (this.mode === 'deathmatch') {
      if (attacker === p) p.score--;
      else if (attacker) {
        attacker.score++;
        if (source !== 'ally') this.rewardKill(attacker, PLAYER_KILL_SECONDS);
      }
    }
    this.events.push({ k: 'kill', x: round(p.x), y: round(p.y), v: p.id, by: hit.by, bounced: hit.bounced, w: hit.weapon, ally: source === 'ally' });
    return true;
  }

  private rewardKill(p: Player, seconds: number): void {
    if (p.weapon !== 'pistol') p.weaponLeft = Math.min(WEAPON_SECONDS, p.weaponLeft + seconds);
    if (p.vampire > 0 && p.alive && p.hp < MAX_HP) {
      p.hp = Math.min(MAX_HP, p.hp + VAMPIRE_HEAL);
      this.events.push({ k: 'heal', x: round(p.x), y: round(p.y) });
    }
  }

  /** Chain lightning: from the enemy that was hit to the nearest one, and on from there. Walls block it. */
  private shock(attacker: Player, first: Player | Enemy, hitDamage: number, weapon: WeaponType | null): void {
    if (attacker.shock <= 0) return;
    const struck = new Set<Player | Enemy>([first]);
    const path: [number, number][] = [[Math.round(first.x), Math.round(first.y)]];
    let from: Vec = { x: first.x, y: first.y };
    for (let i = 0; i < SHOCK_JUMPS; i++) {
      const reachable = (t: Player | Enemy) =>
        !struck.has(t) && dist(from, t) < SHOCK_REACH && clearPath(from, t, 1, this.walls);
      const targets: (Player | Enemy)[] = [
        ...[...this.players.values()].filter((p) => this.hostile(attacker.id, p.id) && p.alive && reachable(p)),
        ...this.enemies.filter((e) => this.hostile(attacker.id, e.owner) && e.spawn <= 0 && e.hp > 0 && reachable(e)),
      ];
      if (targets.length === 0) break;
      const next = targets.reduce((a, b) => (dist(from, b) < dist(from, a) ? b : a));
      struck.add(next);
      from = { x: next.x, y: next.y };
      path.push([Math.round(next.x), Math.round(next.y)]);
      const damage = hitDamage * SHOCK_SHARE;
      if ('type' in next) this.hurtEnemy(next, damage, attacker.id, next, weapon, 'chain');
      else this.hurtPlayer(next, { by: attacker.id, damage, bounced: false, weapon }, 'chain');
    }
    if (path.length > 1) this.events.push({ k: 'zap', path });
  }

  // --- bullets ---

  private stepBullets(): void {
    // Exploding robots add bullets while this runs; they start moving next tick.
    const current = this.bullets;
    this.bullets = [];
    const kept = current.filter((b) => {
      b.life -= DT;
      if (b.life <= 0) return false;
      // Fast shots move in several short steps, so they can't skip past anything.
      const steps = Math.ceil((Math.hypot(b.vx, b.vy) * DT) / 12);
      for (let i = 0; i < steps; i++) if (!this.advance(b, DT / steps)) return false;
      return true;
    });
    this.bullets = kept.concat(this.bullets);
  }

  /** Returns false once the bullet is spent. */
  private advance(b: Bullet, dt: number): boolean {
    const wall = stepBullet(b, this.walls, dt);
    if (wall) {
      if (b.weapon === 'rocket') { this.explode(b); return false; }
      if (!b.inside) this.damageWall(wall, b.damage);
      if (b.weapon !== 'flame') this.events.push({ k: 'bounce', x: Math.round(b.x), y: Math.round(b.y) });
      if (!b.inside) {
        if (b.bouncesLeft-- <= 0) return false;
        b.bounced = true;
      }
    }
    if (b.inside) this.damageInside(b);
    if (this.reflected(b) || !this.bulletHits(b)) return true;
    if (b.weapon === 'rocket') this.explode(b);
    return false;
  }

  /** A shot passing through a wall damages each block of it once. */
  private damageInside(b: Bullet): void {
    // Look at the tip, so a shot along a seam damages the block it is in, not the one it brushes.
    const speed = Math.hypot(b.vx, b.vy);
    const block = wallAt(b.x + (b.vx / speed) * BULLET_R, b.y + (b.vy / speed) * BULLET_R, 1, this.walls);
    if (!block || b.struck.includes(block)) return;
    b.struck.push(block);
    this.damageWall(block, b.damage);
  }

  /** A swinging katana sends enemy shots where its player aims, and they become that player's. Flames can't be struck. */
  private reflected(b: Bullet): boolean {
    if (b.weapon === 'flame' || b.inside) return false;
    const p = [...this.players.values()].find((q) => q.alive && q.reflect > 0 && this.hostile(q.id, b.owner)
      && inSwing(q, b, BULLET_R) && clearPath(q, b, 1, this.walls));
    if (!p) return false;
    const speed = Math.hypot(b.vx, b.vy);
    Object.assign(b, {
      vx: Math.cos(p.aim) * speed, vy: Math.sin(p.aim) * speed, owner: p.id, ally: false, reflected: true,
      life: WEAPONS[b.weapon].life, bounced: false, bouncesLeft: p.bounce > 0 ? BOUNCES_BOOSTED : 0,
      dealt: new Map(), passed: new Set(),
    });
    this.events.push({ k: 'reflect', x: Math.round(b.x), y: Math.round(b.y), by: p.id });
    return true;
  }

  /** Whether someone stopped it. Players' shots never hit themselves or co-op teammates. */
  private bulletHits(b: Bullet): boolean {
    const r = b.weapon === 'flame' ? FLAME_R : BULLET_R;
    const splash = b.weapon === 'rocket'; // the explosion does the damage instead
    for (const p of this.players.values()) {
      if (!p.alive || p.safe > 0 || b.passed.has(p) || dist(b, p) > PLAYER_R + r) continue;
      if (!this.hostile(b.owner, p.id)) continue;
      if (!splash) this.bulletHurts(b, p, b.damage);
      if (!this.passes(b, p)) return true;
    }
    for (const e of this.enemies) {
      if (e.spawn > 0 || e.hp <= 0 || b.passed.has(e) || dist(b, e) > e.r + r) continue;
      // Wild robots do get hit by each other's ricochets, except the boss, which would slowly defeat itself.
      const ricochet = b.bounced && b.owner === ROBOT && e.owner === ROBOT && e.type !== 'boss';
      if (!ricochet && !this.hostile(b.owner, e.owner)) continue;
      if (!splash) this.hurtEnemy(e, b.damage, b.owner, b, this.creditOf(b), b.ally ? 'ally' : 'weapon');
      if (!this.passes(b, e)) return true;
    }
    return false;
  }

  private passes(b: Bullet, target: Player | Enemy): boolean {
    if (b.pierceEnemies <= 0) return false;
    b.pierceEnemies--;
    b.passed.add(target);
    return true;
  }

  /** The player's weapon behind a shot, if any. */
  private creditOf(b: Bullet): WeaponType | null {
    return b.ally || b.owner === ROBOT ? null : b.reflected ? 'katana' : b.weapon;
  }

  private countDamage(p: Player, lost: number, weapon: WeaponType | null): void {
    p.stats.dealt += lost;
    if (weapon) count(p.stats.weaponDamage, weapon, lost);
  }

  private bulletHurts(b: Bullet, p: Player, damage: number): void {
    const before = b.dealt.get(p.id) ?? 0;
    if (damage <= before) return;
    b.dealt.set(p.id, damage);
    this.hurtPlayer(p, { by: b.owner, damage: damage - before, bounced: b.bounced, weapon: this.creditOf(b) }, b.ally ? 'ally' : 'weapon');
  }

  private hurtEnemy(e: Enemy, baseDamage: number, by: number, at: Vec, weapon: WeaponType | null, source: Source = 'weapon'): void {
    if (e.spawn > 0 || e.hp <= 0) return;
    const attacker = this.players.get(by);
    const damage = baseDamage * (attacker && source !== 'ally' ? power(attacker) : 1);
    if (source === 'weapon' && attacker) this.shock(attacker, e, baseDamage, weapon);
    if (attacker) this.countDamage(attacker, Math.min(e.hp, damage), weapon);
    e.hp -= damage;
    if (e.hp <= 0) this.killEnemy(e, by, source);
    else this.events.push({ k: 'hit', x: Math.round(at.x), y: Math.round(at.y), v: ROBOT, damage });
  }

  // --- breakable walls and crates ---

  private updateWalls(): void {
    this.walls = solidWalls(this.map, this.bricks.map((c) => c.hp), this.crates.map((c) => c.rect));
    this.grid = blockedGrid(this.walls);
    this.fieldTimer = 0;
  }

  /** Permanent walls shrug it off. */
  private damageWall(wall: Rect, damage: number): void {
    const crate = this.crates.find((c) => c.rect === wall);
    if (crate) this.damageCrate(crate, damage);
    else this.damageBrick(this.map.bricks.indexOf(wall), damage);
  }

  /** Damages everything breakable whose centre is in the given area. */
  private damageWalls(inArea: (centre: Vec) => boolean, damage: number): void {
    this.map.bricks.forEach((r, i) => { if (inArea({ x: r.x + CELL / 2, y: r.y + CELL / 2 })) this.damageBrick(i, damage); });
    for (const c of [...this.crates]) if (inArea(c)) this.damageCrate(c, damage);
  }

  private damageCrate(crate: Crate, damage: number): void {
    crate.hp -= damage;
    if (crate.hp > 0) return;
    this.crates = this.crates.filter((c) => c !== crate);
    this.powers.push({ id: this.nextId++, type: crate.type, x: crate.x, y: crate.y, left: PICKUP_SECONDS });
    this.events.push({ k: 'break', x: crate.x, y: crate.y, crate: true });
    this.updateWalls();
  }

  /** Whether anything would be stuck if a wall appeared here. */
  private occupied(rect: Rect): boolean {
    const touches = (at: Vec, r: number) => wallAt(at.x, at.y, r, [rect]) !== null;
    return [...this.players.values()].some((p) => p.alive && touches(p, PLAYER_R + 6))
      || this.enemies.some((e) => e.type !== 'boss' && touches(e, e.r + 6))
      || this.bullets.some((b) => touches(b, BULLET_R));
  }

  private damageBrick(index: number, damage: number): void {
    const brick = this.bricks[index];
    if (!brick || brick.hp <= 0) return;
    brick.hp = Math.max(0, brick.hp - damage);
    if (brick.hp > 0) return;
    brick.rebuild = BRICK_REBUILD_SECONDS;
    const r = this.map.bricks[index];
    this.events.push({ k: 'break', x: r.x + r.w / 2, y: r.y + r.h / 2, crate: false });
    this.updateWalls();
  }

  private stepBricks(): void {
    this.bricks.forEach((brick, i) => {
      if (brick.hp > 0) return;
      brick.rebuild -= DT;
      // Wait for the space to clear, so nobody ends up inside a wall.
      if (brick.rebuild > 0 || this.occupied(this.map.bricks[i])) return;
      brick.hp = BRICK_HP;
      this.updateWalls();
    });
  }

  // --- laser ---

  /** Hurts everyone it touches, robots too, and opens crates, so their content starts to run out. Permanent walls stop it. Dashing and shields help as usual. */
  private stepLaser(): void {
    if (!this.map.laser) return;
    for (const [t, left] of this.lasered) {
      if (left > DT) this.lasered.set(t, left - DT);
      else this.lasered.delete(t);
    }
    const { x, state, end } = laserAt(this.map.laser, this.time);
    const on = state === 'on';
    if (on && !this.laserOn) this.events.push({ k: 'laser' });
    this.laserOn = on;
    if (!on) return;
    const [top, bottom] = beam(this.map.walls, x, end);
    const reaches = (t: Vec, r: number) => Math.abs(t.x - x) < r + LASER_R && t.y + r > top && t.y - r < bottom;
    const touches = (t: Player | Enemy, r: number) => !this.lasered.has(t) && reaches(t, r);
    for (const c of [...this.crates]) if (reaches(c, CELL / 2)) this.damageCrate(c, LASER_DAMAGE);
    for (const p of this.players.values()) {
      if (touches(p, PLAYER_R) && this.hurtPlayer(p, { by: LASER, damage: LASER_DAMAGE, bounced: false, weapon: null })) this.lasered.set(p, LASER_PAUSE);
    }
    for (const e of this.enemies) {
      if (e.spawn > 0 || !touches(e, e.r)) continue;
      this.hurtEnemy(e, LASER_DAMAGE, LASER, e, null);
      this.lasered.set(e, LASER_PAUSE);
    }
  }

  // --- pickups ---

  private stepPowers(): void {
    // Health has its own slot, so leftover pickups can't crowd it out.
    const around = [...this.powers, ...this.crates].map((u) => u.type);
    const health = around.filter((t) => t === 'health').length;
    const weapons = around.filter((t) => t in WEAPONS).length;
    this.powerTimer -= DT;
    if (this.powerTimer <= 0) {
      this.powerTimer = 7;
      if (around.length - health - weapons < MAX_POWERS) {
        this.addCrate(this.pick(BONUSES.filter((t) => !around.includes(t))));
      }
    }
    if (health === 0) this.healthTimer -= DT;
    if (this.healthTimer <= 0) {
      this.healthTimer = HEALTH_SECONDS;
      const spot = this.freeSpot();
      if (spot) this.powers.push({ id: this.nextId++, type: 'health', ...spot });
    }
    this.weaponTimer -= DT;
    if (this.weaponTimer <= 0) {
      this.weaponTimer = WEAPON_SPAWN_SECONDS;
      const missing = WEAPON_PICKUPS.filter((w) => !around.includes(w as PickupType));
      if (weapons < MAX_WEAPONS) this.addCrate(this.pick(missing) as PickupType);
    }
    this.powers = this.powers.filter((u) => {
      if (u.left !== undefined && (u.left -= DT) <= 0) return false;
      const p = [...this.players.values()].find((q) => q.alive && dist(q, u) < PLAYER_R + 18
        && (u.type !== 'health' || q.hp < MAX_HP));
      if (!p) return true;
      if (u.type === 'health') p.hp = Math.min(MAX_HP, p.hp + HEAL);
      else if (u.type === 'shield') p.shield = true;
      else if (u.type === 'allies') this.spawnAllies(p);
      else if (u.type in BONUS_SECONDS) p[u.type as TimedBonus] = BONUS_SECONDS[u.type as TimedBonus];
      else {
        p.weapon = u.type as WeaponType;
        p.weaponLeft = WEAPON_SECONDS;
        p.fireCd = 0;
      }
      if (u.type in WEAPONS) p.stats.weapons++;
      else if (u.type !== 'health') count(p.stats.bonuses, u.type as PowerType);
      this.events.push({ k: 'power', x: u.x, y: u.y, by: p.id, type: u.type });
      return false;
    });
  }

  private addCrate(type: PickupType): void {
    const spot = this.freeSpot();
    if (!spot) return;
    this.crates.push({ id: this.nextId++, ...spot, rect: crateRect(spot), hp: CRATE_HP, type });
    this.updateWalls();
  }

  private freeSpot(): Vec | undefined {
    const taken = [...this.powers, ...this.crates];
    return this.pick(this.map.spots.filter((s) => !taken.some((u) => u.x === s.x && u.y === s.y) && !this.occupied(crateRect(s))));
  }

  private pick<T>(list: T[]): T { return list[Math.floor(this.random() * list.length)]; }

  // --- co-op waves ---

  private stepWave(): void {
    const wild = this.enemies.filter((e) => e.owner === ROBOT).length;
    if (this.spawnQueue.length > 0) {
      this.spawnTimer -= DT;
      if (this.spawnTimer <= 0 && wild < MAX_ACTIVE_ENEMIES) {
        this.spawnTimer = 0.5;
        this.spawnEnemy(this.spawnQueue.shift()!);
      }
      return;
    }
    if (wild > 0) return;
    // Wave 1 starts straight away; later ones follow a breather.
    if (this.wave > 0 && this.intermission === 0) {
      this.intermission = INTERMISSION;
      this.bullets = [];
      for (const p of this.players.values()) this.revive(p, Math.min(MAX_HP, p.hp + WAVE_HEAL));
    }
    this.intermission = Math.max(0, this.intermission - DT);
    if (this.intermission === 0) this.startWave(this.wave + 1);
  }

  startWave(n: number): void {
    this.wave = n;
    const count = Math.round(3 + n * 1.5 + (this.players.size - 1) * (1 + n * 0.5));
    const pool: EnemyType[] = ['grunt', 'grunt'];
    if (n >= 2) pool.push('gunner');
    if (n >= 3) pool.push('splitter');
    if (n >= 6) pool.push('gunner', 'splitter');
    const boss = n % 5 === 0;
    this.spawnQueue = Array.from({ length: boss ? Math.ceil(count / 2) : count }, () => this.pick(pool));
    if (boss) this.spawnQueue.unshift('boss');
    this.events.push({ k: 'wave', n });
  }

  spawnEnemy(type: EnemyType, at?: Vec): void {
    const base = ENEMY[type];
    const alive = [...this.players.values()].filter((p) => p.alive);
    const far = this.map.spawns.filter((s) => alive.every((p) => dist(p, s) > 260));
    const pos = at ?? this.pick(far.length > 0 ? far : this.map.spawns);
    const hp = type === 'boss' ? base.hp + (this.players.size - 1) * 15 + this.wave * 2 : base.hp;
    this.enemies.push({
      id: this.nextId++, type, x: pos.x, y: pos.y, r: base.r, hp, maxHp: hp,
      speed: type === 'boss' ? base.speed : base.speed + Math.min(70, this.wave * 5),
      spawn: 1, cooldown: 1 + this.random(), spin: 0, strafe: this.random() < 0.5 ? -1 : 1,
      owner: ROBOT, left: Infinity, ram: 0,
    });
  }

  private spawnAllies(p: Player): void {
    for (const type of ALLIES) {
      this.spawnEnemy(type, this.freeSpot());
      Object.assign(this.enemies.at(-1)!, { owner: p.id, left: ALLY_SECONDS, hp: ALLY_HP, maxHp: ALLY_HP });
    }
  }

  private killEnemy(e: Enemy, by: number, source: Source): void {
    const killer = this.players.get(by);
    if (killer && this.hostile(by, e.owner)) {
      // Deathmatch points are for players only.
      if (this.mode === 'coop') killer.score += e.type === 'boss' ? 10 : 1;
      if (source !== 'ally') this.rewardKill(killer, ROBOT_KILL_SECONDS);
    }
    this.events.push({ k: 'boom', x: Math.round(e.x), y: Math.round(e.y), type: e.type, owner: e.owner });
    if (e.type === 'splitter') this.ring(e, 8, 240, this.random() * Math.PI);
  }

  private ring(from: Vec, count: number, speed: number, offset: number): void {
    const dealt: Dealt = new Map();
    for (let i = 0; i < count; i++) this.shoot(from, offset + (i / count) * Math.PI * 2, speed, ROBOT, 1, 'pistol', dealt);
  }

  private stepEnemies(): void {
    this.fieldTimer -= DT;
    if (this.fieldTimer <= 0) {
      this.fieldTimer = 0.2;
      this.fields.clear();
    }

    for (const e of this.enemies) {
      if (e.spawn > 0) { e.spawn -= DT; continue; }
      if (e.hp <= 0) continue;
      e.left -= DT;
      if (e.left <= 0) {
        e.hp = 0;
        this.events.push({ k: 'boom', x: Math.round(e.x), y: Math.round(e.y), type: e.type, owner: e.owner });
        continue;
      }
      e.ram = Math.max(0, e.ram - DT);
      const targets = this.targetsOf(e.owner);
      if (targets.length === 0) {
        // Nothing to fight: an ally keeps its player company.
        const owner = this.players.get(e.owner);
        if (owner?.alive && dist(owner, e) > FOLLOW_DISTANCE) this.moveEnemy(e, owner);
        continue;
      }
      const target = targets.reduce((a, b) => (dist(b, e) < dist(a, e) ? b : a));
      this.moveEnemy(e, target);
      this.enemyAttack(e, target);
      for (const t of targets) this.touch(e, t);
    }

    this.separateEnemies();
    this.enemies = this.enemies.filter((e) => e.hp > 0);
  }

  private targetsOf(side: number): (Player | Enemy)[] {
    return [
      ...[...this.players.values()].filter((p) => p.alive && this.hostile(side, p.id)),
      ...this.enemies.filter((e) => e.spawn <= 0 && e.hp > 0 && this.hostile(side, e.owner)),
    ];
  }

  private fieldFor(side: number): Int16Array {
    let field = this.fields.get(side);
    if (!field) {
      const targets: Vec[] = this.targetsOf(side);
      const owner = this.players.get(side);
      field = flowField(targets.length === 0 && owner ? [owner] : targets, this.grid);
      this.fields.set(side, field);
    }
    return field;
  }

  private touch(e: Enemy, t: Player | Enemy): void {
    const source: Source = e.owner === ROBOT ? 'weapon' : 'ally';
    if ('type' in t) {
      // Robots push each other apart, so they only ever just touch.
      if (e.ram > 0 || dist(t, e) > e.r + t.r + 3) return;
      e.ram = TOUCH_IMMUNITY;
      this.hurtEnemy(t, 1, e.owner, t, null, source);
    } else if (dist(t, e) < e.r + PLAYER_R - 2
      && this.hurtPlayer(t, { by: e.owner, damage: 1, bounced: false, weapon: null }, source)) t.immune = TOUCH_IMMUNITY;
  }

  private moveEnemy(e: Enemy, target: Vec): void {
    const d = dist(e, target) || 1;
    let goal = target;
    // The boss hovers over inner walls; everyone else has to walk around them.
    if (e.type !== 'boss') {
      const sees = clearPath(e, target, e.r, this.walls);
      if (e.type === 'gunner' && sees && d < 430) {
        const away = d < 260 ? -1 : 0.2;
        const ux = (target.x - e.x) / d, uy = (target.y - e.y) / d;
        goal = { x: e.x + (ux * away - uy * e.strafe) * 50, y: e.y + (uy * away + ux * e.strafe) * 50 };
        if (this.random() < 0.01) e.strafe *= -1;
      } else if (!sees) goal = nextStep(this.fieldFor(e.owner), e, this.grid);
    }
    const g = dist(e, goal);
    if (g > 1) {
      const step = Math.min(g, e.speed * DT);
      e.x += ((goal.x - e.x) / g) * step;
      e.y += ((goal.y - e.y) / g) * step;
    }
  }

  private enemyAttack(e: Enemy, target: Vec): void {
    e.cooldown -= DT;
    if (e.cooldown > 0) return;
    const aim = Math.atan2(target.y - e.y, target.x - e.x);
    if (e.type === 'gunner' && clearPath(e, target, BULLET_R, this.walls)) {
      e.cooldown = 1.7;
      const ally = e.owner !== ROBOT;
      this.shoot(e, aim + (this.random() - 0.5) * 0.15, 330, e.owner, ally ? 0 : 1, 'pistol', new Map(), ally);
    } else if (e.type === 'boss' && !this.insideWall(e)) {
      e.cooldown = 1.5;
      e.spin++;
      if (e.spin % 2) this.ring(e, 14, 230, e.spin * 0.35);
      else {
        const dealt: Dealt = new Map();
        for (const s of [-0.2, 0, 0.2]) this.shoot(e, aim + s, 340, ROBOT, 1, 'pistol', dealt);
      }
    } else return;
    this.events.push({ k: 'fire', x: Math.round(e.x), y: Math.round(e.y), by: ROBOT, w: 'pistol', aim: round(aim) });
  }

  /** Bullets fired from within a wall would be stuck there, so a hovering boss holds its fire. */
  private insideWall(at: Vec): boolean {
    return wallAt(at.x, at.y, BULLET_R, this.walls) !== null;
  }

  private separateEnemies(): void {
    const list = this.enemies.filter((e) => e.type !== 'boss' && e.spawn <= 0);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const d = dist(a, b), overlap = a.r + b.r - d;
        if (overlap <= 0) continue;
        const ux = d > 0 ? (b.x - a.x) / d : 1, uy = d > 0 ? (b.y - a.y) / d : 0;
        a.x -= (ux * overlap) / 2; a.y -= (uy * overlap) / 2;
        b.x += (ux * overlap) / 2; b.y += (uy * overlap) / 2;
      }
    }
    for (const e of this.enemies) {
      if (e.type !== 'boss') resolveWalls(e, e.r, this.walls);
      e.x = Math.max(CELL + e.r, Math.min(ARENA_W - CELL - e.r, e.x));
      e.y = Math.max(CELL + e.r, Math.min(ARENA_H - CELL - e.r, e.y));
    }
  }
}
