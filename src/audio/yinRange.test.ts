import { describe, it, expect } from 'vitest';
import { YinPitchDetector } from './pitchDetector';
import { centsBetween, midiToFreq } from './pitchMath';

/** Voice-like signal: fundamental plus decaying harmonics (a bare sine is the easiest case). */
const tone = (hz: number, sr: number, n = 4096) => {
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    buf[i] = 0.5 * Math.sin(2 * Math.PI * hz * t) + 0.25 * Math.sin(2 * Math.PI * 2 * hz * t) + 0.12 * Math.sin(2 * Math.PI * 3 * hz * t);
  }
  return buf;
};

/** Measured, not claimed: sweep E2 (MIDI 40) to C6 (MIDI 84) at two common sample rates. */
describe('YIN accuracy across the vocal range (synthetic signals only)', () => {
  for (const sr of [44100, 48000]) {
    it(`detects every semitone E2..C6 within 10 cents at ${sr} Hz`, () => {
      const det = new YinPitchDetector(sr);
      const worst = { cents: 0, hz: 0 };
      const misses: number[] = [];
      for (let midi = 40; midi <= 84; midi++) {
        const hz = midiToFreq(midi);
        const r = det.detect(tone(hz, sr));
        if (!r) { misses.push(Math.round(hz * 10) / 10); continue; }
        const err = Math.abs(centsBetween(r.frequency, hz));
        if (err > worst.cents) { worst.cents = err; worst.hz = hz; }
      }
      expect(misses).toEqual([]);
      expect(worst.cents).toBeLessThan(10);
    });
  }

  it('does not report a pitch for broadband noise', () => {
    const det = new YinPitchDetector(44100);
    const buf = new Float32Array(4096);
    let seed = 12345; // deterministic LCG
    for (let i = 0; i < buf.length; i++) { seed = (seed * 1664525 + 1013904223) % 4294967296; buf[i] = (seed / 4294967296 - 0.5) * 0.5; }
    expect(det.detect(buf)).toBeNull();
  });
});
