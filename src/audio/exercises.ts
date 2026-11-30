/**
 * Data-driven exercise library and range-aware planning. No React, no audio: pure functions only.
 * Every exercise is a sequence of target notes expressed as semitone offsets from a start note, so the
 * same definition can be transposed into any singer's comfortable range instead of pushing them outside it.
 */
import { VOICE_TYPE_RANGES, type VoiceType } from '../types';
import { freqToMidi, midiToFreq, nearestNote } from './pitchMath';

export type ExerciseCategory = 'warmup' | 'pitch-matching' | 'scale' | 'sustain' | 'register' | 'intonation' | 'agility' | 'cooldown';
export type Difficulty = 1 | 2 | 3;

export interface ExerciseStep { /** semitones above the start note */ offset: number; holdMs: number }
export interface ExerciseDef {
  id: string; name: string; category: ExerciseCategory; difficulty: Difficulty;
  description: string; instructions: string[];
  steps: ExerciseStep[];
  /** maximum number of passes; each pass starts `transposeStep` semitones from the previous one */
  repetitions: number; transposeStep: number; restMs: number;
}

export const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
  warmup: 'Vocal warm-ups', 'pitch-matching': 'Pitch matching', scale: 'Scales and arpeggios', sustain: 'Breath and sustained notes',
  register: 'Register transitions', intonation: 'Intonation practice', agility: 'Agility', cooldown: 'Cool-down',
};
export const CATEGORY_ORDER: ExerciseCategory[] = ['warmup', 'pitch-matching', 'scale', 'sustain', 'register', 'intonation', 'agility', 'cooldown'];

const seq = (offsets: number[], holdMs: number): ExerciseStep[] => offsets.map((offset) => ({ offset, holdMs }));

export const EXERCISES: ExerciseDef[] = [
  { id: 'warmup-five-note', name: 'Five-Note Warm-Up', category: 'warmup', difficulty: 1,
    description: 'Up and down five scale notes, climbing a semitone each time.',
    instructions: ['Sing softly on a relaxed "ah" or "mm".', 'Move smoothly from note to note.', 'Stop if anything feels strained.'],
    steps: seq([0, 2, 4, 5, 7, 5, 4, 2, 0], 700), repetitions: 3, transposeStep: 1, restMs: 1500 },
  { id: 'match-single', name: 'Match the Note', category: 'pitch-matching', difficulty: 1,
    description: 'Listen to one note, then sing it and hold it steady.',
    instructions: ['Turn on "Play each target note" and use headphones.', 'Listen first, then sing the note.', 'Aim for the centre of the meter.'],
    steps: seq([0], 2000), repetitions: 6, transposeStep: 2, restMs: 1000 },
  { id: 'match-thirds', name: 'Pitch-Matching Thirds', category: 'pitch-matching', difficulty: 2,
    description: 'Jump between a note and the note a third above it.',
    instructions: ['Hear each note, then place it.', 'Check the meter before moving on.'],
    steps: seq([0, 4, 0, 3, 0], 1000), repetitions: 3, transposeStep: 2, restMs: 1500 },
  { id: 'scale-major', name: 'Major Scale', category: 'scale', difficulty: 2,
    description: 'A one-octave major scale up and back down.',
    instructions: ['Keep the vowel the same on every note.', 'Breathe before you start.'],
    steps: seq([0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0], 800), repetitions: 2, transposeStep: 2, restMs: 2000 },
  { id: 'scale-arpeggio', name: 'Major Arpeggio', category: 'scale', difficulty: 2,
    description: 'Root, third, fifth and octave, then back down.',
    instructions: ['Think of each leap before you sing it.', 'Stay relaxed on the top note.'],
    steps: seq([0, 4, 7, 12, 7, 4, 0], 800), repetitions: 2, transposeStep: 2, restMs: 2000 },
  { id: 'sustain-long', name: 'Long Tone', category: 'sustain', difficulty: 2,
    description: 'Hold one comfortable note as steadily as you can.',
    instructions: ['Take a slow, low breath.', 'Keep the volume even from start to finish.'],
    steps: seq([0], 4000), repetitions: 3, transposeStep: 0, restMs: 3000 },
  { id: 'sustain-fifth', name: 'Steady Fifth', category: 'sustain', difficulty: 2,
    description: 'Hold a note, move up a fifth, and hold again.',
    instructions: ['Keep the airflow constant through the change.'],
    steps: seq([0, 7], 3000), repetitions: 2, transposeStep: 1, restMs: 3000 },
  { id: 'register-bridge', name: 'Register Bridge', category: 'register', difficulty: 3,
    description: 'A wide climb through your range and back, to smooth register changes.',
    instructions: ['Lighten your voice as you rise.', 'Do not push through a break; slow down instead.'],
    steps: seq([0, 2, 4, 7, 9, 12, 9, 7, 4, 2, 0], 700), repetitions: 2, transposeStep: 1, restMs: 2500 },
  { id: 'intonation-semitones', name: 'Semitone Steps', category: 'intonation', difficulty: 3,
    description: 'Small steps to train precise tuning.',
    instructions: ['Listen for the tiny difference between neighbouring notes.'],
    steps: seq([0, 1, 0, 1, 2, 1, 0], 1000), repetitions: 3, transposeStep: 2, restMs: 1500 },
  { id: 'agility-triplets', name: 'Quick Turns', category: 'agility', difficulty: 3,
    description: 'Short, quick note groups to build agility.',
    instructions: ['Stay light and relaxed; accuracy first, speed second.'],
    steps: seq([0, 2, 4, 2, 0], 450), repetitions: 3, transposeStep: 2, restMs: 1500 },
  { id: 'cooldown-descend', name: 'Gentle Descent', category: 'cooldown', difficulty: 1,
    description: 'Slowly step down five notes to settle your voice.',
    instructions: ['Sing very softly.', 'Let each note release gently.'],
    steps: seq([7, 5, 4, 2, 0], 1200), repetitions: 1, transposeStep: 0, restMs: 0 },
  { id: 'cooldown-low-tone', name: 'Easy Low Tone', category: 'cooldown', difficulty: 1,
    description: 'Two long, quiet notes in the lower half of your range.',
    instructions: ['Breathe out slowly and keep the sound gentle.'],
    steps: seq([0], 3000), repetitions: 2, transposeStep: 0, restMs: 2500 },
];

export const getExercise = (id: string) => EXERCISES.find((e) => e.id === id);

// ---------- singer range ----------

export interface SingerRange { lowMidi: number; highMidi: number; source: 'calibration' | 'voice-type' }

/**
 * The comfortable range exercises are fitted into. Uses the singer's calibrated comfort zone when it is sensible
 * (at least a fifth wide); otherwise the inner part of the typical range for their voice type.
 */
export function rangeForSinger(opts: { comfortLowHz?: number | null; comfortHighHz?: number | null; voiceType?: VoiceType | null }): SingerRange {
  const { comfortLowHz, comfortHighHz } = opts;
  if (comfortLowHz && comfortHighHz && comfortLowHz > 0 && comfortHighHz > comfortLowHz) {
    const low = Math.ceil(freqToMidi(comfortLowHz)); const high = Math.floor(freqToMidi(comfortHighHz));
    if (high - low >= 7) return { lowMidi: low, highMidi: high, source: 'calibration' };
  }
  const r = VOICE_TYPE_RANGES.find((v) => v.type === (opts.voiceType ?? 'Tenor')) ?? VOICE_TYPE_RANGES.find((v) => v.type === 'Tenor')!;
  // Typical range minus two semitones at each end: comfortable, not extreme. The table holds note-aligned frequencies
  // rounded to 2 decimals (82.41 for E2), so round to the nearest note; ceil/floor would wrongly trim a semitone.
  return { lowMidi: Math.round(freqToMidi(r.lowFreq)) + 2, highMidi: Math.round(freqToMidi(r.highFreq)) - 2, source: 'voice-type' };
}

// ---------- planning ----------

export interface PlannedNote {
  index: number; pass: number; midi: number; frequency: number; name: string; holdMs: number;
  /** pause before this note starts (rest between passes); 0 inside a pass */
  restBeforeMs: number;
}
export interface ExercisePlan {
  exercise: ExerciseDef; startMidi: number; passes: number; notes: PlannedNote[];
  lowMidi: number; highMidi: number;
  /** false when even a single pass is wider than the singer's range */
  fitsRange: boolean;
  /** rough duration: holds + rests + ~1.5 s per note to find the pitch (real sessions vary) */
  estimatedMs: number;
}

/** average time a singer needs to find a note; used only for length estimates */
export const FIND_ALLOWANCE_MS = 1500;

export const noteName = (midi: number) => { const n = nearestNote(midiToFreq(midi)); return n ? `${n.name}${n.octave}` : '?'; };

export function planExercise(def: ExerciseDef, range: SingerRange, opts: { maxPasses?: number } = {}): ExercisePlan {
  const offsets = def.steps.map((s) => s.offset);
  const passSpan = Math.max(...offsets) - Math.min(...offsets);
  const room = range.highMidi - range.lowMidi;
  const fitsRange = passSpan <= room;
  let passes = Math.max(1, Math.min(def.repetitions, opts.maxPasses ?? def.repetitions));
  const travel = (p: number) => (p - 1) * Math.abs(def.transposeStep);
  while (passes > 1 && passSpan + travel(passes) > room) passes--;

  // Shift so the whole exercise (all passes) is centred in the range; if it cannot fit, anchor at the lowest comfortable note.
  const offsetsAll: number[] = [];
  for (let p = 0; p < passes; p++) for (const o of offsets) offsetsAll.push(o + p * def.transposeStep);
  const allMin = Math.min(...offsetsAll), allMax = Math.max(...offsetsAll);
  const slack = room - (allMax - allMin);
  const startMidi = fitsRange ? range.lowMidi - allMin + Math.floor(slack / 2) : range.lowMidi - allMin;

  const notes: PlannedNote[] = [];
  for (let p = 0; p < passes; p++) {
    def.steps.forEach((s, i) => {
      const midi = startMidi + s.offset + p * def.transposeStep;
      notes.push({ index: notes.length, pass: p, midi, frequency: midiToFreq(midi), name: noteName(midi), holdMs: s.holdMs, restBeforeMs: i === 0 && p > 0 ? def.restMs : 0 });
    });
  }
  const estimatedMs = notes.reduce((sum, n) => sum + n.holdMs + n.restBeforeMs + FIND_ALLOWANCE_MS, 0);
  return { exercise: def, startMidi, passes, notes, lowMidi: Math.min(...notes.map((n) => n.midi)), highMidi: Math.max(...notes.map((n) => n.midi)), fitsRange, estimatedMs };
}

// ---------- guided routines ----------

export type RoutineLength = 'quick' | 'standard' | 'full';
/** The UI shows the length computed for the singer's range, not these names. */
export const ROUTINES: Record<RoutineLength, { label: string; ids: string[]; maxPasses?: number }> = {
  quick: { label: 'Quick session', ids: ['warmup-five-note', 'match-single', 'scale-arpeggio', 'sustain-long', 'cooldown-descend'] },
  standard: { label: 'Standard session', ids: ['warmup-five-note', 'match-single', 'match-thirds', 'scale-major', 'scale-arpeggio', 'sustain-long', 'intonation-semitones', 'cooldown-descend', 'cooldown-low-tone'] },
  full: { label: 'Full session', ids: ['warmup-five-note', 'match-single', 'match-thirds', 'scale-major', 'scale-arpeggio', 'sustain-long', 'sustain-fifth', 'register-bridge', 'intonation-semitones', 'agility-triplets', 'cooldown-descend', 'cooldown-low-tone'] },
};

/** Plans a routine for this singer. Exercises that cannot fit the singer's range are skipped (never forced out of range). */
export function buildRoutine(length: RoutineLength, range: SingerRange): { plans: ExercisePlan[]; skipped: string[]; estimatedMs: number } {
  const r = ROUTINES[length];
  const plans: ExercisePlan[] = []; const skipped: string[] = [];
  for (const id of r.ids) {
    const def = getExercise(id);
    if (!def) continue;
    const plan = planExercise(def, range, { maxPasses: r.maxPasses });
    if (plan.fitsRange) plans.push(plan); else skipped.push(def.name);
  }
  return { plans, skipped, estimatedMs: plans.reduce((s, p) => s + p.estimatedMs, 0) };
}
