/** Pure pitch math shared by detection, calibration and (later) target-note scoring. A4 = 440 Hz, 12-TET. */
import { NOTE_NAMES } from '../types';

export const A4_HZ = 440;

export const freqToMidi = (freq: number): number => 69 + 12 * Math.log2(freq / A4_HZ);
export const midiToFreq = (midi: number): number => A4_HZ * Math.pow(2, (midi - 69) / 12);

/** Signed deviation of `freq` from `targetFreq` in cents. Positive = sharp, negative = flat. */
export function centsBetween(freq: number, targetFreq: number): number {
  if (!(freq > 0) || !(targetFreq > 0)) return NaN;
  return 1200 * Math.log2(freq / targetFreq);
}

export interface NearestNote { name: string; octave: number; midi: number; frequency: number; cents: number }

/** Nearest equal-tempered note and the signed deviation (cents, -50..+50) from it. */
export function nearestNote(freq: number): NearestNote | null {
  if (!(freq > 0)) return null;
  const midi = Math.round(freqToMidi(freq));
  const frequency = midiToFreq(midi);
  return {
    name: NOTE_NAMES[((midi % 12) + 12) % 12],
    octave: Math.floor(midi / 12) - 1, // MIDI 60 = C4
    midi, frequency, cents: centsBetween(freq, frequency),
  };
}
