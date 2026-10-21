import { describe, it, expect } from 'vitest';
import { analyzeTake, cleanSamples, deriveCalibration, type CalibrationSample, type TakeStats } from './calibration';

/** Synthetic voiced frames at ~60 fps with a given pitch function. */
const frames = (n: number, hz: (i: number) => number, clarity = 0.97): CalibrationSample[] =>
  Array.from({ length: n }, (_, i) => ({ frequency: hz(i), clarity, timestamp: i * 16.7 }));

describe('analyzeTake', () => {
  it('accepts a long steady hold and MEASURES stability (not a constant)', () => {
    const steady = analyzeTake('sustained-low', frames(120, () => 130));
    const wobbly = analyzeTake('sustained-low', frames(120, (i) => 130 * 2 ** (Math.sin(i / 3) * 60 / 1200)));
    expect(steady.ok && wobbly.ok).toBe(true);
    if (steady.ok && wobbly.ok) {
      expect(steady.stats.stabilityScore).toBe(100);
      expect(wobbly.stats.stabilityScore!).toBeLessThan(steady.stats.stabilityScore!);
      expect(wobbly.stats.stabilityScore).not.toBe(70);
    }
  });

  it('rejects empty, too short and too brief takes with clear reasons', () => {
    expect(analyzeTake('speaking', []).ok).toBe(false);
    const short = analyzeTake('sustained-high', frames(10, () => 500));
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.issues.join(' ')).toMatch(/Too short/);
  });

  it('rejects noisy takes (mostly low-clarity frames)', () => {
    const noisy = frames(200, () => 200, 0.4);
    const r = analyzeTake('comfort', noisy);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.join(' ')).toMatch(/noisy/);
  });

  it('rejects a held-note take whose pitch wanders by octaves', () => {
    const r = analyzeTake('sustained-low', frames(150, (i) => (Math.floor(i / 30) % 2 ? 260 : 130)));
    expect(r.ok).toBe(false);
  });

  it('computes percentiles of a range take', () => {
    const r = analyzeTake('comfort', frames(200, (i) => 200 + i)); // 200..399 Hz
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.stats.p10).toBeCloseTo(220, -1); expect(r.stats.p25).toBeLessThan(r.stats.p75); expect(r.stats.p90).toBeGreaterThan(r.stats.p75); }
  });
});

describe('cleanSamples', () => {
  it('drops isolated octave-jump spikes but keeps genuine note changes', () => {
    const s = frames(10, () => 200); s[5] = { ...s[5], frequency: 400 };
    expect(cleanSamples(s).valid).toHaveLength(9);
    const step = [...frames(5, () => 200), ...frames(5, () => 400).map((f) => ({ ...f, timestamp: f.timestamp + 100 }))];
    expect(cleanSamples(step).valid).toHaveLength(10);
  });
  it('drops out-of-range and non-finite readings', () => {
    const s = [...frames(5, () => 200), { frequency: NaN, clarity: 1, timestamp: 1 }, { frequency: 20, clarity: 1, timestamp: 2 }, { frequency: 2000, clarity: 1, timestamp: 3 }];
    expect(cleanSamples(s).valid).toHaveLength(5);
  });
});

const stats = (kind: TakeStats['kind'], lo: number, hi: number, stability: number | null = 80): TakeStats => ({
  kind, validCount: 100, rejectedCount: 0, durationMs: 3000, p10: lo, p25: lo + (hi - lo) * 0.25, median: (lo + hi) / 2, p75: lo + (hi - lo) * 0.75, p90: hi, stdCents: null, stabilityScore: stability,
});

describe('deriveCalibration', () => {
  const ok = () => ({ lowest: stats('sustained-low', 130, 131, 90), highest: stats('sustained-high', 499, 500, 70), speaking: stats('speaking', 110, 180), comfort: stats('comfort', 150, 350) });

  it('uses measured stability and measured tessitura', () => {
    const r = deriveCalibration(ok());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.derived.stabilityScore).toBe(80); // mean(90, 70)
      expect(r.derived.tessituraLowFreq).toBeCloseTo(200); // comfort p25
      expect(r.derived.tessituraHighFreq).toBeCloseTo(300); // comfort p75
      expect(r.derived.lowestFreq).toBe(130); expect(r.derived.highestFreq).toBe(500);
    }
  });
  it('rejects reversed ranges', () => {
    const t = ok(); t.lowest = stats('sustained-low', 600, 601); // "lowest" above "highest"
    const r = deriveCalibration(t);
    expect(r.ok).toBe(false);
  });
  it('rejects a range narrower than a fifth', () => {
    const t = ok(); t.highest = stats('sustained-high', 140, 141);
    const r = deriveCalibration(t);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/narrower/);
  });
  it('warns when the comfort zone is outside the measured range', () => {
    const t = ok(); t.comfort = stats('comfort', 300, 900);
    const r = deriveCalibration(t);
    expect(r.ok && r.warnings.length).toBeGreaterThan(0);
  });
});
