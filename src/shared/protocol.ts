import type { Mover } from './physics.ts';
import type { WeaponType } from './weapons.ts';

export type Mode = 'deathmatch' | 'coop';
export type Phase = 'lobby' | 'playing' | 'results';
export type EnemyType = 'grunt' | 'gunner' | 'splitter' | 'boss';
export type PowerType = 'triple' | 'shield' | 'bounce' | 'speed' | 'doubleDash' | 'shock' | 'vampire' | 'berserk' | 'health';
export type PickupType = PowerType | Exclude<WeaponType, 'pistol'>;

export const MAX_PLAYERS = 8;
export const MAX_SPECTATORS = 8;
export const ROOM_CODE = /^[A-Z0-9]{4,8}$/;
export const NAME_MAX = 14;

/** Id used for anything fired by robots. */
export const ROBOT = -1;

export type GameEvent =
  | { k: 'fire'; x: number; y: number; by: number; w: WeaponType; aim: number }
  | { k: 'bounce'; x: number; y: number }
  | { k: 'hit'; x: number; y: number; v: number; damage: number }
  | { k: 'blast'; x: number; y: number }
  /** Lightning from one point to the next. */
  | { k: 'zap'; path: [number, number][] }
  | { k: 'heal'; x: number; y: number }
  | { k: 'block'; x: number; y: number }
  | { k: 'dash'; x: number; y: number; by: number }
  | { k: 'kill'; x: number; y: number; v: number; by: number; bounced: boolean; w: WeaponType | null }
  | { k: 'boom'; x: number; y: number; type: EnemyType }
  | { k: 'power'; x: number; y: number; by: number; type: PickupType }
  | { k: 'break'; x: number; y: number; crate: boolean }
  | { k: 'wave'; n: number };

export interface PlayerSnap {
  id: number; x: number; y: number; aim: number; hp: number; maxHp: number; alive: boolean;
  safe: boolean; shield: boolean; triple: number; bounce: number; speed: number; doubleDash: number;
  shock: number; vampire: number; berserk: number; score: number; respawn: number;
  weapon: WeaponType; weaponLeft: number;
}
/** [id, x, y, owner id, index in WEAPON_TYPES] */
export type BulletSnap = [number, number, number, number, number];
/** [id, type, x, y, health 0..1, 1 while still materialising] */
export type EnemySnap = [number, EnemyType, number, number, number, 0 | 1];
/** [id, type, x, y] */
export type PowerSnap = [number, PickupType, number, number];

/** [id, x, y, health]. What's inside stays secret until it breaks. */
export type CrateSnap = [number, number, number, number];

export interface WorldSnap {
  time: number;
  countdown: number;
  /** Seconds left (deathmatch only). */
  left: number;
  wave: number;
  players: PlayerSnap[];
  bullets: BulletSnap[];
  enemies: EnemySnap[];
  powers: PowerSnap[];
  /** Health of each brick wall, in the order of BRICKS. */
  bricks: number[];
  crates: CrateSnap[];
  events: GameEvent[];
}

export interface PlayerInfo { id: number; name: string; color: number; spectator: boolean }
export interface Result { id: number; score: number; deaths: number }

/** Inputs travel as [seq, mx, my, dash, fire, aim]. */
export type InputTuple = [number, number, number, 0 | 1, 0 | 1, number];

export type ClientMsg =
  | { t: 'join'; room: string; name: string; spectate: boolean }
  | { t: 'spectate'; on: boolean }
  | { t: 'in'; i: InputTuple[] }
  | { t: 'mode'; mode: Mode }
  | { t: 'start' }
  | { t: 'lobby' };

export type ServerMsg =
  | { t: 'welcome'; id: number; room: string }
  | { t: 'room'; phase: Phase; mode: Mode; host: number; players: PlayerInfo[]; results: Result[]; wave: number }
  | { t: 'error'; message: string }
  | { t: 'snap'; w: WorldSnap; ack: number; me: Mover | null };
