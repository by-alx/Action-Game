import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { DT } from '../shared/physics.ts';
import { NAME_MAX, ROOM_CODE, type ClientMsg } from '../shared/protocol.ts';
import { Room, send } from './room.ts';

const PORT = Number(process.env.PORT) || 3000;
const MAX_ROOMS = 200;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no easily confused characters

const file = (name: string, type: string) =>
  ({ type, body: readFileSync(new URL(`./public/${name}`, import.meta.url)) });
const FILES: Record<string, { type: string; body: Buffer }> = {
  '/': file('index.html', 'text/html; charset=utf-8'),
  '/style.css': file('style.css', 'text/css; charset=utf-8'),
  '/app.js': file('app.js', 'text/javascript; charset=utf-8'),
  '/icon.svg': file('icon.svg', 'image/svg+xml'),
};

const http = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/healthz') { res.end('ok'); return; }
  const f = Object.hasOwn(FILES, path) ? FILES[path] : undefined;
  if (!f) { res.writeHead(404).end('Not found'); return; }
  res.writeHead(200, { 'content-type': f.type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }).end(f.body);
});

const rooms = new Map<string, Room>();
let nextPlayerId = 1;

function newCode(): string {
  let code: string;
  do code = Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  while (rooms.has(code));
  return code;
}

function join(ws: WebSocket, msg: { room?: unknown; name?: unknown; spectate?: unknown }): { id: number; room: Room } | null {
  const wanted = typeof msg.room === 'string' ? msg.room.toUpperCase() : '';
  const code = ROOM_CODE.test(wanted) ? wanted : newCode();
  let room = rooms.get(code);
  const spectate = msg.spectate === true;
  if (room && !room.hasSpace(spectate)) {
    const message = spectate ? 'This room has no space for more spectators.'
      : room.hasSpace(true) ? 'This room already has 8 players. You can still watch.' : 'This room is full.';
    send(ws, { t: 'error', message });
    return null;
  }
  if (!room) {
    // An unknown code opens a new room, so an old link still works after everyone left.
    if (rooms.size >= MAX_ROOMS) { send(ws, { t: 'error', message: 'The server is full. Try again later.' }); return null; }
    room = new Room(code);
    rooms.set(code, room);
  }
  const name = (typeof msg.name === 'string' ? msg.name : '').replace(/[\p{C}\s]+/gu, ' ').trim();
  const id = nextPlayerId++;
  room.add(id, [...name].slice(0, NAME_MAX).join('') || `Player ${id}`, spectate, ws);
  return { id, room };
}

const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 8 * 1024 });
const responsive = new WeakSet<WebSocket>();

wss.on('connection', (ws) => {
  let seat: { id: number; room: Room } | null = null;
  responsive.add(ws);
  ws.on('pong', () => responsive.add(ws));
  ws.on('error', () => ws.terminate());
  ws.on('message', (data) => {
    let msg: ClientMsg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (seat) seat.room.handle(seat.id, msg);
    else if (msg.t === 'join') seat = join(ws, msg);
  });
  ws.on('close', () => {
    if (!seat) return;
    seat.room.remove(seat.id);
    if (seat.room.empty) rooms.delete(seat.room.code);
  });
});

// Drop connections that vanished without closing.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!responsive.has(ws)) { ws.terminate(); continue; }
    responsive.delete(ws);
    ws.ping();
  }
}, 10_000);

// Fixed-step loop: timers drift, so run as many ticks as real time calls for.
let last = performance.now();
let owed = 0;
setInterval(() => {
  const now = performance.now();
  owed = Math.min(owed + (now - last) / 1000, 0.25);
  last = now;
  for (; owed >= DT; owed -= DT) for (const room of rooms.values()) room.tick();
}, 5);

http.listen(PORT, () => console.log(`Ricochet is running on http://localhost:${PORT}`));

// Hosts send SIGTERM before replacing the process. Closing the sockets makes clients reconnect.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    for (const ws of wss.clients) ws.close(1012, 'Server restarting');
    http.close();
    setTimeout(() => process.exit(0), 500);
  });
}
