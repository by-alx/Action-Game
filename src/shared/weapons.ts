export type WeaponType = 'pistol' | 'mp' | 'sniper' | 'rocket' | 'flame' | 'katana';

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
  /** Whether the triple shot and bouncing shots power-ups apply. */
  boostable: boolean;
}

export const WEAPONS: Record<WeaponType, Weapon> = {
  pistol: { label: 'Pistol', cooldown: 0.45, damage: 1, speed: 560, life: 6, spread: 0, pierce: 0, boostable: true },
  mp: { label: 'MP', cooldown: 0.11, damage: 0.5, speed: 620, life: 6, spread: 0.08, pierce: 0, boostable: true },
  sniper: { label: 'Sniper rifle', cooldown: 1.1, damage: 3, speed: 1500, life: 3, spread: 0, pierce: 1, boostable: true },
  rocket: { label: 'Rocket launcher', cooldown: 1.2, damage: 3, speed: 420, life: 6, spread: 0, pierce: 0, boostable: false },
  flame: { label: 'Flamethrower', cooldown: 0.05, damage: 0.25, speed: 400, life: 0.45, spread: 0.2, pierce: 0, boostable: false },
  katana: { label: 'Katana', cooldown: 0.4, damage: 2, speed: 0, life: 0, spread: 0, pierce: 0, boostable: false },
};

/** Also gives each weapon its number on the wire. */
export const WEAPON_TYPES = Object.keys(WEAPONS) as WeaponType[];
export const WEAPON_PICKUPS = WEAPON_TYPES.filter((w) => w !== 'pistol');
export const WEAPON_SECONDS = 20;

export const BLAST_RADIUS = 110;
export const FLAME_R = 13;
export const KATANA_REACH = 85;
/** Half the width of a swing, in radians. */
export const KATANA_ARC = 1.1;
