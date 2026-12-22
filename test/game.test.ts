import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL_WALLS, CRATES, POWER_SPOTS, SPAWNS } from '../src/shared/arena.ts';
import { DT, PLAYER_R, stepBullet, wallAt, type Input } from '../src/shared/physics.ts';
import { Predictor } from '../src/client/netstate.ts';
import { Game } from '../src/server/game.ts';
import { blockedGrid, flowField } from '../src/server/pathing.ts';

const idle = (seq: number, extra: Partial<Input> = {}): Input =>
  ({ seq, mx: 0, my: 0, dash: false, fire: false, aim: 0, ...extra });

function started(mode: 'deathmatch' | 'coop', ids: number[]): Game {
  const game = new Game(mode, ids, () => 0.5);
  game.countdown = 0;
  for (const p of game.players.values()) p.safe = 0;
  return game;
}
const place = (game: Game, id: number, x: number, y: number) => Object.assign(game.players.get(id)!, { x, y });
const run = (game: Game, seconds: number) => { for (let i = 0; i < seconds / DT; i++) game.step(); };

test('spawns and power-up spots are open and reachable', () => {
  const field = flowField([SPAWNS[0]], blockedGrid(ALL_WALLS));
  for (const s of [...SPAWNS, ...POWER_SPOTS]) {
    assert.ok(!wallAt(s.x, s.y, PLAYER_R, ALL_WALLS), `${s.x},${s.y} is in a wall`);
    assert.ok(field[Math.floor(s.y / 40) * 40 + Math.floor(s.x / 40)] >= 0);
  }
});

test('bullets reflect, keep their speed and never leave the arena', () => {
  for (let a = 0.05; a < Math.PI * 2; a += 0.13) {
    const b = { x: 800, y: 260, vx: Math.cos(a) * 560, vy: Math.sin(a) * 560 };
    for (let i = 0; i < 600; i++) {
      stepBullet(b, ALL_WALLS);
      assert.ok(!wallAt(b.x, b.y, 5, ALL_WALLS));
    }
    assert.ok(Math.abs(Math.hypot(b.vx, b.vy) - 560) < 1e-6);
  }
});

test('five hits kill a player, who then respawns', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 300, 100);
  place(game, 2, 500, 100);
  for (let seq = 1; seq < 180; seq++) { game.input(1, idle(seq, { fire: true })); game.step(); }
  assert.equal(game.players.get(2)!.alive, false);
  assert.equal(game.players.get(1)!.score, 1);
  run(game, 2.1);
  assert.equal(game.players.get(2)!.alive, true, 'respawns');
});

test('your own shot hurts you once it has bounced', () => {
  const game = started('deathmatch', [1]);
  place(game, 1, 300, 100);
  game.players.get(1)!.hp = 1;
  game.input(1, idle(1, { fire: true, aim: Math.PI }));
  run(game, 1);
  assert.equal(game.players.get(1)!.deaths, 1);
  assert.equal(game.players.get(1)!.score, -1);
});

test('co-op shots pass through teammates until they bounce', () => {
  const game = started('coop', [1, 2]);
  place(game, 1, 300, 100);
  place(game, 2, 200, 100);
  game.input(1, idle(1, { fire: true, aim: Math.PI }));
  run(game, 0.2);
  assert.equal(game.players.get(2)!.hp, 5);
  run(game, 0.6);
  assert.equal(game.players.get(2)!.hp, 4);
});

test('a shield absorbs one hit', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 300, 100);
  place(game, 2, 400, 100).shield = true;
  game.input(1, idle(1, { fire: true }));
  run(game, 0.3);
  assert.equal(game.players.get(2)!.hp, 5);
  assert.equal(game.players.get(2)!.shield, false);
});

test('sending inputs faster than real time does not move you faster', () => {
  const game = started('deathmatch', [1]);
  place(game, 1, 200, 100);
  let seq = 0;
  for (let i = 0; i < 60; i++) {
    for (let j = 0; j < 5; j++) game.input(1, idle(++seq, { mx: 1 }));
    game.step();
  }
  assert.ok(game.players.get(1)!.x < 200 + 275 * 1.05);
});

test('client prediction lands exactly where the server does', () => {
  const game = started('deathmatch', [1]);
  const client = new Predictor();
  client.correct(0, game.moverOf(1).me);
  for (let i = 0; i < 200; i++) {
    const { seq, ...controls } = idle(0, { mx: Math.sin(i / 20), my: 1, dash: i === 50 });
    void seq;
    game.input(1, client.step(controls));
    game.step();
  }
  const p = game.players.get(1)!, c = client.position(1, 0);
  assert.ok(Math.hypot(p.x - c.x, p.y - c.y) < 1e-9);
});

test('prediction stays smooth and accurate with 150 ms of lag', () => {
  const game = started('deathmatch', [1]);
  const client = new Predictor();
  client.correct(0, game.moverOf(1).me);
  const up: Input[] = [], down: ReturnType<Game['moverOf']>[] = [];
  let last = client.position(1, 0);
  for (let i = 0; i < 300; i++) {
    up.push(client.step({ mx: Math.cos(i / 25), my: Math.sin(i / 25), dash: i % 100 === 50, fire: false, aim: 0 }));
    if (up.length > 5) game.input(1, up.shift()!);
    game.step();
    down.push(game.moverOf(1));
    if (down.length > 5) { const d = down.shift()!; client.correct(d.ack, d.me); }
    const now = client.position(1, DT);
    assert.ok(Math.hypot(now.x - last.x, now.y - last.y) < 900 * DT + 0.01, 'no visible jump');
    last = now;
  }
});

test('deathmatch ends when time runs out', () => {
  const game = started('deathmatch', [1, 2]);
  run(game, 121);
  assert.equal(game.over, true);
});

test('robots hunt down an idle player and end the co-op game', () => {
  const game = started('coop', [1]);
  run(game, 90);
  assert.equal(game.over, true);
  assert.ok(game.wave >= 1);
});

test('clearing a wave revives the team and starts the next one', () => {
  const game = started('coop', [1, 2]);
  run(game, 0.1);
  Object.assign(game.players.get(2)!, { alive: false, hp: 0 });
  for (let i = 0; i < 20 / DT && game.wave < 2; i++) {
    game.players.get(1)!.safe = 1;
    if (game.enemies.length > 0) game.enemies = [];
    game.step();
  }
  assert.equal(game.wave, 2);
  assert.equal(game.players.get(2)!.alive, true);
});

test('later waves with a boss run without leaving bounds', () => {
  const game = new Game('coop', [1, 2, 3]);
  game.countdown = 0;
  game.startWave(10);
  for (let i = 0; i < 60 / DT; i++) {
    for (const p of game.players.values()) p.safe = 1;
    game.step();
    for (const e of game.enemies) {
      assert.ok(Number.isFinite(e.x) && e.x > 0 && e.x < 1600 && e.y > 0 && e.y < 880);
      if (e.type !== 'boss') assert.ok(!wallAt(e.x, e.y, e.r - 6, game.walls), `${e.type} is stuck in a wall`);
    }
  }
  assert.ok(game.enemies.some((e) => e.type === 'boss'));
});

test('a normal shot bounces once, a boosted one four times', () => {
  for (const [boost, expected] of [[0, 1], [10, 4]]) {
    const game = started('deathmatch', [1]);
    place(game, 1, 800, 100).bounce = boost;
    game.input(1, idle(1, { fire: true, aim: -1.2 }));
    game.step();
    game.players.get(1)!.alive = false; // out of the way
    game.players.get(1)!.respawn = 99;
    run(game, 5.9);
    assert.equal(game.snapshot().events.filter((e) => e.k === 'bounce').length, expected);
  }
});

test('a crate breaks after three hits, opens the way, and waits for space to grow back', () => {
  const game = started('deathmatch', [1]);
  const i = 0, c = CRATES[i], x = c.x + 20, y = c.y + 20;
  const solid = () => wallAt(x, y, 5, game.walls) !== null;
  for (let hit = 0; hit < 3; hit++) {
    assert.ok(solid());
    place(game, 1, x, y - 60).hp = 3; // its own ricochets hurt
    game.players.get(1)!.fireCd = 0;
    game.input(1, idle(hit + 1, { fire: true, aim: Math.PI / 2 }));
    run(game, 0.5);
  }
  assert.ok(!solid());
  assert.equal(game.snapshot().events.filter((e) => e.k === 'break').length, 1);
  place(game, 1, x, y);
  run(game, 21);
  assert.ok(!solid(), 'does not grow back on top of a player');
  place(game, 1, 100, 440);
  run(game, 0.1);
  assert.ok(solid());
});

test('health heals the hurt and is left alone at full health', () => {
  const game = started('deathmatch', [1]);
  const p = place(game, 1, 800, 260);
  game.powers = [{ id: 99, type: 'health', x: 800, y: 260 }];
  game.step();
  assert.equal(game.powers.length, 1);
  p.hp = 1;
  game.step();
  assert.equal(p.hp, 3);
  assert.equal(game.powers.length, 0);
});

test('health still appears when nobody collects power-ups', () => {
  const game = started('deathmatch', [1]);
  place(game, 1, 100, 100);
  run(game, 60);
  assert.equal(game.powers.filter((u) => u.type === 'health').length, 1);
  assert.equal(game.powers.length, 4);
});

test('clearing a wave removes every bullet at once, even from the last robot exploding', () => {
  const game = started('coop', [1]);
  place(game, 1, 300, 100);
  run(game, 0.1);
  Object.assign(game, { spawnQueue: [], enemies: [] });
  game.spawnEnemy('splitter', { x: 400, y: 100 });
  Object.assign(game.enemies[0], { spawn: 0, hp: 1 });
  game.input(1, idle(1, { fire: true }));
  for (let i = 0; i < 60 && game.enemies.length > 0; i++) game.step();
  assert.equal(game.enemies.length, 0);
  assert.equal(game.bullets.length, 0);
  assert.equal(game.players.get(1)!.hp, 5);
});

test('every hit from steady fire counts, but a triple shot hurts once', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 300, 100);
  place(game, 2, 340, 100);
  let shots = 0;
  for (let seq = 1; seq < 180 && game.players.get(2)!.alive; seq++) {
    game.input(1, idle(seq, { fire: true }));
    game.step();
    shots += game.snapshot().events.filter((e) => e.k === 'fire').length;
  }
  assert.equal(shots, 5);

  const burst = started('deathmatch', [1, 2]);
  place(burst, 1, 300, 100).triple = 5;
  place(burst, 2, 340, 100);
  burst.input(1, idle(1, { fire: true }));
  run(burst, 0.15);
  assert.equal(burst.players.get(2)!.hp, 4);
});
