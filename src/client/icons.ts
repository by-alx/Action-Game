import type { PickupType, PowerType } from '../shared/protocol.ts';
import { WEAPONS, type WeaponType } from '../shared/weapons.ts';

export const PICKUP_LABEL: Record<PickupType, string> = {
  triple: 'Triple shot', shield: 'Shield', bounce: 'Bouncing shots', speed: 'Speed', doubleDash: 'Double dash',
  shock: 'Chain lightning', vampire: 'Vampire', berserk: 'Berserk', allies: 'Robot allies', health: 'Health',
  mp: WEAPONS.mp.label, sniper: WEAPONS.sniper.label, bow: WEAPONS.bow.label, rocket: WEAPONS.rocket.label, flame: WEAPONS.flame.label, katana: WEAPONS.katana.label,
};
export const POWER_COLOR: Record<PowerType, string> = { triple: '#ff9a3f', shield: '#3fc6ff', bounce: '#b68cff', speed: '#ff7ac8', doubleDash: '#2fe0c0',
  shock: '#dbe4ff', vampire: '#e0447c', berserk: '#ff5a36', allies: '#c6f04a', health: '#7dff8a' };
export const WEAPON_COLOR = '#ffd23f';
export const pickupColor = (type: PickupType) => POWER_COLOR[type as PowerType] ?? WEAPON_COLOR;

export function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
}

/** Pickups blink for their last three seconds; `left` is 0 if they stay. */
export const blinkedOut = (left: number, time: number) => left > 0 && left < 3 && time % 400 < 130;

/** Draws a pickup centred on a point, the same in the arena and in the overview. */
export function drawPickup(g: CanvasRenderingContext2D, type: PickupType | 'pistol', x: number, y: number): void {
  if (type in WEAPONS) {
    g.fillStyle = '#100c16';
    g.strokeStyle = WEAPON_COLOR;
    g.lineWidth = 3;
    g.fillRect(x - 26, y - 15, 52, 30);
    g.strokeRect(x - 26, y - 15, 52, 30);
    g.save();
    g.translate(x - (type === 'pistol' ? 16 : type === 'bow' ? 43 : 20), y);
    drawWeapon(g, type as WeaponType);
    g.restore();
    return;
  }
  disc(g, x, y, 18);
  g.fillStyle = '#100c16';
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = pickupColor(type as PickupType);
  g.stroke();
  g.beginPath();
  if (type === 'shock') { g.moveTo(x + 3, y - 11); g.lineTo(x - 6, y + 2); g.lineTo(x + 5, y - 1); g.lineTo(x - 3, y + 11); }
  else if (type === 'vampire') { g.moveTo(x, y - 11); g.quadraticCurveTo(x + 15, y + 9, x, y + 9); g.quadraticCurveTo(x - 15, y + 9, x, y - 11); }
  else if (type === 'berserk') { g.moveTo(x, y - 11); g.lineTo(x, y + 3); g.moveTo(x, y + 7); g.lineTo(x, y + 10); }
  else if (type === 'speed') for (const [dy, left] of [[-6, -4], [0, -10], [6, -2]]) { g.moveTo(x + left, y + dy); g.lineTo(x + 10, y + dy); }
  else if (type === 'doubleDash') for (const dx of [-8, 1]) { g.moveTo(x + dx, y - 8); g.lineTo(x + dx + 8, y); g.lineTo(x + dx, y + 8); }
  else if (type === 'triple') for (const a of [-0.6, 0, 0.6]) { g.moveTo(x - 8, y); g.lineTo(x - 8 + Math.cos(a) * 17, y + Math.sin(a) * 17); }
  else if (type === 'bounce') { g.moveTo(x - 10, y - 5); g.lineTo(x - 3, y + 6); g.lineTo(x + 4, y - 6); g.lineTo(x + 10, y + 5); }
  else if (type === 'allies') { g.rect(x - 8, y - 5, 16, 12); g.moveTo(x, y - 5); g.lineTo(x, y - 11); g.moveTo(x - 3, y - 1); g.lineTo(x - 3, y + 2); g.moveTo(x + 3, y - 1); g.lineTo(x + 3, y + 2); }
  else if (type === 'health') { g.moveTo(x - 9, y); g.lineTo(x + 9, y); g.moveTo(x, y - 9); g.lineTo(x, y + 9); }
  else { g.moveTo(x - 7, y - 7); g.lineTo(x + 7, y - 7); g.lineTo(x + 6, y + 3); g.lineTo(x, y + 9); g.lineTo(x - 6, y + 3); g.closePath(); }
  g.stroke();
}

/** An arrow pointing right, with its tip just ahead of the origin. */
export function drawArrow(g: CanvasRenderingContext2D, color: string): void {
  g.fillStyle = '#c98a4b';
  g.fillRect(-20, -1.25, 20, 2.5);
  g.fillStyle = color;
  g.beginPath(); g.moveTo(5, 0); g.lineTo(-4, -4.5); g.lineTo(-4, 4.5); g.fill();
  g.beginPath(); g.moveTo(-14, 0); g.lineTo(-22, -5); g.lineTo(-19, 0); g.lineTo(-22, 5); g.fill();
}

/** Draws a weapon pointing right from the origin, for hands and pickups alike. `draw` pulls the bow's string back, 0 to 1. */
export function drawWeapon(g: CanvasRenderingContext2D, type: WeaponType, draw = 0): void {
  const part = (color: string, x: number, y: number, w: number, h: number) => { g.fillStyle = color; g.fillRect(x, y, w, h); };
  const light = '#f4eefb', dark = '#8f82a8';
  switch (type) {
    case 'pistol': part(light, 6, -5, 21, 10); break;
    case 'mp': part(light, 6, -5, 24, 9); part(dark, 14, 4, 6, 9); part(dark, 30, -3, 5, 5); break;
    case 'sniper': part(light, 4, -3, 38, 6); part(dark, 14, -9, 13, 5); break;
    case 'bow': {
      const pull = 33 - draw * 14;
      g.lineWidth = 1.5;
      g.strokeStyle = light;
      g.beginPath(); g.moveTo(33, -15); g.lineTo(pull, 0); g.lineTo(33, 15); g.stroke();
      g.lineWidth = 4;
      g.strokeStyle = '#c98a4b';
      g.beginPath(); g.arc(27, 0, 16, -1.2, 1.2); g.stroke();
      g.save(); g.translate(pull + 20, 0); drawArrow(g, light); g.restore();
      break;
    }
    case 'rocket': part('#7f9a5a', 4, -8, 31, 16); part(dark, 33, -10, 5, 20); break;
    case 'flame': part('#d9482f', 5, -7, 16, 14); part(light, 21, -3, 14, 6); part('#ffb03f', 35, -4, 4, 8); break;
    case 'katana': part('#d9482f', 4, -3, 10, 6); part(dark, 14, -7, 3, 14); part(light, 17, -2, 24, 4); break;
  }
}
