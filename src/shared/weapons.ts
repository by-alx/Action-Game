export type WeaponType = 'pistol' | 'mp' | 'sniper' | 'bow' | 'rocket' | 'flame' | 'katana';

export interface Weapon {
  label: string;
  /** Seconds between shots. */
  cooldown: number;
  damage: number;
  /** Projectile speed and lifetime; the katana has none. */
  speed: number;
  life: number;
  /** Random aim error in radians, to either side. */
  spread: number;
  /** Walls a shot passes through before one stops it. */
  pierce: number;
  /** Enemies a shot passes through, hurting each, before one stops it. */
  pierceEnemies: number;
  /** Whether the bouncing shots power-up applies. */
  bounces: boolean;
  /** Angle between the shots of a triple shot, in radians. */
  fan: number;
}

export const WEAPONS: Record<WeaponType, Weapon> = {
  pistol: { label: 'Pistol', cooldown: 0.45, damage: 1, speed: 560, life: 6, spread: 0, pierce: 0, pierceEnemies: 0, bounces: true, fan: 0.16 },
  mp: { label: 'MP', cooldown: 0.11, damage: 0.5, speed: 620, life: 6, spread: 0.08, pierce: 0, pierceEnemies: 0, bounces: true, fan: 0.16 },
  sniper: { label: 'Sniper rifle', cooldown: 1.1, damage: 3, speed: 1500, life: 3, spread: 0, pierce: 1, pierceEnemies: 1, bounces: true, fan: 0.16 },
  bow: { label: 'Bow', cooldown: 0.3, damage: 3, speed: 1050, life: 4, spread: 0, pierce: 0, pierceEnemies: 0, bounces: true, fan: 0.16 }, // fully drawn
  rocket: { label: 'Rocket launcher', cooldown: 1.2, damage: 3, speed: 420, life: 6, spread: 0, pierce: 0, pierceEnemies: 0, bounces: false, fan: 0.2 },
  flame: { label: 'Flamethrower', cooldown: 0.05, damage: 0.25, speed: 400, life: 0.45, spread: 0.2, pierce: 0, pierceEnemies: 0, bounces: false, fan: 0.35 },
  katana: { label: 'Katana', cooldown: 0.4, damage: 2, speed: 0, life: 0, spread: 0, pierce: 0, pierceEnemies: 0, bounces: false, fan: 0 },
};

/** Also gives each weapon its number on the wire. */
export const WEAPON_TYPES = Object.keys(WEAPONS) as WeaponType[];
export const WEAPON_PICKUPS = WEAPON_TYPES.filter((w) => w !== 'pistol');
/** A picked-up weapon starts with this much time, and can never hold more. */
export const WEAPON_SECONDS = 12;
/** Kills with it give time back. */
export const PLAYER_KILL_SECONDS = 5;
export const ROBOT_KILL_SECONDS = 2;

/** Seconds to draw the bow fully. */
export const BOW_DRAW_SECONDS = 0.8;
export const BOW_MIN_DAMAGE = 0.5;
const BOW_MIN_SPEED = 450;
/** What an arrow does after drawing this far, from 0 to 1. Damage goes in half steps, like the health bars. */
export const arrow = (draw: number) => ({
  damage: Math.round((BOW_MIN_DAMAGE + (WEAPONS.bow.damage - BOW_MIN_DAMAGE) * draw) * 2) / 2,
  speed: BOW_MIN_SPEED + (WEAPONS.bow.speed - BOW_MIN_SPEED) * draw,
});

export const BLAST_RADIUS = 110;
export const FLAME_R = 13;
export const KATANA_REACH = 85;
/** Half the width of a swing, in radians. */
export const KATANA_ARC = 1.1;
/** How long a swing sends shots back. */
export const REFLECT_SECONDS = 0.12;
