import type { WebSocket } from 'ws';
import { MAPS, type MapId } from '../shared/arena.ts';
import { MAX_PLAYERS, MAX_SPECTATORS, type ClientMsg, type InputTuple, type Mode, type Phase, type Result, type ServerMsg } from '../shared/protocol.ts';
import { Game } from './game.ts';

interface Client { id: number; name: string; color: number; spectator: boolean; ws: WebSocket }

const RESULTS_TICKS = 30 * 60;
const MAX_BUFFERED = 256 * 1024;

/** A link-joinable room: its members, the lobby and the current match. */
export class Room {
  readonly code: string;
  private readonly clients = new Map<number, Client>();
  private phase: Phase = 'lobby';
  private mode: Mode = 'deathmatch';
  private map: MapId = 'classic';
  private host = 0;
  private game: Game | null = null;
  private results: Result[] = [];
  private wave = 0;
  private resultsLeft = 0;
  private ticks = 0;

  constructor(code: string) { this.code = code; }

  private get playing(): Client[] { return [...this.clients.values()].filter((c) => !c.spectator); }

  hasSpace(spectator: boolean): boolean {
    const players = this.playing.length;
    return spectator ? this.clients.size - players < MAX_SPECTATORS : players < MAX_PLAYERS;
  }

  get empty() { return this.clients.size === 0; }

  add(id: number, name: string, spectator: boolean, ws: WebSocket): void {
    this.clients.set(id, { id, name, color: spectator ? 0 : this.freeColor(), spectator, ws });
    if (this.clients.size === 1) this.host = id;
    if (this.phase === 'playing' && !spectator) this.game?.addPlayer(id);
    send(ws, { t: 'welcome', id, room: this.code });
    this.broadcastRoom();
  }

  remove(id: number): void {
    this.clients.delete(id);
    this.game?.removePlayer(id);
    if (this.host === id) this.host = this.clients.keys().next().value ?? 0;
    this.stopIfDeserted();
    this.broadcastRoom();
  }

  /** Leaving the match this way drops the player's points; coming back starts from zero. */
  private spectate(id: number, on: boolean): void {
    const client = this.clients.get(id);
    if (!client || client.spectator === on || !this.hasSpace(on)) return;
    if (!on && this.playing.some((c) => c.color === client.color)) client.color = this.freeColor();
    client.spectator = on;
    if (on) this.game?.removePlayer(id);
    else this.game?.addPlayer(id, true);
    this.stopIfDeserted();
    this.broadcastRoom();
  }

  private freeColor(): number {
    const used = new Set(this.playing.map((c) => c.color));
    let color = 0;
    while (used.has(color)) color++;
    return color;
  }

  /** A match nobody plays any more would never end by itself. */
  private stopIfDeserted(): void {
    if (!this.game || this.game.players.size > 0) return;
    this.game = null;
    this.phase = 'lobby';
  }

  handle(id: number, msg: ClientMsg): void {
    if (msg.t === 'in') {
      if (!Array.isArray(msg.i)) return;
      for (const raw of msg.i.slice(0, 30)) this.input(id, raw);
      return;
    }
    if (msg.t === 'spectate') { this.spectate(id, msg.on === true); return; }
    if (id !== this.host) return;
    if (msg.t === 'mode' && this.phase === 'lobby' && (msg.mode === 'coop' || msg.mode === 'deathmatch')) {
      this.mode = msg.mode;
      this.broadcastRoom();
    } else if (msg.t === 'map' && this.phase === 'lobby' && Object.hasOwn(MAPS, msg.map)) {
      this.map = msg.map;
      this.broadcastRoom();
    } else if (msg.t === 'start' && this.phase !== 'playing' && this.playing.length > 0) {
      this.game = new Game(this.mode, this.playing.map((c) => c.id), Math.random, MAPS[this.map]);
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
    const players = [...this.clients.values()].map(({ id, name, color, spectator }) => ({ id, name, color, spectator }));
    for (const c of this.clients.values()) {
      send(c.ws, { t: 'room', phase: this.phase, mode: this.mode, map: this.map, host: this.host, players, results: this.results, wave: this.wave });
    }
  }
}

export function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

const clamp = (n: number) => Math.max(-1, Math.min(1, n));
