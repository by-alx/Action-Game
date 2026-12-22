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

export const sounds = {
  fire: () => tone('square', 620, 160, 0.09, 0.035),
  bounce: () => tone('sine', 900 + Math.random() * 500, 700, 0.06, 0.04),
  hit: () => tone('sawtooth', 240, 90, 0.12, 0.07),
  block: () => tone('triangle', 500, 1100, 0.18, 0.1),
  dash: () => tone('sine', 200, 620, 0.14, 0.06),
  kill: () => tone('sawtooth', 320, 40, 0.4, 0.1),
  boom: () => tone('sawtooth', 170, 35, 0.3, 0.08),
  break: () => tone('square', 190, 55, 0.2, 0.07),
  power: () => { tone('triangle', 520, 780, 0.12, 0.1); setTimeout(() => tone('triangle', 780, 1170, 0.16, 0.1), 90); },
  wave: () => tone('triangle', 220, 440, 0.5, 0.1),
};
