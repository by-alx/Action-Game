import { ARENA_H, ARENA_W, MAPS, crateRect, solidWalls, type MapId } from '../shared/arena.ts';
import { DT } from '../shared/physics.ts';
import {
  LASER, MAX_PLAYERS, ROBOT, ROOM_CODE, type ClientMsg, type GameEvent, type InputTuple, type Mode, type PlayerInfo, type PowerType, type ServerMsg, type WorldSnap,
} from '../shared/protocol.ts';
import { WEAPONS, type WeaponType } from '../shared/weapons.ts';
import { isMuted, shotSounds, sounds, toggleMute, unlockAudio } from './audio.ts';
import { listen, mouse, readControls, releaseAll } from './input.ts';
import { Interpolator, Predictor } from './netstate.ts';
import { PICKUP_LABEL } from './icons.ts';
import { fillOverview, pickupIcon } from './overview.ts';
import { COLORS, Renderer } from './render.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('game');
const nameInput = $<HTMLInputElement>('name');
const renderer = new Renderer(canvas);
const overview = $<HTMLDialogElement>('overview');

let ws: WebSocket | null = null;
let me = 0;
let room: Extract<ServerMsg, { t: 'room' }> | null = null;
let info = new Map<number, PlayerInfo>();
let world = new Interpolator();
let self = new Predictor();
let latest: WorldSnap | null = null;
let joined = false;
/** What you asked for last, so a reconnect restores it. */
let wantSpectate = false;
let spectating = false;
let confirmUntil = 0;
let waveShownUntil = 0;

const roomFromUrl = () => location.hash.slice(1).toUpperCase();
const send = (msg: ClientMsg) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };
const nameOf = (id: number) => (id === ROBOT ? 'A robot' : id === LASER ? 'The laser' : info.get(id)?.name ?? 'Someone');
const colorOf = (id: number) => COLORS[info.get(id)?.color ?? 6];

// --- connection ---

function connect(): void {
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws = socket;
  socket.onopen = () => send({ t: 'join', room: roomFromUrl(), name: nameInput.value, spectate: wantSpectate });
  socket.onmessage = (e) => receive(JSON.parse(e.data));
  socket.onclose = () => {
    room = null;
    latest = null;
    if (joined) {
      setBanner('Connection lost. Reconnecting…');
      setTimeout(connect, 1500);
    } else {
      if (!$('join-error').textContent) $('join-error').textContent = 'Could not reach the server. Try again.';
      setJoinDisabled(false);
    }
    showScreens();
  };
}

function receive(msg: ServerMsg): void {
  if (msg.t === 'snap') {
    if (room?.phase !== 'playing') return;
    if (msg.w.bricks.join() !== latest?.bricks.join() || msg.w.crates.join() !== latest?.crates.join()) {
      self.walls = solidWalls(MAPS[room.map], msg.w.bricks, msg.w.crates.map(([, x, y]) => crateRect({ x, y })));
    }
    latest = msg.w;
    world.push(msg.w, performance.now());
    self.correct(msg.ack, msg.me);
    msg.w.events.forEach(onEvent);
    updateHud(msg.w);
  } else if (msg.t === 'welcome') {
    me = msg.id;
    joined = true;
    history.replaceState(null, '', `#${msg.room}`);
    $<HTMLInputElement>('link').value = location.href;
    setBanner('');
  } else if (msg.t === 'error') {
    joined = false;
    $('join-error').textContent = msg.message;
    ws?.close();
  } else {
    if (msg.phase === 'playing' && room?.phase !== 'playing') {
      world = new Interpolator();
      self = new Predictor();
      latest = null;
      releaseAll();
      renderer.reset();
      $('feed').replaceChildren();
      overview.close(); // the match has started
      (document.activeElement as HTMLElement | null)?.blur();
    } else if (msg.phase !== 'playing') setBanner('');
    room = msg;
    renderer.map = MAPS[msg.map];
    info = new Map(msg.players.map((p) => [p.id, p]));
    const nowSpectating = info.get(me)?.spectator ?? false;
    if (nowSpectating !== spectating) {
      spectating = nowSpectating;
      confirmUntil = 0;
      releaseAll();
      // The server counts inputs from zero again for a returning player.
      const { walls } = self;
      self = new Predictor();
      self.walls = walls;
    }
    showScreens();
  }
}

function onEvent(e: GameEvent): void {
  renderer.effect(e, colorOf, me);
  if (e.k === 'fire') shotSounds[e.w]();
  else if (e.k !== 'hit' || e.damage >= 0.5) sounds[e.k]();
  if (e.k === 'wave') {
    waveShownUntil = performance.now() + 1800;
  } else if (e.k === 'kill') {
    const victim = nameOf(e.v);
    if (e.by === e.v) feed(`${victim} blew themselves up`);
    else feed(`${nameOf(e.by)}${e.ally ? '’s robot' : ''} got ${victim}${e.w && e.w !== 'pistol' ? ` (${WEAPONS[e.w].label})` : ''}${e.bounced ? ' off the wall' : ''}`);
  } else if (e.k === 'power') feed(`${nameOf(e.by)} picked up ${PICKUP_LABEL[e.type]}`);
}

// --- interface ---

function el(tag: string, text = '', className = ''): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function dot(id: number): HTMLElement {
  const node = el('span', '', 'dot');
  node.style.background = colorOf(id);
  return node;
}

function setText(id: string, text: string): void {
  if ($(id).textContent !== text) $(id).textContent = text;
}
const setBanner = (text: string) => setText('banner', text);

function feed(text: string): void {
  const item = el('li', text);
  $('feed').append(item);
  while ($('feed').children.length > 5) $('feed').firstElementChild!.remove();
  setTimeout(() => item.remove(), 4500);
}

function showScreens(): void {
  const phase = room?.phase;
  const playing = phase === 'playing';
  document.body.classList.toggle('playing', playing && !spectating);
  showSpectate();
  $('join').hidden = joined;
  $('hud').hidden = !playing;
  $('lobby').hidden = !room || playing;
  if (!room || playing) return;

  const host = room.host === me;
  $('setup').hidden = phase !== 'lobby';
  $('results').hidden = phase !== 'results';
  $('lobby').classList.toggle('results', phase === 'results');
  $('start').hidden = !host;
  $('start').textContent = phase === 'results' ? 'Play again' : 'Start';
  $('back').hidden = !host || phase !== 'results';
  const players = room.players.filter((p) => !p.spectator).length;
  $<HTMLButtonElement>('start').disabled = players === 0;
  $('waiting').hidden = host && players > 0;
  $('waiting').textContent = players === 0 ? 'Someone has to play. Join in to start.' : 'Waiting for the host to start.';

  $('members').replaceChildren(...room.players.map((p) => {
    const li = el('li');
    if (!p.spectator) li.append(dot(p.id));
    li.append(el('span', p.name));
    const tags = [p.id === me && 'you', p.id === room!.host && 'host', p.spectator && 'watching'].filter(Boolean).join(', ');
    if (tags) li.append(el('small', tags));
    return li;
  }));
  for (const id of ['modes', 'maps']) $<HTMLFieldSetElement>(id).disabled = !host;
  for (const radio of document.querySelectorAll<HTMLInputElement>('#maps input')) radio.checked = radio.value === room.map;
  for (const radio of document.querySelectorAll<HTMLInputElement>('#modes input')) radio.checked = radio.value === room.mode;
  if (phase === 'results') showResults();
}

/** A small plan of a map for the lobby. */
function drawPlan(plan: HTMLCanvasElement, id: MapId): void {
  const g = plan.getContext('2d')!;
  const { walls, bricks, laser } = MAPS[id];
  g.scale(plan.width / ARENA_W, plan.height / ARENA_H);
  g.fillStyle = '#1b1525';
  g.fillRect(0, 0, ARENA_W, ARENA_H);
  g.fillStyle = '#a08cc4';
  for (const w of walls) g.fillRect(w.x, w.y, w.w, w.h);
  g.fillStyle = '#6a5a8c';
  for (const b of bricks) g.fillRect(b.x, b.y, b.w, b.h);
  g.fillStyle = '#ff5570';
  if (laser) g.fillRect((laser.from + laser.to) / 2 - 12, 0, 24, ARENA_H);
}

function showSpectate(): void {
  const full = !!room && room.players.filter((p) => !p.spectator).length >= MAX_PLAYERS;
  for (const id of ['spectate', 'lobby-spectate']) {
    const button = $<HTMLButtonElement>(id);
    button.disabled = spectating && full;
    button.textContent = spectating ? (full ? 'Game is full' : 'Join in') : 'Watch instead';
  }
  if (confirmUntil) $('spectate').textContent = 'Lose points and watch?';
}

function setSpectate(on: boolean): void {
  wantSpectate = on;
  send({ t: 'spectate', on });
}

function setJoinDisabled(disabled: boolean): void {
  $<HTMLButtonElement>('join-button').disabled = disabled;
  $<HTMLButtonElement>('join-spectate').disabled = disabled;
}

function showResults(): void {
  const { results, mode, wave } = room!;
  const tie = results.length > 1 && results[0].score === results[1].score;
  $('results-title').textContent = mode === 'coop' ? `You reached wave ${wave}`
    : tie ? 'It’s a tie' : results[0] ? `${nameOf(results[0].id)} wins` : 'Round over';
  $('score-head').textContent = mode === 'coop' ? 'Score' : 'Kills';
  $('results-body').replaceChildren(...results.map((r) => {
    const tr = el('tr', '', r.id === me ? 'me' : '');
    const name = el('td');
    name.append(dot(r.id), nameOf(r.id));
    const numbers = [r.score, r.deaths, Math.round(r.dealt * 10) / 10, Math.round(r.taken * 10) / 10, r.weapons, r.bonuses];
    tr.append(name, ...numbers.map((n) => el('td', String(n))), favorite(r.favoriteWeapon), favorite(r.favoriteBonus));
    return tr;
  }));
}

function favorite(type: WeaponType | PowerType | null): HTMLElement {
  const cell = el('td', '', 'favorite');
  if (!type) cell.textContent = 'None';
  else cell.append(pickupIcon(type), type === 'pistol' ? WEAPONS.pistol.label : PICKUP_LABEL[type]);
  return cell;
}

let scoresKey = '';
function updateHud(w: WorldSnap): void {
  const coop = room!.mode === 'coop';
  const left = Math.ceil(w.left);
  setText('clock', coop ? `Wave ${Math.max(1, w.wave)}` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);

  const sorted = [...w.players].sort((a, b) => b.score - a.score);
  const key = JSON.stringify(sorted.map((p) => [p.id, p.score, p.alive, nameOf(p.id)]));
  if (key !== scoresKey) {
    scoresKey = key;
    $('scores').replaceChildren(...sorted.map((p) => {
      const li = el('li', '', `${p.id === me ? 'me' : ''} ${p.alive ? '' : 'dead'}`);
      li.append(dot(p.id), el('span', nameOf(p.id)), el('b', String(p.score)));
      return li;
    }));
  }

  const mine = w.players.find((p) => p.id === me);
  const allies = Math.max(0, ...w.enemies.filter((e) => e[6] === me).map((e) => e[7]));
  const active = mine ? [
    mine.weapon !== 'pistol' && `${WEAPONS[mine.weapon].label} ${Math.ceil(mine.weaponLeft)}s${mine.weapon === 'bow' ? ' (hold, then release)' : ''}`,
    mine.shield && 'Shield',
    mine.triple > 0 && `Triple shot ${Math.ceil(mine.triple)}s`,
    mine.speed > 0 && `Speed ${Math.ceil(mine.speed)}s`,
    mine.doubleDash > 0 && `Double dash ${Math.ceil(mine.doubleDash)}s`,
    mine.shock > 0 && `Chain lightning ${Math.ceil(mine.shock)}s`,
    mine.vampire > 0 && `Vampire ${Math.ceil(mine.vampire)}s`,
    mine.berserk > 0 && `Berserk ${Math.ceil(mine.berserk)}s`,
    mine.bounce > 0 && `Bouncing shots ${Math.ceil(mine.bounce)}s`,
    allies > 0 && `Robot allies ${Math.ceil(allies)}s`,
  ].filter(Boolean) : [];
  setText('powers', spectating ? 'You’re watching' : active.join('  ·  '));
  if (confirmUntil && performance.now() > confirmUntil) { confirmUntil = 0; showSpectate(); }

  if (w.countdown > 0) setBanner(String(Math.ceil(w.countdown)));
  else if (mine && !mine.alive) setBanner(coop ? 'You’re down. Back next wave.' : `Back in ${Math.ceil(mine.respawn)}`);
  else if (performance.now() < waveShownUntil) setBanner(w.wave % 5 === 0 ? `Wave ${w.wave}: boss` : `Wave ${w.wave}`);
  else if (coop && w.wave > 0 && !w.enemies.some((e) => e[6] === ROBOT)) setBanner('Wave cleared');
  else setBanner('');
}

// --- main loop ---

let last = performance.now();
let owed = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  let view: WorldSnap | null = null;

  if (room?.phase === 'playing' && latest && spectating) view = world.sample(now);
  else if (room?.phase === 'playing' && latest) {
    const at = self.position(owed / DT, 0);
    const target = renderer.toArena(mouse.x, mouse.y);
    const aim = Math.atan2(target.y - at.y, target.x - at.x);
    owed += dt;
    const batch: InputTuple[] = [];
    for (; owed >= DT; owed -= DT) {
      const i = self.step({ ...readControls(), aim });
      batch.push([i.seq, i.mx, i.my, i.dash ? 1 : 0, i.fire ? 1 : 0, Math.round(aim * 1000) / 1000]);
    }
    if (batch.length > 0) send({ t: 'in', i: batch });

    view = world.sample(now);
    if (view) {
      const pos = self.position(owed / DT, dt);
      // Your own player comes from prediction, everyone else from the delayed snapshots.
      const mine = latest.players.find((p) => p.id === me);
      view = { ...view, players: view.players.filter((p) => p.id !== me) };
      if (mine) view.players.push({ ...mine, ...pos, aim, alive: mine.alive && self.alive });
    }
  }
  renderer.draw(view, info, me, self.dashCd, self.walls, dt);
}

// --- wiring ---

function showMute(): void { $('mute').textContent = isMuted() ? 'Sound off' : 'Sound on'; }

try { nameInput.value = localStorage.getItem('ricochet-name') ?? ''; } catch { /* storage blocked */ }
if (ROOM_CODE.test(roomFromUrl())) {
  $('join-button').textContent = 'Join game';
  $('join-spectate').hidden = false;
}
$('touch-note').hidden = !matchMedia('(hover: none) and (pointer: coarse)').matches;
showMute();
nameInput.focus();
listen(canvas, () => room?.phase === 'playing' && !spectating);

$('join').addEventListener('submit', (e) => {
  e.preventDefault();
  wantSpectate = e.submitter?.id === 'join-spectate';
  unlockAudio();
  try { localStorage.setItem('ricochet-name', nameInput.value); } catch { /* storage blocked */ }
  $('join-error').textContent = '';
  setJoinDisabled(true);
  connect();
});
$('copy').addEventListener('click', async () => {
  const link = $<HTMLInputElement>('link');
  link.select();
  try { await navigator.clipboard.writeText(link.value); } catch { document.execCommand('copy'); } // no clipboard API on plain http
  $('copy').textContent = 'Copied';
  setTimeout(() => { $('copy').textContent = 'Copy link'; }, 1500);
});
$('modes').addEventListener('change', (e) => send({ t: 'mode', mode: (e.target as HTMLInputElement).value as Mode }));
$('maps').addEventListener('change', (e) => send({ t: 'map', map: (e.target as HTMLInputElement).value as MapId }));
for (const plan of document.querySelectorAll<HTMLCanvasElement>('#maps canvas')) drawPlan(plan, plan.dataset.map as MapId);
$('start').addEventListener('click', () => send({ t: 'start' }));
$('back').addEventListener('click', () => send({ t: 'lobby' }));
$('mute').addEventListener('click', () => { toggleMute(); showMute(); $('mute').blur(); });
fillOverview($('overview-note'), $('overview-weapons'), $('overview-bonuses'), $('overview-health'));
for (const button of document.querySelectorAll('.open-overview')) button.addEventListener('click', () => overview.showModal());
overview.addEventListener('click', (e) => { if (e.target === overview) overview.close(); }); // outside the box
$('lobby-spectate').addEventListener('click', () => setSpectate(!spectating));
$('spectate').addEventListener('click', () => {
  $('spectate').blur(); // or the dash key would press it again
  if (spectating) setSpectate(false);
  else if (confirmUntil) setSpectate(true);
  else confirmUntil = performance.now() + 3000; // a stray shot at the edge shouldn't cost your points
  showSpectate();
});
addEventListener('hashchange', () => location.reload());
requestAnimationFrame(frame);
