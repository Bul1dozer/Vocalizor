import type { PracticeSession, VoiceAssessment } from '../types';

/** Vocal range in semitones (musically meaningful; a difference in Hz is not). */
export function rangeSemitones(a: Pick<VoiceAssessment, 'lowest_freq' | 'highest_freq'>): number | null {
  if (!(a.lowest_freq > 0) || !(a.highest_freq > a.lowest_freq)) return null;
  return Math.round(12 * Math.log2(a.highest_freq / a.lowest_freq) * 10) / 10;
}

/** Date formatting that can never throw: bad or missing dates show a dash instead of crashing the screen. */
export function safeDate(iso: string | null | undefined, fmt: (d: Date) => string): string {
  if (!iso) return '–';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : fmt(d);
}

export interface WeeklySummary { sessions: number; minutes: number; activeDays: number }
/** Practice in the 7 days up to and including `now`. */
export function weeklySummary(sessions: PracticeSession[], now: Date = new Date()): WeeklySummary {
  const from = now.getTime() - 7 * 24 * 3600 * 1000;
  const recent = sessions.filter((s) => { const t = new Date(s.created_at).getTime(); return Number.isFinite(t) && t >= from && t <= now.getTime() + 60_000; });
  const days = new Set(recent.map((s) => new Date(s.created_at).toDateString()));
  return { sessions: recent.length, minutes: Math.round(recent.reduce((m, s) => m + s.duration_seconds, 0) / 60), activeDays: days.size };
}

export const EXPORT_VERSION = 1;
export interface ExportPayload {
  app: 'Vocalizor'; version: number; exportedAt: string; userId: string;
  note: string; assessments: VoiceAssessment[]; practiceSessions: PracticeSession[];
}
/** Everything the app holds about ONE user's vocal data. Rows belonging to anyone else are never included. */
export function buildExport(userId: string, assessments: VoiceAssessment[], sessions: PracticeSession[], now: Date = new Date()): ExportPayload {
  return {
    app: 'Vocalizor', version: EXPORT_VERSION, exportedAt: now.toISOString(), userId,
    note: 'Your own vocal assessments and practice sessions. confidence_score is a heuristic match score, not a probability. No audio recordings are collected or stored.',
    assessments: assessments.filter((a) => a.user_id === userId),
    practiceSessions: sessions.filter((s) => s.user_id === userId),
  };
}
export const exportFileName = (now: Date = new Date()) => `vocalizor-export-${now.toISOString().slice(0, 10)}.json`;
