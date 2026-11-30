import { describe, it, expect } from 'vitest';
import { EXERCISES, CATEGORY_ORDER, getExercise, rangeForSinger, planExercise, buildRoutine, noteName, type RoutineLength } from './exercises';
import { VOICE_TYPE_RANGES } from '../types';
import { midiToFreq } from './pitchMath';

describe('exercise library', () => {
  it('has unique ids, valid steps and every category the design calls for', () => {
    expect(new Set(EXERCISES.map((e) => e.id)).size).toBe(EXERCISES.length);
    for (const e of EXERCISES) {
      expect(e.steps.length).toBeGreaterThan(0);
      expect(e.steps.every((s) => Number.isInteger(s.offset) && s.holdMs >= 300)).toBe(true);
      expect(e.repetitions).toBeGreaterThanOrEqual(1);
      expect(e.instructions.length).toBeGreaterThan(0);
      expect([1, 2, 3]).toContain(e.difficulty);
    }
    expect(CATEGORY_ORDER.every((c) => EXERCISES.some((e) => e.category === c))).toBe(true);
  });
  it('looks up by id', () => { expect(getExercise('scale-major')?.name).toBe('Major Scale'); expect(getExercise('nope')).toBeUndefined(); });
});

describe('rangeForSinger', () => {
  it('uses the calibrated comfort zone when it is at least a fifth wide', () => {
    const r = rangeForSinger({ comfortLowHz: 130.81, comfortHighHz: 261.63, voiceType: 'Soprano' });
    expect(r).toEqual({ lowMidi: 48, highMidi: 60, source: 'calibration' });
  });
  it('ignores a calibration that is reversed or too narrow and falls back to the voice type', () => {
    expect(rangeForSinger({ comfortLowHz: 300, comfortHighHz: 200, voiceType: 'Bass' }).source).toBe('voice-type');
    expect(rangeForSinger({ comfortLowHz: 200, comfortHighHz: 220, voiceType: 'Bass' }).source).toBe('voice-type');
    expect(rangeForSinger({ comfortLowHz: null, comfortHighHz: null }).source).toBe('voice-type');
  });
  it('voice-type fallback is the typical range minus two semitones at each end', () => {
    expect(rangeForSinger({ voiceType: 'Bass' })).toEqual({ lowMidi: 42, highMidi: 60, source: 'voice-type' }); // E2+2 .. D4-2
  });
});

describe('planExercise', () => {
  const tenor = rangeForSinger({ voiceType: 'Tenor' });
  it('names notes correctly and uses equal-tempered frequencies', () => {
    expect(noteName(69)).toBe('A4'); expect(noteName(60)).toBe('C4'); expect(noteName(40)).toBe('E2');
    const p = planExercise(getExercise('match-single')!, tenor);
    for (const n of p.notes) expect(n.frequency).toBeCloseTo(midiToFreq(n.midi), 6);
  });
  it('keeps every note inside the singer\'s range whenever the exercise fits', () => {
    for (const v of VOICE_TYPE_RANGES) {
      const range = rangeForSinger({ voiceType: v.type });
      for (const e of EXERCISES) {
        const p = planExercise(e, range);
        if (p.fitsRange) { expect(p.lowMidi, `${e.id}/${v.type}`).toBeGreaterThanOrEqual(range.lowMidi); expect(p.highMidi, `${e.id}/${v.type}`).toBeLessThanOrEqual(range.highMidi); }
      }
    }
  });
  it('shortens the number of passes rather than leaving the range', () => {
    const def = getExercise('warmup-five-note')!; // one pass spans 7 semitones; each extra pass climbs 1 more; max 3 passes
    expect(planExercise(def, { lowMidi: 50, highMidi: 62, source: 'calibration' }).passes).toBe(3);   // room 12: all 3 fit
    const eight = planExercise(def, { lowMidi: 50, highMidi: 58, source: 'calibration' });            // room 8: 7 + 1 = 8 fits two passes
    expect(eight.passes).toBe(2); expect(eight.highMidi).toBeLessThanOrEqual(58); expect(eight.lowMidi).toBeGreaterThanOrEqual(50);
    expect(planExercise(def, { lowMidi: 50, highMidi: 57, source: 'calibration' }).passes).toBe(1);   // room 7: a single pass
  });
  it('climbs upward between passes and puts rests only at pass boundaries', () => {
    const p = planExercise(getExercise('match-single')!, tenor);
    expect(p.notes.map((n) => n.midi)).toEqual([...p.notes.map((n) => n.midi)].sort((a, b) => a - b));
    expect(p.notes[0].restBeforeMs).toBe(0);
    expect(p.notes.slice(1).every((n) => n.restBeforeMs === 1000)).toBe(true);
    const scale = planExercise(getExercise('scale-major')!, tenor);
    const restIdx = scale.notes.filter((n) => n.restBeforeMs > 0).map((n) => n.index);
    expect(restIdx).toEqual([15]); // second pass starts after 15 notes
  });
  it('flags an exercise wider than the range and anchors it at the lowest comfortable note (never silently out of range at the bottom)', () => {
    const small = { lowMidi: 55, highMidi: 62, source: 'calibration' as const }; // 7 semitones
    const p = planExercise(getExercise('register-bridge')!, small); // span 12
    expect(p.fitsRange).toBe(false);
    expect(p.lowMidi).toBe(55);
  });
  it('estimates a positive duration', () => { expect(planExercise(getExercise('sustain-long')!, tenor).estimatedMs).toBeGreaterThan(10000); });
});

describe('buildRoutine', () => {
  it('builds non-empty routines of increasing length for every voice type, never including an exercise that does not fit', () => {
    for (const v of VOICE_TYPE_RANGES) {
      const range = rangeForSinger({ voiceType: v.type });
      const mins = (['quick', 'standard', 'full'] as RoutineLength[]).map((len) => {
        const r = buildRoutine(len, range);
        expect(r.plans.length).toBeGreaterThan(0);
        expect(r.plans.every((p) => p.fitsRange)).toBe(true);
        return r.estimatedMs / 60000;
      });
      expect(mins[0]).toBeLessThan(mins[1]); expect(mins[1]).toBeLessThan(mins[2]);
      expect(mins[0]).toBeGreaterThan(1.5); expect(mins[2]).toBeLessThan(14);
    }
  });
  it('skips (and reports) exercises that cannot fit a narrow range instead of forcing the singer out of range', () => {
    const r = buildRoutine('full', { lowMidi: 55, highMidi: 62, source: 'calibration' });
    expect(r.skipped.length).toBeGreaterThan(0);
    expect(r.plans.every((p) => p.lowMidi >= 55 && p.highMidi <= 62)).toBe(true);
  });
});
