import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAPS, crateRect, type ArenaMap } from '../src/shared/arena.ts';
import { beam, laserAt } from '../src/shared/laser.ts';
import type { WeaponType } from '../src/shared/weapons.ts';
import { DASH_COOLDOWN, DT, PLAYER_R, stepBullet, wallAt, type Input } from '../src/shared/physics.ts';
import { Predictor } from '../src/client/netstate.ts';
import { Game } from '../src/server/game.ts';
import { blockedGrid, flowField } from '../src/server/pathing.ts';

const { bricks: BRICKS } = MAPS.classic;
const wallsOf = (map: ArenaMap) => [...map.walls, ...map.bricks];
const ALL_WALLS = wallsOf(MAPS.classic);

const idle = (seq: number, extra: Partial<Input> = {}): Input =>
  ({ seq, mx: 0, my: 0, dash: false, fire: false, aim: 0, ...extra });

function started(mode: 'deathmatch' | 'coop', ids: number[], map = MAPS.classic): Game {
  const game = new Game(mode, ids, () => 0.5, map);
  game.countdown = 0;
  for (const p of game.players.values()) p.safe = 0;
  return game;
}
const place = (game: Game, id: number, x: number, y: number) => Object.assign(game.players.get(id)!, { x, y });
const run = (game: Game, seconds: number) => { for (let i = 0; i < seconds / DT; i++) game.step(); };

test('spawns and power-up spots are open and reachable', () => {
  for (const map of Object.values(MAPS)) {
    const walls = wallsOf(map), field = flowField([map.spawns[0]], blockedGrid(walls));
    assert.equal(map.spawns.length, 8);
    for (const s of [...map.spawns, ...map.spots]) {
      assert.ok(!wallAt(s.x, s.y, PLAYER_R, walls), `${map.name} ${s.x},${s.y} is in a wall`);
      assert.ok(field[Math.floor(s.y / 40) * 40 + Math.floor(s.x / 40)] >= 0);
    }
  }
});

test('bullets reflect, keep their speed and never leave the arena', () => {
  for (let a = 0.05; a < Math.PI * 2; a += 0.13) {
    const b = { x: 800, y: 260, vx: Math.cos(a) * 560, vy: Math.sin(a) * 560, pierce: 0, inside: false, struck: [] };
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

test('your own bounced shot never hurts you', () => {
  const game = started('deathmatch', [1]);
  place(game, 1, 300, 100).bounce = 5;
  game.input(1, idle(1, { fire: true, aim: Math.PI }));
  run(game, 3);
  assert.equal(game.players.get(1)!.hp, 5);
});

test('bounced shots pass through co-op teammates but still hit deathmatch rivals', () => {
  for (const [mode, hp] of [['coop', 5], ['deathmatch', 4]] as const) {
    const game = started(mode, [1, 2]);
    place(game, 1, 200, 100).bounce = 5;
    place(game, 2, 400, 100);
    game.input(1, idle(1, { fire: true, aim: Math.PI }));
    run(game, 1);
    assert.equal(game.players.get(2)!.hp, hp, mode);
  }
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
  client.walls = game.walls;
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
  client.walls = game.walls;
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

test('shots only bounce with the power-up, then three times', () => {
  for (const [boost, expected] of [[0, 0], [10, 3]]) {
    const game = started('deathmatch', [1]);
    place(game, 1, 800, 100).bounce = boost;
    game.input(1, idle(1, { fire: true, aim: -1.2 }));
    game.step();
    game.players.get(1)!.alive = false; // out of the way
    game.players.get(1)!.respawn = 99;
    run(game, 5.9);
    assert.equal(game.snapshot().events.filter((e) => e.k === 'bounce').length, expected + 1, 'plus the final impact');
  }
});

test('a brick wall breaks after five hits, opens the way, and waits for space to grow back', () => {
  const game = started('deathmatch', [1]);
  const i = 0, c = BRICKS[i], x = c.x + 20, y = c.y + 20;
  const solid = () => wallAt(x, y, 5, game.walls) !== null;
  for (let hit = 0; hit < 5; hit++) {
    assert.ok(solid());
    place(game, 1, x, y - 60);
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
  assert.equal(game.powers.length, 1, 'everything else is in crates');
  assert.equal(game.crates.length, 6, 'and there is a limit');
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

const arm = (game: Game, id: number, weapon: WeaponType) => Object.assign(game.players.get(id)!, { weapon, weaponLeft: 12 });
/** Hold the trigger and count the seconds until player 2 dies. */
function secondsToKill(weapon: WeaponType, gap: number): number {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 300, 100);
  place(game, 2, 300 + gap, 100);
  arm(game, 1, weapon);
  for (let i = 1; i < 600; i++) {
    game.input(1, idle(i, { fire: true }));
    game.step();
    if (!game.players.get(2)!.alive) return i * DT;
  }
  return Infinity;
}

test('a picked-up weapon lasts 12 seconds, then the pistol returns', () => {
  const game = started('deathmatch', [1]);
  const p = place(game, 1, 800, 260);
  game.powers = [{ id: 99, type: 'sniper', x: 800, y: 260 }];
  game.step();
  assert.equal(p.weapon, 'sniper');
  place(game, 1, 100, 100);
  run(game, 11.8);
  assert.equal(p.weapon, 'sniper');
  run(game, 0.4);
  assert.equal(p.weapon, 'pistol');
});

test('every weapon kills faster than the pistol within its range', () => {
  const pistol = secondsToKill('pistol', 60);
  for (const w of ['mp', 'sniper', 'flame', 'katana'] as const) {
    const t = secondsToKill(w, 60);
    assert.ok(t < pistol && t > 0.4, `${w} took ${t.toFixed(2)}s, pistol ${pistol.toFixed(2)}s`);
  }
  assert.ok(secondsToKill('rocket', 200) < pistol + 0.2);
  assert.equal(secondsToKill('flame', 300), Infinity, 'flames are short range');
  assert.equal(secondsToKill('katana', 150), Infinity, 'the katana is melee');
});

test('the sniper shoots through one wall but not two, and never out of the arena', () => {
  // Posts at x 640-680 and 920-960, y 120-240.
  for (const [from, target, hp] of [[600, 760, 2], [600, 1000, 5]]) {
    const game = started('deathmatch', [1, 2]);
    arm(game, 1, 'sniper');
    place(game, 1, from, 150);
    place(game, 2, target, 150);
    game.input(1, idle(1, { fire: true }));
    run(game, 0.8);
    assert.equal(game.players.get(2)!.hp, hp);
    assert.equal(game.bullets.length, 0);
  }
  const pistol = started('deathmatch', [1, 2]);
  place(pistol, 1, 600, 150);
  place(pistol, 2, 760, 150);
  pistol.input(1, idle(1, { fire: true }));
  run(pistol, 1);
  assert.equal(pistol.players.get(2)!.hp, 5);
});

test('rockets splash everyone nearby, including the shooter, and walls give cover', () => {
  const game = started('deathmatch', [1, 2, 3]);
  arm(game, 1, 'rocket');
  place(game, 1, 100, 100);
  place(game, 2, 70, 160);
  place(game, 3, 700, 180); // just beyond the post at 640-680
  game.input(1, idle(1, { fire: true, aim: Math.PI }));
  run(game, 0.3);
  assert.ok(game.players.get(1)!.hp < 5, 'shooter');
  assert.ok(game.players.get(2)!.hp < 5, 'bystander');
  place(game, 1, 500, 180);
  game.players.get(1)!.fireCd = 0;
  game.input(1, idle(2, { fire: true }));
  run(game, 0.6);
  assert.equal(game.players.get(3)!.hp, 5, 'behind a wall');
});

test('a shield is not burnt off instantly by a flamethrower', () => {
  const game = started('deathmatch', [1, 2]);
  arm(game, 1, 'flame');
  place(game, 1, 300, 100);
  place(game, 2, 350, 100).shield = true;
  for (let i = 1; i < 30; i++) { game.input(1, idle(i, { fire: true })); game.step(); }
  assert.equal(game.players.get(2)!.shield, false);
  assert.equal(game.players.get(2)!.hp, 5);
});

test('a katana spares teammates in co-op and cuts robots', () => {
  const game = started('coop', [1, 2]);
  arm(game, 1, 'katana');
  place(game, 1, 300, 100);
  place(game, 2, 350, 90);
  game.spawnEnemy('grunt', { x: 350, y: 120 });
  game.enemies[0].spawn = 0;
  game.input(1, idle(1, { fire: true }));
  game.step();
  assert.equal(game.players.get(2)!.hp, 5);
  assert.equal(game.players.get(1)!.score, 1);
});

test('kills with a weapon add time, but never beyond the maximum', () => {
  for (const [left, expected] of [[4, 9], [11, 12]]) {
    const game = started('deathmatch', [1, 2]);
    place(game, 1, 300, 100);
    place(game, 2, 350, 100).hp = 1;
    arm(game, 1, 'katana').weaponLeft = left;
    game.input(1, idle(1, { fire: true }));
    game.step();
    assert.ok(Math.abs(game.players.get(1)!.weaponLeft - expected) < 0.05);
  }
});

test('triple shot works with rockets and flames, without multiplying damage to a player', () => {
  for (const weapon of ['rocket', 'flame'] as const) {
    const game = started('deathmatch', [1, 2]);
    place(game, 1, 300, 100);
    place(game, 2, 420, 100);
    arm(game, 1, weapon).triple = 5;
    game.input(1, idle(1, { fire: true }));
    game.step();
    assert.equal(game.bullets.length, 3, weapon);
    run(game, 1.5);
    assert.equal(game.players.get(2)!.hp, 5 - (weapon === 'rocket' ? 3 : 0.25), weapon);
  }
});

test('shooting out part of a big wall opens a route, which closes again', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 380, 120); // above the breakable part of the top left wall
  place(game, 2, 1500, 800);
  const blocked = () => wallAt(400, 220, PLAYER_R, game.walls) !== null;
  let seq = 0;
  const fire = () => { for (let i = 0; i < 150; i++) { game.input(1, idle(++seq, { fire: true, aim: Math.PI / 2 })); game.step(); } };
  assert.ok(blocked());
  fire();
  assert.ok(blocked(), 'half of it still stands');
  place(game, 1, 420, 120);
  fire();
  assert.equal(wallAt(400, 220, PLAYER_R, game.walls), null, 'two cells are open');
  place(game, 1, 100, 100);
  run(game, 21);
  assert.ok(blocked());
});

test('crates in every spot at once leave all routes open and spawns clear', () => {
  for (const map of Object.values(MAPS)) {
    const walls = [...wallsOf(map), ...map.spots.map(crateRect)];
    const grid = blockedGrid(walls);
    const field = flowField([map.spawns[0]], grid);
    assert.equal(field.filter((d, i) => !grid[i] && d < 0).length, 0, `${map.name}: cut-off cells`);
    for (const s of map.spawns) assert.ok(!wallAt(s.x, s.y, PLAYER_R + 6, walls), `${map.name} ${s.x},${s.y}`);
  }
});

test('a crate hides its content until it is destroyed, then drops it', () => {
  const game = started('deathmatch', [1]);
  run(game, 2.1);
  assert.equal(game.crates.length, 1);
  const { x, y, type } = game.crates[0];
  assert.equal(JSON.stringify(game.snapshot()).includes(type), false, 'clients are not told');
  place(game, 1, x - 60, y);
  game.input(1, idle(1, { fire: true }));
  run(game, 0.5);
  assert.equal(game.crates.length, 1, 'one pistol shot is not enough');
  game.input(1, idle(2, { fire: true }));
  run(game, 0.2);
  assert.equal(game.crates.length, 0);
  assert.deepEqual(game.powers.map((u) => [u.type, u.x, u.y]), [[type, x, y]]);
  assert.equal(wallAt(x, y, 5, game.walls), null);
  place(game, 1, x, y);
  game.step();
  assert.equal(game.players.get(1)!.weapon, type);
});

test('speed makes you 40% faster, until it runs out', () => {
  const distance = (speed: number) => {
    const game = started('deathmatch', [1]);
    place(game, 1, 100, 60).speed = speed;
    for (let seq = 1; seq <= 120; seq++) { game.input(1, idle(seq, { mx: 1 })); game.step(); }
    return game.players.get(1)!.x - 100;
  };
  const normal = distance(0);
  assert.ok(Math.abs(distance(10) / normal - 1.4) < 0.01);
  assert.ok(distance(1) < normal * 1.25);
});

test('double dash gives a second dash, and you are safe throughout', () => {
  const dashes = (doubleDash: number) => {
    const game = started('deathmatch', [1]);
    const p = place(game, 1, 100, 60);
    p.doubleDash = doubleDash;
    // Three presses in quick succession.
    for (let seq = 1; seq <= 20; seq++) {
      game.input(1, idle(seq, { mx: 1, dash: seq % 5 === 1 && seq < 12 }));
      game.step();
      if (p.dashT > 0) assert.ok(p.safe > 0);
    }
    const count = game.snapshot().events.filter((e) => e.k === 'dash').length;
    return { count, x: p.x, waiting: p.dashCd > 0 && p.dashCd < DASH_COOLDOWN };
  };
  const one = dashes(0), two = dashes(10);
  assert.equal(one.count, 1);
  assert.equal(two.count, 2);
  assert.ok(two.x > one.x + 50 && two.waiting);
});

test('prediction matches the server with both movement bonuses under lag', () => {
  const game = started('deathmatch', [1]);
  Object.assign(place(game, 1, 100, 60), { speed: 2, doubleDash: 3 });
  const client = new Predictor();
  client.walls = game.walls;
  client.correct(0, game.moverOf(1).me);
  const up: Input[] = [];
  const track: { x: number; y: number }[] = [{ x: 0, y: 0 }];
  for (let i = 0; i < 240; i++) {
    up.push(client.step({ mx: Math.cos(i / 25), my: Math.sin(i / 25), dash: i % 60 < 2, fire: false, aim: 0 }));
    track.push(client.position(1, 0));
    if (up.length > 5) game.input(1, up.shift()!);
    game.step();
    const { ack } = game.moverOf(1), p = game.players.get(1)!;
    if (ack > 0) assert.ok(Math.hypot(track[ack].x - p.x, track[ack].y - p.y) < 1e-6, `input ${ack}`);
  }
});

test('chain lightning jumps to three more enemies at half damage, but not through walls or back', () => {
  const game = started('deathmatch', [1, 2, 3, 4, 5, 6]);
  place(game, 1, 100, 60).shock = 5;
  [2, 3, 4, 5].forEach((id, i) => place(game, id, 200 + i * 150, i % 2 ? 100 : 60));
  place(game, 6, 800, 60);
  game.input(1, idle(1, { fire: true }));
  run(game, 0.3);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((id) => game.players.get(id)!.hp), [5, 4, 4.5, 4.5, 4.5, 5]);
  assert.equal(game.snapshot().events.filter((e) => e.k === 'zap').length, 1);

  const walled = started('deathmatch', [1, 2, 3]);
  place(walled, 1, 500, 140).shock = 5;
  place(walled, 2, 600, 140);
  place(walled, 3, 720, 140); // the post at 640-680 is in between
  walled.input(1, idle(1, { fire: true }));
  run(walled, 0.3);
  assert.equal(walled.players.get(2)!.hp, 4);
  assert.equal(walled.players.get(3)!.hp, 5);
});

test('chain lightning spares co-op teammates and credits robot kills', () => {
  const game = started('coop', [1, 2]);
  place(game, 1, 100, 60).shock = 5;
  place(game, 2, 250, 100);
  arm(game, 1, 'sniper');
  for (const x of [200, 300, 400]) { game.spawnEnemy('grunt', { x, y: 60 }); }
  for (const e of game.enemies) Object.assign(e, { spawn: 0, hp: 1 });
  game.input(1, idle(1, { fire: true }));
  run(game, 0.1);
  assert.equal(game.players.get(1)!.score, 3);
  assert.equal(game.players.get(2)!.hp, 5);
});

test('vampire gives 1 health per kill, up to the maximum', () => {
  for (const [hp, expected] of [[2, 3], [4.5, 5]]) {
    const game = started('deathmatch', [1, 2]);
    Object.assign(place(game, 1, 300, 100), { hp, vampire: 5 });
    place(game, 2, 350, 100).hp = 1;
    game.input(1, idle(1, { fire: true }));
    run(game, 0.2);
    assert.equal(game.players.get(2)!.alive, false);
    assert.equal(game.players.get(1)!.hp, expected);
  }
});

test('berserk raises damage dealt and taken by half', () => {
  for (const [who, expected] of [[1, 3.5], [2, 3.5], [0, 4]]) {
    const game = started('deathmatch', [1, 2]);
    place(game, 1, 300, 100);
    place(game, 2, 350, 100);
    if (who) game.players.get(who)!.berserk = 5;
    game.input(1, idle(1, { fire: true }));
    run(game, 0.2);
    assert.equal(game.players.get(2)!.hp, expected);
  }
});

test('a sniper shot also hits the enemy behind the first, but not a third', () => {
  const game = started('deathmatch', [1, 2, 3, 4]);
  arm(game, 1, 'sniper');
  [100, 200, 300, 400].forEach((x, i) => place(game, i + 1, x, 60));
  game.input(1, idle(1, { fire: true }));
  run(game, 0.5);
  assert.deepEqual([2, 3, 4].map((id) => game.players.get(id)!.hp), [2, 2, 5]);

  const coop = started('coop', [1]);
  arm(coop, 1, 'sniper');
  place(coop, 1, 100, 60);
  // The boss survives, so this also checks that one shot hurts it only once.
  coop.spawnEnemy('boss', { x: 250, y: 90 });
  coop.spawnEnemy('splitter', { x: 400, y: 60 });
  for (const e of coop.enemies) e.spawn = 0;
  const [boss, splitter] = coop.enemies;
  coop.input(1, idle(1, { fire: true }));
  run(coop, 0.3);
  assert.equal(boss.hp, boss.maxHp - 3);
  assert.equal(splitter.hp, 0);
});

test('a sniper shot can go through an enemy and a wall', () => {
  const game = started('deathmatch', [1, 2, 3]);
  arm(game, 1, 'sniper');
  place(game, 1, 480, 140);
  place(game, 2, 580, 140);
  place(game, 3, 760, 140); // behind the post at 640-680
  game.input(1, idle(1, { fire: true }));
  run(game, 0.5);
  assert.deepEqual([2, 3].map((id) => game.players.get(id)!.hp), [2, 2]);
});

/** Hands a player the robot allies, ready to fight. */
function giveAllies(game: Game, id: number) {
  const p = game.players.get(id)!;
  game.powers = [{ id: 999, type: 'allies', x: p.x, y: p.y }];
  game.step();
  const allies = game.enemies.filter((e) => e.owner === id);
  for (const e of allies) e.spawn = 0;
  return allies;
}

test('robot allies appear in open space, last 20 seconds and leave with their player', () => {
  const game = started('deathmatch', [1, 2]);
  assert.equal(giveAllies(game, 1).length, 2);
  for (const e of game.enemies) assert.ok(!wallAt(e.x, e.y, e.r, game.walls));
  for (const e of game.enemies) e.hp = 1000;
  run(game, 19.5);
  assert.equal(game.enemies.length, 2);
  run(game, 1);
  assert.equal(game.enemies.length, 0);
  giveAllies(game, 1);
  game.removePlayer(1);
  assert.equal(game.enemies.length, 0);
});

test('allies hunt rivals, spare their owner and score without weapon bonuses', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 100, 60);
  place(game, 2, 1500, 60);
  Object.assign(game.players.get(1)!, { berserk: 60, shock: 60 });
  giveAllies(game, 1);
  let kill;
  for (let i = 0; i < 19 / DT && !kill; i++) {
    game.step();
    const { events } = game.snapshot();
    assert.ok(events.every((e) => e.k !== 'hit' || e.v === 2 && e.damage === 1));
    kill = events.find((e) => e.k === 'kill');
  }
  assert.ok(kill?.k === 'kill' && kill.ally && kill.by === 1);
  assert.equal(game.players.get(1)!.score, 1);
  assert.equal(game.players.get(1)!.hp, 5);
});

test('shots pass through your own allies, but rivals can destroy them for no points', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 300, 100);
  place(game, 2, 700, 100).shield = true;
  const [ally, other] = giveAllies(game, 1);
  game.enemies = [ally];
  other.hp = 0;
  const hold = () => Object.assign(ally, { x: 450, y: 100, hp: 1, cooldown: 9 });
  hold();
  game.input(1, idle(1, { fire: true }));
  for (let i = 0; i < 60; i++) { hold(); game.step(); }
  assert.equal(game.players.get(2)!.shield, false, 'flew on to the rival');
  hold();
  game.input(2, idle(1, { fire: true, aim: Math.PI }));
  for (let i = 0; i < 60 && game.enemies.length; i++) game.step();
  assert.equal(game.enemies.length, 0);
  assert.equal(game.players.get(2)!.score, 0);
});

test('in co-op, allies fight wild robots, spare teammates and never hold up a wave', () => {
  const game = started('coop', [1, 2]);
  place(game, 1, 100, 60);
  place(game, 2, 200, 60);
  Object.assign(game, { wave: 1, spawnQueue: [] });
  game.spawnEnemy('grunt', { x: 1400, y: 820 });
  const wild = game.enemies[0];
  Object.assign(wild, { spawn: 0, speed: 0 });
  const allies = giveAllies(game, 1);
  for (const p of game.players.values()) Object.assign(p, { safe: 0 });
  for (let i = 0; i < 15 / DT && wild.hp > 0; i++) game.step();
  assert.ok(wild.hp <= 0, 'allies cleared it');
  assert.equal(game.players.get(1)!.score, 1);
  assert.deepEqual([game.players.get(1)!.hp, game.players.get(2)!.hp], [5, 5]);
  assert.ok(allies.some((e) => e.hp > 0));
  run(game, 3.2);
  assert.equal(game.wave, 2);
});

test('wild robots go for allies too', () => {
  const game = started('coop', [1]);
  place(game, 1, 100, 60);
  Object.assign(game, { wave: 1, spawnQueue: [] });
  game.spawnEnemy('grunt', { x: 1000, y: 820 });
  const wild = game.enemies[0];
  Object.assign(wild, { spawn: 0, hp: 1000 });
  const allies = giveAllies(game, 1);
  Object.assign(allies[0], { x: 900, y: 820 });
  run(game, 3);
  assert.ok(allies[0].hp < 4);
});

test('a co-op rocket hurts the shooter and wild robots, but no teammates or allies', () => {
  const game = started('coop', [1, 2]);
  Object.assign(game, { wave: 1, spawnQueue: [] });
  const allies = [...giveAllies(game, 1), ...giveAllies(game, 2)];
  assert.equal(allies.length, 4);
  allies.forEach((e, i) => Object.assign(e, { x: 80, y: 60 + i * 40, cooldown: 99, speed: 0 }));
  place(game, 1, 100, 100);
  place(game, 2, 130, 100);
  game.spawnEnemy('splitter', { x: 180, y: 100 });
  const wild = game.enemies.at(-1)!;
  Object.assign(wild, { spawn: 0, hp: 50, speed: 0, ram: 99 });
  for (const p of game.players.values()) Object.assign(p, { safe: 0, immune: 0, hp: 5 });
  arm(game, 1, 'rocket');
  game.input(1, idle(1, { fire: true }));
  let blast = false;
  for (let i = 0; i < 30 && !blast; i++) {
    game.step();
    blast = game.snapshot().events.some((e) => e.k === 'blast');
  }
  assert.ok(blast);
  assert.ok(game.players.get(1)!.hp < 5, 'shooter');
  assert.equal(game.players.get(2)!.hp, 5, 'teammate');
  assert.deepEqual(allies.map((e) => e.hp), [4, 4, 4, 4]);
  assert.ok(wild.hp <= 47, 'wild robot');
});

test('the bow shoots on release, and a longer draw hits harder and flies faster', () => {
  const shot = (seconds: number) => {
    const game = started('deathmatch', [1, 2]);
    place(game, 1, 300, 100);
    place(game, 2, 500, 100);
    arm(game, 1, 'bow');
    let seq = 0;
    for (let i = 0; i < Math.round(seconds / DT); i++) { game.input(1, idle(++seq, { fire: true })); game.step(); }
    assert.equal(game.bullets.length, 0, 'nothing flies while drawing');
    game.input(1, idle(++seq));
    game.step();
    assert.equal(game.bullets.length, 1);
    const speed = game.bullets[0].vx;
    for (let i = 0; i < 40; i++) { game.input(1, idle(++seq)); game.step(); }
    return { damage: 5 - game.players.get(2)!.hp, speed };
  };
  const [tap, half, full, held] = [0.02, 0.5, 0.85, 3].map(shot);
  assert.deepEqual([tap.damage, half.damage, full.damage, held.damage], [0.5, 2, 3, 3]);
  assert.ok(tap.speed < half.speed && half.speed < full.speed && full.speed === held.speed);
});

test('a drawn bow is lost with the weapon or on death', () => {
  const game = started('deathmatch', [1]);
  place(game, 1, 300, 100);
  arm(game, 1, 'bow').weaponLeft = 0.5;
  let seq = 0;
  for (let i = 0; i < 28; i++) { game.input(1, idle(++seq, { fire: true })); game.step(); }
  assert.ok(game.players.get(1)!.draw > 0.5);
  for (let i = 0; i < 10; i++) { game.input(1, idle(++seq)); if (i === 0) game.players.get(1)!.weaponLeft = 0; game.step(); }
  assert.equal(game.players.get(1)!.draw, 0);
  assert.equal(game.bullets.length, 0);
});

/** Player 2 fires at player 1, who has a katana and faces `aim`. */
function duel(weapon: WeaponType, swings: boolean, aim: number, mode: 'deathmatch' | 'coop' = 'deathmatch') {
  const game = started(mode, [1, 2]);
  place(game, 1, 200, 100);
  place(game, 2, 460, 100);
  arm(game, 1, 'katana');
  arm(game, 2, weapon);
  let reflects = 0;
  game.input(2, idle(1, { fire: true, aim: Math.PI }));
  for (let seq = 1; seq < 90; seq++) {
    const near = game.bullets.some((b) => b.owner === 2 && b.x < 290);
    game.input(1, idle(seq, { aim, fire: swings && near }));
    game.step();
    reflects += game.snapshot().events.filter((e) => e.k === 'reflect').length;
  }
  return { reflects, hp: [game.players.get(1)!.hp, game.players.get(2)!.hp] };
}

test('a katana swing sends shots back at the shooter, fast ones and rockets too', () => {
  assert.deepEqual(duel('pistol', true, 0), { reflects: 1, hp: [5, 4] });
  assert.deepEqual(duel('sniper', true, 0), { reflects: 1, hp: [5, 2] });
  assert.deepEqual(duel('rocket', true, 0), { reflects: 1, hp: [5, 2] });
});

test('a katana reflects only while swinging, and only in front', () => {
  assert.deepEqual(duel('pistol', false, 0), { reflects: 0, hp: [4, 5] });
  assert.deepEqual(duel('pistol', true, Math.PI), { reflects: 0, hp: [4, 5] });
  assert.equal(duel('pistol', true, 0, 'coop').reflects, 0, "a teammate's shot");
});

test('in co-op, a reflected robot shot hurts robots and does not bounce', () => {
  const game = started('coop', [1]);
  Object.assign(game, { wave: 1, spawnQueue: [] });
  place(game, 1, 200, 100);
  arm(game, 1, 'katana');
  game.spawnEnemy('gunner', { x: 460, y: 100 });
  const robot = game.enemies[0];
  let reflected;
  for (let seq = 1; seq < 200 && robot.hp === 2; seq++) {
    Object.assign(robot, { x: 460, y: 100, spawn: 0, cooldown: seq === 1 ? 0 : 9 });
    game.input(1, idle(seq, { fire: game.bullets.some((b) => b.owner === -1 && b.x < 290) }));
    game.step();
    reflected ??= game.bullets.find((b) => b.owner === 1);
  }
  assert.equal(robot.hp, 1);
  assert.equal(reflected?.bouncesLeft, 0);
  assert.equal(game.players.get(1)!.hp, 5);
});

test('a sniper shot damages every touching block it passes, even if the first one breaks', () => {
  const pair = [120, 160].map((x) => BRICKS.findIndex((b) => b.x === x && b.y === 320));
  for (const [before, after] of [[[5, 5], [2, 2]], [[2, 5], [0, 2]], [[2, 2], [0, 0]]]) {
    for (const [from, to, order] of [[80, 240, pair], [240, 80, [...pair].reverse()]] as const) {
      const game = started('deathmatch', [1, 2]);
      order.forEach((b, i) => { game.bricks[b].hp = before[i]; });
      place(game, 1, from, 340);
      place(game, 2, to, 340);
      arm(game, 1, 'sniper');
      game.input(1, idle(1, { fire: true, aim: from < to ? 0 : Math.PI }));
      run(game, 0.3);
      assert.deepEqual(order.map((b) => game.bricks[b].hp), after);
      assert.equal(game.players.get(2)!.hp, 2, 'and still reaches the player behind');
    }
  }
});

test('a sniper shot near a seam damages only the block it goes through', () => {
  const column = [280, 320, 360].map((y) => BRICKS.findIndex((b) => b.x === 280 && b.y === y));
  const game = started('deathmatch', [1]);
  place(game, 1, 230, 322);
  arm(game, 1, 'sniper');
  game.input(1, idle(1, { fire: true }));
  run(game, 0.05);
  assert.deepEqual(column.map((b) => game.bricks[b].hp), [5, 2, 5]);
});

test('a sniper shot hurts two enemies standing against each other, but not a third', () => {
  const game = started('coop', [1]);
  Object.assign(game, { wave: 1, spawnQueue: [] });
  place(game, 1, 200, 60);
  for (const x of [500, 532, 564]) game.spawnEnemy('grunt', { x, y: 60 });
  const robots = [...game.enemies];
  for (const e of robots) Object.assign(e, { spawn: 0, hp: 10, speed: 0 });
  arm(game, 1, 'sniper');
  game.input(1, idle(1, { fire: true }));
  run(game, 0.5);
  assert.deepEqual(robots.map((e) => e.hp), [7, 7, 10]);
});

const statsOf = (game: Game, id: number) => game.results().find((r) => r.id === id)!;

test('results count real damage, by weapon, without overkill', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 300, 100);
  place(game, 2, 400, 100);
  assert.equal(statsOf(game, 1).favoriteWeapon, null);
  game.input(1, idle(1, { fire: true }));
  run(game, 0.5);
  arm(game, 1, 'sniper');
  for (const seq of [2, 3]) { game.input(1, idle(seq, { fire: true })); run(game, 1.2); }
  const { dealt, taken, favoriteWeapon, score } = statsOf(game, 1);
  assert.deepEqual([dealt, taken, favoriteWeapon, score], [5, 0, 'sniper', 1]);
  assert.deepEqual([statsOf(game, 2).dealt, statsOf(game, 2).taken], [0, 5]);
});

test('results count pickups, without health, and the most common bonus', () => {
  const game = started('deathmatch', [1]);
  const p = place(game, 1, 300, 100);
  for (const type of ['speed', 'shield', 'shield', 'mp', 'katana', 'health'] as const) {
    p.hp = 3;
    game.powers = [{ id: 1, type, x: p.x, y: p.y }];
    game.step();
  }
  const { bonuses, weapons, favoriteBonus } = statsOf(game, 1);
  assert.deepEqual([bonuses, weapons, favoriteBonus], [3, 2, 'shield']);
});

test('own rockets only count as damage taken; allies and robots count as damage dealt', () => {
  const solo = started('deathmatch', [1]);
  place(solo, 1, 600, 150);
  arm(solo, 1, 'rocket');
  solo.input(1, idle(1, { fire: true }));
  run(solo, 0.5);
  assert.equal(statsOf(solo, 1).dealt, 0);
  assert.equal(statsOf(solo, 1).taken, 5 - solo.players.get(1)!.hp);
  assert.ok(statsOf(solo, 1).taken > 0);

  const coop = started('coop', [1]);
  Object.assign(coop, { wave: 1, spawnQueue: [] });
  place(coop, 1, 100, 60);
  coop.spawnEnemy('grunt', { x: 1400, y: 820 });
  Object.assign(coop.enemies[0], { spawn: 0, speed: 0 });
  giveAllies(coop, 1);
  for (let i = 0; i < 15 / DT && coop.players.get(1)!.score === 0; i++) coop.step();
  assert.deepEqual([statsOf(coop, 1).dealt, statsOf(coop, 1).favoriteWeapon], [2, null]);
});

test('a reflected shot counts for the katana', () => {
  const game = started('deathmatch', [1, 2]);
  place(game, 1, 200, 100);
  place(game, 2, 460, 100);
  arm(game, 1, 'katana');
  game.input(2, idle(1, { fire: true, aim: Math.PI }));
  for (let seq = 1; seq < 60; seq++) {
    game.input(1, idle(seq, { fire: game.bullets.some((b) => b.owner === 2 && b.x < 290) }));
    game.step();
  }
  assert.deepEqual([statsOf(game, 1).dealt, statsOf(game, 1).favoriteWeapon], [1, 'katana']);
});

test('a cleared co-op wave heals 2, and the fallen return with 2', () => {
  const game = started('coop', [1, 2, 3]);
  Object.assign(game, { wave: 1, spawnQueue: [] });
  [1, 4.5, 0].forEach((hp, i) => Object.assign(game.players.get(i + 1)!, { hp, alive: hp > 0 }));
  game.step();
  assert.deepEqual([1, 2, 3].map((id) => game.players.get(id)!.hp), [3, 5, 2]);
  run(game, 1);
  assert.deepEqual([1, 2, 3].map((id) => game.players.get(id)!.hp), [3, 5, 2], 'only once');
  game.removePlayer(1);
  game.addPlayer(1, true);
  assert.equal(game.players.get(1)!.hp, 2, 'switching out and back between waves does not heal');
});

test('deathmatch respawns still give full health', () => {
  const game = started('deathmatch', [1]);
  Object.assign(game.players.get(1)!, { alive: false, hp: 0, respawn: 0.1 });
  run(game, 0.2);
  assert.equal(game.players.get(1)!.hp, 5);
});

test('pickups from crates vanish after ten seconds, health stays', () => {
  const game = started('deathmatch', [1]);
  place(game, 1, 60, 840);
  run(game, 2.1);
  const [crate] = game.crates;
  (game as any).damageCrate(crate, 9);
  game.powers.push({ id: 99, type: 'health', x: 800, y: 260 });
  const lying = () => game.powers.some((u) => u.type === crate.type);
  run(game, 9.9);
  assert.ok(lying());
  run(game, 0.2);
  assert.ok(!lying());
  assert.ok(game.powers.some((u) => u.id === 99));
});

test('the courtyard follows its drawing', () => {
  const drawing = [
    '########################################',
    '#.S..................................S.#',
    '#......##%%%##............##%%%##......#',
    '#......#........................#......#',
    '#..%...%........................%...%..#',
    '#..%...%.....#..#..##..#..#.....%...%..#',
    '#..%.........%............%.........%..#',
    '#..%.........%............%.........%..#',
    '#..%...%.....##..##..##..##.....%...%..#',
    '#..%...%........................%...%..#',
    '#......#........................#......#',
    '#......##%%%##............##%%%##......#',
    '#.S..................................S.#',
    '########################################',
  ].map((l) => l.replaceAll('S', '.'));
  const { walls, bricks } = MAPS.courtyard;
  const at = (x: number, y: number) => {
    const point = [x * 40 + 20, y * 40 + 20, 1] as const;
    return wallAt(...point, bricks) ? '%' : wallAt(...point, walls) ? '#' : '.';
  };
  const rows = Array.from({ length: 22 }, (_, y) => Array.from({ length: 40 }, (_, x) => at(x, y)).join(''));
  // Rows of the arena that show each line of the drawing.
  assert.deepEqual([0, 1, 4, 5, 8, 9, 10, 11, 12, 13, 15, 17, 18, 21].map((y) => rows[y]), drawing);
});

/** A courtyard match, just as the laser switches on: the first strike comes from the top, the second from the bottom. */
function lasered(mode: 'deathmatch' | 'coop', ids: number[], strike = 0): { game: Game; x: () => number } {
  const game = started(mode, ids, MAPS.courtyard);
  Object.assign(game, { wave: 1, spawnQueue: [], time: 5.49 + strike * 5 });
  for (const id of ids) place(game, id, 60 + id * 30, 60);
  return { game, x: () => laserAt(MAPS.courtyard.laser!, game.time).x };
}

test('the laser sweeps within its range, rests at first, warns and switches on and off', () => {
  const laser = MAPS.courtyard.laser!;
  const seen: string[] = [];
  let last = laserAt(laser, 0);
  assert.equal(last.x, 800);
  for (let t = 0; t < 30; t += DT) {
    const now = laserAt(laser, t);
    assert.ok(now.x >= laser.from && now.x <= laser.to && Math.abs(now.x - last.x) < 3);
    if (now.state !== seen.at(-1)) seen.push(now.state);
    last = now;
  }
  assert.deepEqual(seen.slice(0, 5), ['off', 'warning', 'on', 'off', 'warning']);
  assert.deepEqual([4.6, 6, 8.1, 9.6, 11, 14.6, 16].map((t) => laserAt(laser, t).end), ['top', 'top', 'bottom', 'bottom', 'bottom', 'top', 'top']);
  assert.equal(laserAt(laser, 3).state, 'off', 'when the countdown ends');
  assert.ok(laserAt(laser, 3.5).x > 800, 'heads right first');
});

test('the laser deals 4 damage once per second, and nobody scores', () => {
  const { game, x } = lasered('deathmatch', [1, 2]);
  const stay = () => place(game, 1, x(), 100);
  for (let i = 0; i < 30; i++) { stay(); game.step(); }
  assert.equal(game.players.get(1)!.hp, 1);
  assert.equal(game.players.get(2)!.hp, 5, 'too far away');
  for (let i = 0; i < 45; i++) { stay(); game.step(); }
  assert.equal(game.players.get(1)!.alive, false);
  const kill = game.snapshot().events.find((e) => e.k === 'kill');
  assert.ok(kill?.k === 'kill' && kill.by === -2);
  assert.deepEqual([...game.players.values()].map((p) => p.score), [0, 0]);
});

test('the laser hurts nobody while off, on the classic map, or during a dash; shields block it', () => {
  const off = lasered('deathmatch', [1]);
  off.game.time = 3;
  for (let i = 0; i < 145; i++) { place(off.game, 1, off.x(), 100); off.game.step(); }
  assert.equal(off.game.players.get(1)!.hp, 5);

  const classic = started('deathmatch', [1]);
  place(classic, 1, 800, 100);
  run(classic, 12);
  assert.equal(classic.players.get(1)!.hp, 5);

  const shielded = lasered('deathmatch', [1]);
  shielded.game.players.get(1)!.shield = true;
  for (let i = 0; i < 50; i++) { place(shielded.game, 1, shielded.x(), 100); shielded.game.step(); }
  assert.deepEqual([shielded.game.players.get(1)!.shield, shielded.game.players.get(1)!.hp], [false, 5]);

  const dash = lasered('deathmatch', [1]);
  run(dash.game, 0.1);
  place(dash.game, 1, dash.x() - 60, 100);
  for (let seq = 1; seq < 12; seq++) { dash.game.input(1, idle(seq, { mx: 1, dash: seq === 1 })); dash.game.step(); }
  assert.ok(dash.game.players.get(1)!.x > dash.x() + 25, 'got across');
  assert.equal(dash.game.players.get(1)!.hp, 5);
});

test('the laser hurts robots too', () => {
  const { game, x } = lasered('coop', [1]);
  game.spawnEnemy('boss', { x: 800, y: 200 });
  const boss = game.enemies[0];
  Object.assign(boss, { spawn: 0, speed: 0, cooldown: 99 });
  for (let i = 0; i < 20; i++) { boss.x = x(); game.step(); }
  assert.equal(boss.hp, boss.maxHp - 4);
});

test('matches run on the courtyard in both modes', () => {
  for (const mode of ['deathmatch', 'coop'] as const) {
    const game = new Game(mode, [1, 2, 3], Math.random, MAPS.courtyard);
    for (let seq = 1; seq < 60 / DT && !game.over; seq++) {
      for (const id of [1, 2, 3]) game.input(id, idle(seq, { mx: Math.cos(seq / 50 + id), my: Math.sin(seq / 70 + id), fire: true, aim: seq / 40 + id }));
      game.step();
      for (const e of [...game.players.values(), ...game.enemies]) assert.ok(e.x > 40 && e.x < 1560 && e.y > 40 && e.y < 840);
    }
  }
});

test('no spot in the reach of the laser stays safe for long, and each is struck from both ends', () => {
  const laser = MAPS.courtyard.laser!;
  for (let x = laser.from; x <= laser.to; x += 10) {
    let last = 3, longest = 0;
    const ends = { top: 0, bottom: 0 };
    for (let t = 3; t < 120; t += DT) {
      const now = laserAt(laser, t);
      if (now.state !== 'on' || Math.abs(now.x - x) > PLAYER_R) continue;
      longest = Math.max(longest, t - last);
      last = t;
      ends[now.end]++;
    }
    assert.ok(longest < 14, `${x}: ${longest}`);
    assert.ok(ends.top > 0 && ends.bottom > 0, `${x}: ${JSON.stringify(ends)}`);
  }
});

test('solid walls stop the laser and give cover on their far side', () => {
  const { walls } = MAPS.courtyard;
  for (const x of [660, 800, 940]) assert.deepEqual([beam(walls, x, 'top'), beam(walls, x, 'bottom')], [[40, 360], [400, 840]], 'upper row');
  for (const x of [700, 720, 860, 880]) assert.deepEqual([beam(walls, x, 'top'), beam(walls, x, 'bottom')], [[40, 480], [520, 840]], 'lower row');
  for (const x of [630, 970]) for (const end of ['top', 'bottom'] as const) assert.deepEqual(beam(walls, x, end), [40, 840], 'gaps');
  // Someone standing still for a whole strike.
  const stand = (strike: number, x: number, y: number) => {
    const { game } = lasered('deathmatch', [1], strike);
    for (let i = 0; i < 2.5 / DT; i++) { place(game, 1, x, y); game.step(); }
    return game.players.get(1)!.hp;
  };
  assert.equal(stand(0, 800, 440), 5, 'from the top: below an upper wall');
  assert.equal(stand(0, 800, 340), 1, 'from the top: above it');
  assert.equal(stand(0, 720, 440), 1, 'from the top: above a lower wall');
  assert.equal(stand(1, 880, 440), 5, 'from the bottom: above a lower wall');
  assert.equal(stand(1, 880, 540), 0, 'from the bottom: below it, hit twice as the beam turns around');
  assert.equal(stand(1, 800, 440), 1, 'from the bottom: below an upper wall');
});

test('the courtyard has two pickup spots per side, and the rest where the laser hits', () => {
  const { spots, laser, walls } = MAPS.courtyard;
  const inReach = spots.filter((s) => s.x >= laser!.from && s.x <= laser!.to && (['top', 'bottom'] as const).some((end) => {
    const [top, bottom] = beam(walls, s.x, end);
    return s.y > top && s.y < bottom;
  }));
  const sides = spots.filter((s) => !inReach.includes(s));
  assert.equal(inReach.length, 12);
  assert.deepEqual([sides.filter((s) => s.x < 800).length, sides.filter((s) => s.x > 800).length], [2, 2]);
});

test('the first column of the courtyard centre and the space beside it are out of the reach of the laser', () => {
  const { game } = lasered('deathmatch', [1, 2]);
  for (let i = 0; i < 24 / DT; i++) {
    place(game, 1, 580, 440); // right beside the bricks
    place(game, 2, 1020, 440);
    game.step();
  }
  assert.deepEqual([...game.players.values()].map((p) => p.stats.taken), [0, 0]);
});

test('the laser opens the crates it reaches, passes on, and their content runs out', () => {
  const { game } = lasered('deathmatch', [1]);
  const crate = (x: number, y: number) => {
    const c = { id: x * 1000 + y, x, y, rect: crateRect({ x, y }), hp: 2, type: 'speed' as const };
    game.crates.push(c);
    return c;
  };
  const first = crate(820, 140), behind = crate(820, 260), covered = crate(800, 440), side = crate(420, 300);
  Object.assign(game, { weaponTimer: 99, powerTimer: 99, healthTimer: 99 });
  run(game, 2.5); // one strike from the top
  assert.deepEqual(game.crates, [covered, side], 'not behind a solid wall or out of reach');
  assert.deepEqual(game.powers.map((p) => [p.x, p.y, p.type]).sort(), [[first.x, first.y, 'speed'], [behind.x, behind.y, 'speed']]);
  assert.ok(game.powers.every((p) => p.left! < 10 && p.left! > 7));
  run(game, 10);
  assert.equal(game.powers.some((p) => p.x === 820), false, 'vanished');
});

test('every crate in the middle of the courtyard is opened by the laser within 20 seconds', () => {
  const { spots } = MAPS.courtyard;
  const { game } = lasered('deathmatch', [1]);
  Object.assign(game, { weaponTimer: 99, powerTimer: 99, healthTimer: 99 });
  game.crates = spots.map((s, id) => ({ id, ...s, rect: crateRect(s), hp: 2, type: 'speed' }));
  run(game, 20);
  assert.deepEqual(game.crates.map((c) => c.x).sort((a, b) => a - b), [420, 420, 1180, 1180]);
});
