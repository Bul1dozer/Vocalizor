/**
 * Calibration take analysis. Everything here is computed from the recorded readings;
 * no value is hard-coded. Thresholds are conservative starting points that have NOT yet been
 * tuned against real recordings (see docs/AUDIT.md), so they are exported and easy to adjust.
 */
import { centsBetween } from './pitchMath';

export interface CalibrationSample { frequency: number; clarity: number; timestamp: number }
export type TakeKind = 'sustained-low' | 'sustained-high' | 'speaking' | 'comfort';

export const CALIBRATION_LIMITS = {
  minClarity: 0.9,
  minHz: 50,
  maxHz: 1500,
  spikeSemitones: 7,
  maxRejectedRatio: 0.5,
  sustained: { minSamples: 30, minDurationMs: 1500, maxStdCents: 200 },
  ranged: { minSamples: 40, minDurationMs: 2000 },
  minVoiceSpanSemitones: 7,
} as const;

export interface TakeStats {
  kind: TakeKind;
  validCount: number; rejectedCount: number; durationMs: number;
  p10: number; p25: number; median: number; p75: number; p90: number;
  /** Std-dev of pitch around the median in cents (sustained takes only). */
  stdCents: number | null;
  /** 0-100 heuristic: 100 = no wobble, 0 = >= 100 cents std-dev. Sustained takes only. */
  stabilityScore: number | null;
}
export type TakeResult = { ok: true; stats: TakeStats; warnings: string[] } | { ok: false; issues: string[] };

const semis = (a: number, b: number) => 12 * Math.log2(a / b);
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

/** Drop frames that are unreliable (low clarity / out of range) and isolated one-frame jumps (octave or harmonic errors). */
export function cleanSamples(samples: CalibrationSample[]): { valid: CalibrationSample[]; rejected: number } {
  const L = CALIBRATION_LIMITS;
  const reliable = samples.filter((s) => Number.isFinite(s.frequency) && s.frequency >= L.minHz && s.frequency <= L.maxHz && s.clarity >= L.minClarity);
  const valid = reliable.filter((s, i) => {
    const prev = reliable[i - 1], next = reliable[i + 1];
    if (!prev || !next) return true;
    return !(Math.abs(semis(s.frequency, prev.frequency)) > L.spikeSemitones && Math.abs(semis(s.frequency, next.frequency)) > L.spikeSemitones);
  });
  return { valid, rejected: samples.length - valid.length };
}

export function analyzeTake(kind: TakeKind, samples: CalibrationSample[]): TakeResult {
  const L = CALIBRATION_LIMITS;
  const sustained = kind === 'sustained-low' || kind === 'sustained-high';
  const need = sustained ? L.sustained : L.ranged;
  const { valid, rejected } = cleanSamples(samples);
  const issues: string[] = [];

  if (samples.length === 0) return { ok: false, issues: ['No pitch was detected. Check that the microphone is on and sing or speak closer to it.'] };
  const durationMs = valid.length > 1 ? valid[valid.length - 1].timestamp - valid[0].timestamp : 0;

  if (rejected / samples.length > L.maxRejectedRatio) issues.push('The recording was too noisy or unclear to measure reliably. Try a quieter room and sing closer to the microphone.');
  if (valid.length < need.minSamples || durationMs < need.minDurationMs) {
    issues.push(`Too short: only ${(durationMs / 1000).toFixed(1)} s of clear pitch was captured. Hold for at least ${(need.minDurationMs / 1000).toFixed(1)} s.`);
  }

  const sorted = valid.map((s) => s.frequency).sort((a, b) => a - b);
  let stdCents: number | null = null; let stabilityScore: number | null = null;
  if (sorted.length > 0) {
    const median = percentile(sorted, 0.5);
    if (sustained) {
      const cents = valid.map((s) => centsBetween(s.frequency, median));
      stdCents = Math.sqrt(cents.reduce((a, c) => a + c * c, 0) / cents.length);
      stabilityScore = Math.round(100 * Math.max(0, 1 - stdCents / 100));
      if (stdCents > L.sustained.maxStdCents) issues.push('The pitch wandered too much for a held note. Try to hold one steady pitch.');
    }
  }
  if (issues.length) return { ok: false, issues };

  return {
    ok: true, warnings: [],
    stats: {
      kind, validCount: valid.length, rejectedCount: rejected, durationMs,
      p10: percentile(sorted, 0.1), p25: percentile(sorted, 0.25), median: percentile(sorted, 0.5), p75: percentile(sorted, 0.75), p90: percentile(sorted, 0.9),
      stdCents, stabilityScore,
    },
  };
}

export interface CalibrationInputs {
  lowest: TakeStats; highest: TakeStats; speaking: TakeStats; comfort: TakeStats;
}
export interface CalibrationDerived {
  lowestFreq: number; highestFreq: number; speakingLow: number; speakingHigh: number;
  comfortLow: number; comfortHigh: number;
  /** Measured: central half (25th-75th percentile) of the comfort take. */
  tessituraLowFreq: number; tessituraHighFreq: number;
  /** Mean of the two held-note takes' measured stability. */
  stabilityScore: number;
}
export type CalibrationValidation = { ok: true; derived: CalibrationDerived; warnings: string[] } | { ok: false; errors: string[] };

export function deriveCalibration(t: CalibrationInputs): CalibrationValidation {
  const L = CALIBRATION_LIMITS;
  const errors: string[] = []; const warnings: string[] = [];
  const lowestFreq = t.lowest.p10, highestFreq = t.highest.p90;

  if (!(lowestFreq < highestFreq)) errors.push('Your lowest note is not below your highest note. Please retake steps 1 and 2.');
  else if (semis(highestFreq, lowestFreq) < L.minVoiceSpanSemitones) errors.push('The measured range is narrower than a fifth, which is too small to classify. Retake steps 1 and 2 with clearly different low and high notes.');
  if (!(t.speaking.p10 <= t.speaking.p90)) errors.push('The speaking range could not be measured. Please retake step 3.');
  if (!(t.comfort.p10 <= t.comfort.p90)) errors.push('The comfort range could not be measured. Please retake step 4.');
  if (errors.length) return { ok: false, errors };

  if (semis(t.comfort.p90, t.comfort.p10) < 3) warnings.push('Your comfort-zone take covered less than three semitones; sing across more notes for a better estimate.');
  if (t.comfort.p10 < lowestFreq / 2 ** (1 / 12) || t.comfort.p90 > highestFreq * 2 ** (1 / 12)) warnings.push('Your comfort zone falls outside your lowest-to-highest range. Consider retaking the range steps.');

  return {
    ok: true, warnings,
    derived: {
      lowestFreq, highestFreq, speakingLow: t.speaking.p10, speakingHigh: t.speaking.p90,
      comfortLow: t.comfort.p10, comfortHigh: t.comfort.p90,
      tessituraLowFreq: t.comfort.p25, tessituraHighFreq: t.comfort.p75,
      stabilityScore: Math.round(((t.lowest.stabilityScore ?? 0) + (t.highest.stabilityScore ?? 0)) / 2),
    },
  };
}
