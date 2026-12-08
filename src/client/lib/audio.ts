// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Zero-dependency Web Audio API synthesized feedback tones (0 external MP3 files).

let audioCtx: AudioContext | null = null;
let muted = false;

export function isSoundMuted(): boolean {
  return muted;
}

export function setSoundMuted(value: boolean): void {
  muted = value;
}

function getCtx(): AudioContext | null {
  if (muted || typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(freq: number, duration: number, type: OscillatorType, volume: number, delay = 0): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  } catch {
    // autoplay blocked or unavailable
  }
}

export const soundFx = {
  tick: () => tone(660, 0.06, 'sine', 0.05),
  submit: () => tone(523.25, 0.1, 'triangle', 0.08),
  correct: () => {
    tone(523.25, 0.14, 'triangle', 0.1, 0);
    tone(659.25, 0.14, 'triangle', 0.1, 0.09);
    tone(783.99, 0.24, 'triangle', 0.1, 0.18);
  },
  wrong: () => {
    tone(293.66, 0.16, 'sine', 0.08, 0);
    tone(246.94, 0.22, 'sine', 0.08, 0.12);
  },
  reveal: () => {
    tone(440, 0.12, 'triangle', 0.08, 0);
    tone(587.33, 0.2, 'triangle', 0.09, 0.1);
  },
  podium: () => {
    tone(523.25, 0.15, 'triangle', 0.09, 0);
    tone(659.25, 0.15, 'triangle', 0.09, 0.11);
    tone(783.99, 0.15, 'triangle', 0.09, 0.22);
    tone(1046.5, 0.4, 'triangle', 0.11, 0.33);
  },
};
