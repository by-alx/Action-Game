import {
  ALLY_SECONDS, BERSERK_FACTOR, BONUSES, BONUS_SECONDS, BOUNCES_BOOSTED, HEAL, MAX_HP, PICKUP_SECONDS, SHOCK_JUMPS, SHOCK_SHARE, VAMPIRE_HEAL,
  type TimedBonus,
} from '../shared/bonuses.ts';
import { SPEED_BOOST } from '../shared/physics.ts';
import type { PickupType, PowerType } from '../shared/protocol.ts';
import {
  BOW_DRAW_SECONDS, BOW_MIN_DAMAGE, PLAYER_KILL_SECONDS, ROBOT_KILL_SECONDS, WEAPONS, WEAPON_SECONDS, WEAPON_TYPES, type WeaponType,
} from '../shared/weapons.ts';
import { PICKUP_LABEL, drawPickup } from './icons.ts';

const percent = (n: number) => `${Math.round(n * 100)}%`;
const rate = (w: WeaponType) => (1 / WEAPONS[w].cooldown).toFixed(1).replace('.0', '');

const WEAPON_TEXT: Record<WeaponType, [stats: string, text: string]> = {
  pistol: [`${WEAPONS.pistol.damage} damage, ${rate('pistol')} shots/s`, 'What you start with. It never runs out.'],
  mp: [`${WEAPONS.mp.damage} damage, ${rate('mp')} shots/s`, 'Fast but slightly inaccurate.'],
  sniper: [`${WEAPONS.sniper.damage} damage, ${rate('sniper')} shots/s`,
    'Goes through one wall, and through one enemy into the next.'],
  bow: [`${BOW_MIN_DAMAGE} to ${WEAPONS.bow.damage} damage`, `Hold to draw, release to shoot. Full power after ${BOW_DRAW_SECONDS} seconds.`],
  rocket: [`Up to ${WEAPONS.rocket.damage} damage, ${rate('rocket')} shots/s`,
    'The blast hurts every enemy nearby, but also you. Walls give cover.'],
  flame: [`${WEAPONS.flame.damage} damage per flame, continuous`, 'Burns anything close by. Short range.'],
  katana: [`${WEAPONS.katana.damage} damage, ${rate('katana')} swings/s`, 'Short reach. Swing at shots to send them where you aim (not flames).'],
};

const BONUS_TEXT: Record<PowerType, string> = {
  triple: 'Three shots at once. Works with every weapon except the katana.',
  bounce: `Shots bounce off walls ${BOUNCES_BOOSTED} times. Not for rockets and flames.`,
  speed: `You move ${percent(SPEED_BOOST - 1)} faster.`,
  doubleDash: 'A second dash with its own cooldown. Tap twice for one long dash.',
  shock: `Hits jump to up to ${SHOCK_JUMPS} more enemies nearby for ${percent(SHOCK_SHARE)} of the damage.`,
  vampire: `Each kill gives you ${VAMPIRE_HEAL} health back.`,
  berserk: `You deal ${percent(BERSERK_FACTOR - 1)} more damage, but also take ${percent(BERSERK_FACTOR - 1)} more.`,
  shield: 'Blocks the next hit completely.',
  allies: 'Two robots in your colour appear somewhere and fight for you. Their kills give you points.',
  health: `Restores ${HEAL} health. Lies in the open, not in a crate.`,
};

export function pickupIcon(type: PickupType | 'pistol'): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const scale = Math.max(2, Math.ceil(devicePixelRatio || 1));
  canvas.width = 60 * scale;
  canvas.height = 44 * scale;
  const g = canvas.getContext('2d')!;
  g.scale(scale, scale);
  drawPickup(g, type, 30, 22);
  return canvas;
}

function row(type: PickupType | 'pistol', name: string, stats: string, text: string): HTMLElement {
  const item = document.createElement('li');
  const words = document.createElement('div');
  for (const [tag, content] of [['h4', name], ['small', stats], ['p', text]]) {
    const node = document.createElement(tag);
    node.textContent = content;
    words.append(node);
  }
  item.append(pickupIcon(type), words);
  return item;
}

export function fillOverview(note: HTMLElement, weapons: HTMLElement, bonuses: HTMLElement, health: HTMLElement): void {
  note.textContent = `You have ${MAX_HP} health. Shoot crates open to find weapons and bonuses, and grab them within ${PICKUP_SECONDS} seconds. Weapons last ${WEAPON_SECONDS} seconds; a kill adds `
    + `${PLAYER_KILL_SECONDS} seconds for a player or ${ROBOT_KILL_SECONDS} for a robot. You can combine bonuses.`;
  weapons.replaceChildren(...WEAPON_TYPES.map((w) => row(w, WEAPONS[w].label, ...WEAPON_TEXT[w])));
  bonuses.replaceChildren(...BONUSES.map((b) => row(b, PICKUP_LABEL[b],
    b in BONUS_SECONDS ? `${BONUS_SECONDS[b as TimedBonus]} seconds` : b === 'allies' ? `${ALLY_SECONDS} seconds` : 'Until it is used', BONUS_TEXT[b])));
  health.replaceChildren(row('health', PICKUP_LABEL.health, 'Instant', BONUS_TEXT.health));
}
