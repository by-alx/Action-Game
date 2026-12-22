import type { WebSocket } from 'ws';
import { MAX_PLAYERS, type ClientMsg, type InputTuple, type Mode, type Phase, type Result, type ServerMsg } from '../shared/protocol.ts';
import { Game } from './game.ts';

interface Client { id: number; name: string; color: number; ws: WebSocket }

const RESULTS_TICKS = 15 * 60;
const MAX_BUFFERED = 256 * 1024;

/** A link-joinable room: its members, the lobby and the current match. */
export class Room {
  readonly code: string;
  private readonly clients = new Map<number, Client>();
  private phase: Phase = 'lobby';
  private mode: Mode = 'deathmatch';
  private host = 0;
  private game: Game | null = null;
  private results: Result[] = [];
  private wave = 0;
  private resultsLeft = 0;
  private ticks = 0;

  constructor(code: string) { this.code = code; }

  get full() { return this.clients.size >= MAX_PLAYERS; }
  get empty() { return this.clients.size === 0; }

  add(id: number, name: string, ws: WebSocket): void {
    const used = new Set([...this.clients.values()].map((c) => c.color));
    let color = 0;
    while (used.has(color)) color++;
    this.clients.set(id, { id, name, color, ws });
    if (this.clients.size === 1) this.host = id;
    if (this.phase === 'playing') this.game?.addPlayer(id);
    send(ws, { t: 'welcome', id, room: this.code });
    this.broadcastRoom();
  }

  remove(id: number): void {
    this.clients.delete(id);
    this.game?.removePlayer(id);
    if (this.host === id) this.host = this.clients.keys().next().value ?? 0;
    this.broadcastRoom();
  }

  handle(id: number, msg: ClientMsg): void {
    if (msg.t === 'in') {
      if (!Array.isArray(msg.i)) return;
      for (const raw of msg.i.slice(0, 30)) this.input(id, raw);
      return;
    }
    if (id !== this.host) return;
    if (msg.t === 'mode' && this.phase === 'lobby' && (msg.mode === 'coop' || msg.mode === 'deathmatch')) {
      this.mode = msg.mode;
      this.broadcastRoom();
    } else if (msg.t === 'start' && this.phase !== 'playing') {
      this.game = new Game(this.mode, [...this.clients.keys()]);
      this.phase = 'playing';
      this.broadcastRoom();
    } else if (msg.t === 'lobby' && this.phase === 'results') this.toLobby();
  }

  tick(): void {
    if (this.phase === 'results' && --this.resultsLeft <= 0) this.toLobby();
    if (this.phase !== 'playing' || !this.game) return;
    this.game.step();
    if (++this.ticks % 2 === 0 || this.game.over) this.broadcastSnapshot(this.game);
    if (this.game.over) {
      this.results = this.game.results();
      this.wave = this.game.wave;
      this.game = null;
      this.phase = 'results';
      this.resultsLeft = RESULTS_TICKS;
      this.broadcastRoom();
    }
  }

  private toLobby(): void {
    this.phase = 'lobby';
    this.broadcastRoom();
  }

  private input(id: number, raw: InputTuple): void {
    if (!Array.isArray(raw) || raw.length !== 6 || !raw.every((n) => Number.isFinite(n))) return;
    const [seq, mx, my, dash, fire, aim] = raw;
    this.game?.input(id, { seq, mx: clamp(mx), my: clamp(my), dash: dash === 1, fire: fire === 1, aim });
  }

  private broadcastSnapshot(game: Game): void {
    const world = JSON.stringify(game.snapshot());
    for (const c of this.clients.values()) {
      if (c.ws.readyState !== c.ws.OPEN || c.ws.bufferedAmount > MAX_BUFFERED) continue;
      const { ack, me } = game.moverOf(c.id);
      c.ws.send(`{"t":"snap","w":${world},"ack":${ack},"me":${JSON.stringify(me)}}`);
    }
  }

  private broadcastRoom(): void {
    const players = [...this.clients.values()].map(({ id, name, color }) => ({ id, name, color }));
    for (const c of this.clients.values()) {
      send(c.ws, { t: 'room', phase: this.phase, mode: this.mode, host: this.host, players, results: this.results, wave: this.wave });
    }
  }
}

export function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

const clamp = (n: number) => Math.max(-1, Math.min(1, n));
