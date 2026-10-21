import { describe, it, expect } from 'vitest';
import { centsBetween, nearestNote, freqToMidi, midiToFreq } from './pitchMath';

describe('pitchMath', () => {
  it('A4 is MIDI 69 and round-trips', () => {
    expect(freqToMidi(440)).toBeCloseTo(69, 10);
    expect(midiToFreq(69)).toBeCloseTo(440, 10);
    expect(midiToFreq(freqToMidi(261.63))).toBeCloseTo(261.63, 6);
  });
  it('centsBetween: an octave is 1200 cents, sign shows sharp/flat', () => {
    expect(centsBetween(880, 440)).toBeCloseTo(1200, 6);
    expect(centsBetween(220, 440)).toBeCloseTo(-1200, 6);
    expect(centsBetween(466.1638, 440)).toBeCloseTo(100, 2);
    expect(centsBetween(0, 440)).toBeNaN();
  });
  it('nearestNote names notes with correct octave numbering (C4 = middle C)', () => {
    expect(nearestNote(440)).toMatchObject({ name: 'A', octave: 4, cents: expect.closeTo(0, 6) });
    expect(nearestNote(261.63)).toMatchObject({ name: 'C', octave: 4 });
    expect(nearestNote(246.94)).toMatchObject({ name: 'B', octave: 3 }); // octave boundary just below C4
    expect(nearestNote(82.41)).toMatchObject({ name: 'E', octave: 2 });
  });
  it('reports sharp as positive and flat as negative cents from the nearest note', () => {
    const sharp = nearestNote(440 * 2 ** (30 / 1200))!;
    const flat = nearestNote(440 * 2 ** (-30 / 1200))!;
    expect(sharp.name).toBe('A'); expect(sharp.cents).toBeCloseTo(30, 4);
    expect(flat.cents).toBeCloseTo(-30, 4);
  });
  it('returns null for non-positive frequencies', () => { expect(nearestNote(0)).toBeNull(); expect(nearestNote(-5)).toBeNull(); });
});
