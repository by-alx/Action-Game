import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WebSocket } from 'ws';
import type { ServerMsg } from '../src/shared/protocol.ts';
import { Room } from '../src/server/room.ts';

class Client {
  readonly OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  got: ServerMsg[] = [];
  send(data: string) { this.got.push(JSON.parse(data)); }
  last<T extends ServerMsg['t']>(t: T) { return this.got.filter((m) => m.t === t).at(-1) as Extract<ServerMsg, { t: T }>; }
}

function setup(mode: 'deathmatch' | 'coop', roles: ('play' | 'watch')[]) {
  const room = new Room('TEST');
  const clients = roles.map((role, i) => {
    const c = new Client();
    room.add(i + 1, `P${i + 1}`, role === 'watch', c as unknown as WebSocket);
    return c;
  });
  room.handle(1, { t: 'mode', mode });
  room.handle(1, { t: 'start' });
  return { room, clients, run: (seconds: number) => { for (let i = 0; i < seconds * 60; i++) room.tick(); } };
}
const ids = (c: Client) => c.last('snap').w.players.map((p) => p.id);

test('a spectator sees the match without being in it', () => {
  const { clients: [, , watcher], run } = setup('deathmatch', ['play', 'play', 'watch']);
  run(4);
  assert.deepEqual(ids(watcher), [1, 2]);
  assert.equal(watcher.last('snap').me, null);
});

test('switching out and back resets points and respawns after a delay', () => {
  const { room, clients: [a], run } = setup('deathmatch', ['play', 'play']);
  run(4);
  (room as any).game.players.get(1).score = 5;
  room.handle(1, { t: 'spectate', on: true });
  run(0.1);
  assert.deepEqual(ids(a), [2]);
  room.handle(1, { t: 'spectate', on: false });
  run(0.1);
  const me = () => a.last('snap').w.players.find((p) => p.id === 1)!;
  assert.deepEqual([me().score, me().alive], [0, false]);
  run(2.1);
  assert.equal(me().alive, true);
});

test('in co-op, switching out and back during a wave is not a free revive', () => {
  const { room, clients: [a], run } = setup('coop', ['play', 'play']);
  run(4);
  room.handle(2, { t: 'spectate', on: true });
  room.handle(2, { t: 'spectate', on: false });
  run(3);
  assert.equal(a.last('snap').w.players.find((p) => p.id === 2)!.alive, false);
});

test('a match without players returns to the lobby and cannot start there', () => {
  const { room, clients: [a], run } = setup('coop', ['play', 'watch']);
  run(4);
  room.handle(1, { t: 'spectate', on: true });
  assert.equal(a.last('room').phase, 'lobby');
  room.handle(1, { t: 'start' });
  assert.equal(a.last('room').phase, 'lobby');
  room.handle(2, { t: 'spectate', on: false });
  room.handle(1, { t: 'start' });
  assert.equal(a.last('room').phase, 'playing', 'a watching host can start');
});

test('players and spectators have separate limits, and players keep distinct colours', () => {
  const { room, clients: [a] } = setup('deathmatch', [...Array(8).fill('play'), 'watch']);
  assert.equal(room.hasSpace(false), false);
  assert.equal(room.hasSpace(true), true);
  room.handle(9, { t: 'spectate', on: false });
  assert.equal(a.last('room').players.filter((p) => !p.spectator).length, 8, 'no ninth player');
  room.handle(3, { t: 'spectate', on: true });
  room.handle(9, { t: 'spectate', on: false });
  const colors = a.last('room').players.filter((p) => !p.spectator).map((p) => p.color);
  assert.deepEqual([...colors].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('only the host picks the map, only in the lobby, and only a known one', () => {
  const room = new Room('TEST');
  const clients = [1, 2].map((id) => { const c = new Client(); room.add(id, `P${id}`, false, c as unknown as WebSocket); return c; });
  const map = () => clients[0].last('room').map;
  room.handle(2, { t: 'map', map: 'courtyard' });
  assert.equal(map(), 'classic');
  room.handle(1, { t: 'map', map: 'toString' as never });
  assert.equal(map(), 'classic');
  room.handle(1, { t: 'map', map: 'courtyard' });
  assert.equal(map(), 'courtyard');
  room.handle(1, { t: 'start' });
  assert.equal((room as any).game.map.name, 'Courtyard');
  room.handle(1, { t: 'map', map: 'classic' });
  assert.equal(map(), 'courtyard');
});
