import { describe, it, expect } from 'vitest';
import { ExerciseRunner, summarizeSession, DEFAULT_SCORING, DIFFICULTY_TOLERANCE_CENTS, type NoteResult } from './exerciseScoring';
import type { PlannedNote } from './exercises';
import { midiToFreq } from './pitchMath';

const note = (index: number, midi: number, holdMs = 1000, restBeforeMs = 0): PlannedNote => ({ index, pass: 0, midi, frequency: midiToFreq(midi), name: `n${midi}`, holdMs, restBeforeMs });
const detune = (hz: number, cents: number) => hz * 2 ** (cents / 1200);
const STEP = 16; // ~60 fps

/** Feed a constant pitch (or silence when hz is null) from t0 to t1; returns the last view and the time reached. */
function sing(runner: ExerciseRunner, hz: number | null, t0: number, t1: number, clarity = 0.97) {
  let view = runner.feed({ frequency: hz, clarity, timestamp: t0 });
  for (let t = t0 + STEP; t <= t1; t += STEP) view = runner.feed({ frequency: hz, clarity, timestamp: t });
  return view;
}

describe('ExerciseRunner: hits', () => {
  it('scores a hit only after the TARGET pitch is held for the full hold time', () => {
    const r = new ExerciseRunner([note(0, 60, 1000)]);
    r.start(0);
    const mid = sing(r, midiToFreq(60), 0, 600);
    expect(mid.phase).toBe('holding'); expect(r.results()).toHaveLength(0);
    sing(r, midiToFreq(60), 616, 1100);
    const res = r.results();
    expect(res).toHaveLength(1);
    expect(res[0].status).toBe('hit');
    expect(res[0].meanAbsCents).toBeCloseTo(0, 1);
    expect(res[0].timeToHitMs).toBe(0);
    expect(r.isFinished()).toBe(true);
  });
  it('REGRESSION: singing a steady but WRONG note is a miss (the old steadiness score would have called it a hit)', () => {
    const r = new ExerciseRunner([note(0, 60, 1000)]);
    r.start(0);
    sing(r, midiToFreq(64), 0, 6000); // a perfectly steady E, target is C
    expect(r.results()[0].status).toBe('miss');
  });
  it('an octave off is a miss', () => {
    const r = new ExerciseRunner([note(0, 60, 500)]);
    r.start(0); sing(r, midiToFreq(72), 0, 6000);
    expect(r.results()[0].status).toBe('miss');
  });
  it('respects the tolerance window in cents', () => {
    const inside = new ExerciseRunner([note(0, 60, 500)], { toleranceCents: 35 });
    inside.start(0); sing(inside, detune(midiToFreq(60), 30), 0, 800);
    expect(inside.results()[0].status).toBe('hit');
    expect(inside.results()[0].meanSignedCents).toBeCloseTo(30, 0);
    const outside = new ExerciseRunner([note(0, 60, 500)], { toleranceCents: 35 });
    outside.start(0); sing(outside, detune(midiToFreq(60), 45), 0, 6000);
    expect(outside.results()[0].status).toBe('miss');
  });
  it('tolerances tighten with difficulty', () => { expect(DIFFICULTY_TOLERANCE_CENTS[1]).toBeGreaterThan(DIFFICULTY_TOLERANCE_CENTS[2]); expect(DIFFICULTY_TOLERANCE_CENTS[2]).toBeGreaterThan(DIFFICULTY_TOLERANCE_CENTS[3]); });
  it('reports sharp as positive and flat as negative', () => {
    const sharp = new ExerciseRunner([note(0, 60, 500)]); sharp.start(0); sing(sharp, detune(midiToFreq(60), 20), 0, 800);
    const flat = new ExerciseRunner([note(0, 60, 500)]); flat.start(0); sing(flat, detune(midiToFreq(60), -20), 0, 800);
    expect(sharp.results()[0].meanSignedCents!).toBeGreaterThan(0); expect(flat.results()[0].meanSignedCents!).toBeLessThan(0);
  });
});

describe('ExerciseRunner: reliability', () => {
  it('ignores low-clarity frames even when the pitch is correct', () => {
    const r = new ExerciseRunner([note(0, 60, 500)]);
    r.start(0); sing(r, midiToFreq(60), 0, 6000, 0.5);
    expect(r.results()[0].status).toBe('miss');
    expect(r.results()[0].voicedFrames).toBe(0);
  });
  it('ignores silence and out-of-range readings', () => {
    const r = new ExerciseRunner([note(0, 60, 500)]);
    r.start(0); sing(r, null, 0, 3000); sing(r, 20, 3016, 6000);
    expect(r.results()[0].status).toBe('miss');
    expect(r.results()[0].meanAbsCents).toBeNull();
  });
  it('a short dropout does not reset the hold; a long one does', () => {
    const r = new ExerciseRunner([note(0, 60, 1000)]);
    r.start(0);
    sing(r, midiToFreq(60), 0, 400); sing(r, null, 416, 560); // 160 ms dropout < 250 ms gap
    sing(r, midiToFreq(60), 576, 1100);
    expect(r.results()[0]?.status).toBe('hit');

    const r2 = new ExerciseRunner([note(0, 60, 1000)]);
    r2.start(0);
    sing(r2, midiToFreq(60), 0, 700); sing(r2, null, 716, 1200); // 500 ms dropout > gap: hold resets
    const v = sing(r2, midiToFreq(60), 1216, 1700);
    expect(r2.results()).toHaveLength(0);
    expect(v.heldMs).toBeLessThan(600);
  });
  it('drifting off the note resets the hold', () => {
    const r = new ExerciseRunner([note(0, 60, 1000)]);
    r.start(0);
    sing(r, midiToFreq(60), 0, 700); sing(r, midiToFreq(63), 716, 1200); sing(r, midiToFreq(60), 1216, 1800);
    expect(r.results()).toHaveLength(0); // not yet: needs a fresh full hold
    sing(r, midiToFreq(60), 1816, 2400);
    expect(r.results()[0].status).toBe('hit');
  });
  it('pauseUntil ignores samples (reference tone playing) and clears any hold', () => {
    const r = new ExerciseRunner([note(0, 60, 500)]);
    r.start(0); r.pauseUntil(2000);
    sing(r, midiToFreq(60), 0, 1900);
    expect(r.results()).toHaveLength(0);
    sing(r, midiToFreq(60), 2000, 2700);
    expect(r.results()[0].status).toBe('hit');
  });
});

describe('ExerciseRunner: sequencing, rests, stopping', () => {
  it('advances through notes in order and honours rest between passes', () => {
    const r = new ExerciseRunner([note(0, 60, 400), note(1, 64, 400, 1000)]);
    r.start(0);
    sing(r, midiToFreq(60), 0, 700);
    expect(r.results()).toHaveLength(1);
    const during = r.feed({ frequency: midiToFreq(64), clarity: 0.97, timestamp: 800 });
    expect(during.phase).toBe('resting'); expect(during.restRemainingMs).toBeGreaterThan(0);
    expect(r.results()).toHaveLength(1); // singing during a rest is not scored
    sing(r, midiToFreq(64), 1816, 2400);
    expect(r.results().map((x) => x.status)).toEqual(['hit', 'hit']);
    expect(r.isFinished()).toBe(true);
  });
  it('times out a note nobody finds, records the miss with what was heard, and moves on', () => {
    const r = new ExerciseRunner([note(0, 60, 500), note(1, 62, 500)]);
    r.start(0);
    sing(r, midiToFreq(65), 0, DEFAULT_SCORING.findMs + 600);
    const res = r.results();
    expect(res[0].status).toBe('miss');
    expect(res[0].meanSignedCents!).toBeGreaterThan(400); // sang a fourth too high
    expect(r.isFinished()).toBe(false);
  });
  it('stop() keeps only fully attempted notes', () => {
    const r = new ExerciseRunner([note(0, 60, 400), note(1, 62, 400), note(2, 64, 400)]);
    r.start(0); sing(r, midiToFreq(60), 0, 700);
    sing(r, midiToFreq(62), 716, 900);
    const res = r.stop();
    expect(res).toHaveLength(1);
    expect(r.isFinished()).toBe(true);
  });
  it('an empty plan finishes immediately', () => { const r = new ExerciseRunner([]); expect(r.start(0).phase).toBe('finished'); });
  it('exposes running hit/miss counts for the UI', () => {
    const r = new ExerciseRunner([note(0, 60, 400), note(1, 62, 400)]);
    r.start(0); sing(r, midiToFreq(60), 0, 700);
    const v = sing(r, midiToFreq(70), 716, 716 + DEFAULT_SCORING.findMs + 600);
    expect(v.hits).toBe(1); expect(v.misses).toBe(1); expect(v.completed).toBe(2);
  });
  it('exposes live feedback: detected frequency and cents versus the target', () => {
    const r = new ExerciseRunner([note(0, 60, 1000)]);
    r.start(0);
    const v = r.feed({ frequency: detune(midiToFreq(60), 12), clarity: 0.97, timestamp: 16 });
    expect(v.detectedFreq).toBeCloseTo(detune(midiToFreq(60), 12), 3);
    expect(v.cents).toBeCloseTo(12, 1); expect(v.onTarget).toBe(true); expect(v.target?.midi).toBe(60);
  });
});

describe('summarizeSession', () => {
  const res = (over: Partial<NoteResult>): NoteResult => ({ index: 0, pass: 0, name: 'C4', targetMidi: 60, status: 'hit', timeToHitMs: 100, meanAbsCents: 10, meanSignedCents: 0, stabilityCents: 5, voicedFrames: 50, ...over });
  it('computes target accuracy from attempted notes and completion from planned notes', () => {
    const s = summarizeSession([res({}), res({ status: 'miss', name: 'E4' }), res({}), res({})], 8, 120);
    expect(s).toMatchObject({ totalNotes: 8, attempted: 4, notesHit: 3, notesMissed: 1, targetAccuracyPct: 75, completionPct: 50, durationSec: 120 });
    expect(s.suggestions.join(' ')).toMatch(/stopped early: 4 of 8/);
  });
  it('lists the most-missed notes with their tendency', () => {
    const misses = [res({ status: 'miss', name: 'G4', meanSignedCents: 40 }), res({ status: 'miss', name: 'G4', meanSignedCents: 60 }), res({ status: 'miss', name: 'A4', meanSignedCents: -10 })];
    const s = summarizeSession([...misses, res({})], 4, 60);
    expect(s.weakNotes[0]).toEqual({ name: 'G4', misses: 2, meanSignedCents: 50 });
    expect(s.suggestions.join(' ')).toMatch(/Notes to practise: G4, A4/);
  });
  it('detects a sharp or flat tendency and says so plainly', () => {
    const sharp = summarizeSession([res({ meanSignedCents: 30 }), res({ meanSignedCents: 25 })], 2, 30);
    expect(sharp.biasCents).toBeCloseTo(27.5, 1); expect(sharp.suggestions.join(' ')).toMatch(/sharp/);
    const flat = summarizeSession([res({ meanSignedCents: -30 }), res({ meanSignedCents: -35 })], 2, 30);
    expect(flat.suggestions.join(' ')).toMatch(/flat/);
  });
  it('maps stability (cents std-dev) to a 0-100 score from hit notes only', () => {
    const s = summarizeSession([res({ stabilityCents: 0 }), res({ stabilityCents: 25 }), res({ status: 'miss', stabilityCents: null })], 3, 30);
    expect(s.avgStabilityScore).toBe(75); // mean(100, 50)
  });
  it('handles a session with nothing attempted without inventing numbers', () => {
    const s = summarizeSession([], 10, 5);
    expect(s).toMatchObject({ attempted: 0, targetAccuracyPct: 0, avgDeviationCents: null, avgStabilityScore: null, biasCents: null });
    expect(s.suggestions[0]).toMatch(/No notes were attempted/);
  });
  it('praises an excellent complete session', () => {
    const s = summarizeSession(Array.from({ length: 10 }, () => res({})), 10, 100);
    expect(s.suggestions[0]).toMatch(/Excellent/);
  });
});
