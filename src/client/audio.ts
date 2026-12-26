import type { WeaponType } from '../shared/weapons.ts';

let ctx: AudioContext | null = null;
let muted = false;
try { muted = localStorage.getItem('ricochet-muted') === '1'; } catch { /* storage blocked */ }

/** Browsers only allow sound after a click, so call this from one. */
export function unlockAudio(): void {
  ctx ??= new AudioContext();
  void ctx.resume();
}

export const isMuted = () => muted;
export function toggleMute(): void {
  muted = !muted;
  try { localStorage.setItem('ricochet-muted', muted ? '1' : '0'); } catch { /* storage blocked */ }
}

function tone(type: OscillatorType, from: number, to: number, seconds: number, volume: number): void {
  if (!ctx || muted || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + seconds);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + seconds);
}

export const shotSounds: Record<WeaponType, () => void> = {
  pistol: () => tone('square', 620, 160, 0.09, 0.035),
  mp: () => tone('square', 780, 260, 0.05, 0.025),
  sniper: () => { tone('sawtooth', 1500, 90, 0.28, 0.08); tone('square', 240, 50, 0.2, 0.05); },
  bow: () => { tone('triangle', 420, 130, 0.12, 0.12); tone('sine', 1300, 700, 0.16, 0.03); },
  rocket: () => tone('sawtooth', 130, 330, 0.35, 0.06),
  flame: () => tone('sawtooth', 90 + Math.random() * 60, 60, 0.09, 0.03),
  katana: () => tone('sine', 1700, 480, 0.13, 0.07),
};

export const sounds = {
  bounce: () => tone('sine', 900 + Math.random() * 500, 700, 0.06, 0.04),
  reflect: () => { tone('triangle', 2100, 1500, 0.22, 0.12); tone('sine', 3200, 2600, 0.12, 0.05); },
  hit: () => tone('sawtooth', 240, 90, 0.12, 0.07),
  block: () => tone('triangle', 500, 1100, 0.18, 0.1),
  dash: () => tone('sine', 200, 620, 0.14, 0.06),
  kill: () => tone('sawtooth', 320, 40, 0.4, 0.1),
  boom: () => tone('sawtooth', 170, 35, 0.3, 0.08),
  blast: () => { tone('sawtooth', 130, 28, 0.55, 0.14); tone('square', 75, 30, 0.4, 0.08); },
  zap: () => tone('sawtooth', 1900, 300, 0.11, 0.035),
  heal: () => tone('triangle', 330, 880, 0.22, 0.1),
  break: () => tone('square', 190, 55, 0.2, 0.07),
  power: () => { tone('triangle', 520, 780, 0.12, 0.1); setTimeout(() => tone('triangle', 780, 1170, 0.16, 0.1), 90); },
  laser: () => { tone('sawtooth', 90, 210, 0.45, 0.07); tone('sine', 1200, 1900, 0.3, 0.03); },
  wave: () => tone('triangle', 220, 440, 0.5, 0.1),
};
