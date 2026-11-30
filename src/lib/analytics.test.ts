import { describe, it, expect } from 'vitest';
import { rangeSemitones, safeDate, weeklySummary, buildExport, exportFileName } from './analytics';
import type { PracticeSession, VoiceAssessment } from '../types';

const sess = (daysAgo: number, seconds = 120, user = 'u1'): PracticeSession => ({ id: `s${daysAgo}${user}`, user_id: user, exercise_type: 'x', voice_type: 'Tenor', duration_seconds: seconds, notes_hit: 1, notes_missed: 0, accuracy_percentage: 100, avg_stability: 90, created_at: new Date(Date.UTC(2026, 10, 20, 12) - daysAgo * 86400000).toISOString() });
const NOW = new Date(Date.UTC(2026, 10, 20, 12, 30));

describe('rangeSemitones', () => {
  it('measures an octave as 12 semitones, and not in Hz', () => {
    expect(rangeSemitones({ lowest_freq: 110, highest_freq: 220 })).toBe(12);
    expect(rangeSemitones({ lowest_freq: 220, highest_freq: 440 })).toBe(12);            // same musical range, different Hz difference
    expect(rangeSemitones({ lowest_freq: 130.81, highest_freq: 523.25 })).toBe(24);
  });
  it('returns null for missing, zero or reversed data', () => {
    expect(rangeSemitones({ lowest_freq: 0, highest_freq: 400 })).toBeNull();
    expect(rangeSemitones({ lowest_freq: 400, highest_freq: 200 })).toBeNull();
  });
});

describe('safeDate', () => {
  it('formats valid dates and never throws on bad input', () => {
    expect(safeDate('2026-11-20T12:00:00Z', (d) => String(d.getUTCFullYear()))).toBe('2026');
    expect(safeDate('not a date', () => 'x')).toBe('–'); expect(safeDate('', () => 'x')).toBe('–'); expect(safeDate(undefined, () => 'x')).toBe('–');
  });
});

describe('weeklySummary', () => {
  it('counts only the last 7 days and sums minutes and distinct active days', () => {
    const w = weeklySummary([sess(0, 600), sess(0, 300), sess(3, 120), sess(6, 60), sess(8, 9999)], NOW);
    expect(w).toEqual({ sessions: 4, minutes: 18, activeDays: 3 });
  });
  it('ignores corrupt dates and an empty history', () => {
    expect(weeklySummary([{ ...sess(0), created_at: 'garbage' }], NOW)).toEqual({ sessions: 0, minutes: 0, activeDays: 0 });
    expect(weeklySummary([], NOW)).toEqual({ sessions: 0, minutes: 0, activeDays: 0 });
  });
});

describe('buildExport', () => {
  const a = (id: string, user: string) => ({ id, user_id: user } as VoiceAssessment);
  it('contains only the requesting user\'s rows and states what the data is', () => {
    const e = buildExport('u1', [a('1', 'u1'), a('2', 'u2')], [sess(0, 60, 'u1'), sess(1, 60, 'u2')], NOW);
    expect(e.assessments.map((x) => x.id)).toEqual(['1']); expect(e.practiceSessions).toHaveLength(1); expect(e.practiceSessions[0].user_id).toBe('u1');
    expect(e).toMatchObject({ app: 'Vocalizor', version: 1, userId: 'u1', exportedAt: NOW.toISOString() });
    expect(e.note).toMatch(/No audio recordings/); expect(e.note).toMatch(/heuristic/);
  });
  it('names the file with the date', () => { expect(exportFileName(NOW)).toBe('vocalizor-export-2026-11-20.json'); });
});
