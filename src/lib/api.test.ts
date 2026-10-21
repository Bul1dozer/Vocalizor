import { describe, it, expect, vi, beforeEach } from 'vitest';

const insert = vi.fn();
vi.mock('./supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { from: () => ({ insert }) },
}));

import { saveAssessment, savePracticeSession } from './api';
import { buildAssessment } from '../audio/classifier';

const assessment = buildAssessment('u1', 130, 500, 200, 350, 160, 250, 200, 340, 70);

beforeEach(() => { insert.mockReset(); });

describe('saveAssessment / savePracticeSession', () => {
  it('returns ok on success', async () => {
    insert.mockResolvedValue({ error: null, status: 201 });
    const r = await saveAssessment(assessment);
    expect(r).toEqual({ ok: true, data: { duplicate: false } });
    expect(insert.mock.calls[0][0].id).toBe(assessment.id);
  });

  it('returns a typed failure (not false) when the request fails', async () => {
    insert.mockResolvedValue({ error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 });
    const r = await saveAssessment(assessment);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.error.kind).toBe('network'); expect(r.error.retryable).toBe(true); }
  });

  it('treats a duplicate primary key as already persisted (idempotent retry)', async () => {
    insert.mockResolvedValue({ error: { code: '23505', message: 'duplicate key value violates unique constraint "voice_assessments_pkey"', details: 'Key (id)=(x) already exists.' }, status: 409 });
    const r = await saveAssessment(assessment);
    expect(r).toEqual({ ok: true, data: { duplicate: true } });
  });

  it('does NOT treat other unique violations as success', async () => {
    insert.mockResolvedValue({ error: { code: '23505', message: 'duplicate key value violates unique constraint "other_idx"', details: 'Key (user_id, day)=(a, b) already exists.' }, status: 409 });
    const r = await savePracticeSession({ id: 's', user_id: 'u1', exercise_type: 'x', voice_type: 'Tenor', duration_seconds: 1, notes_hit: 0, notes_missed: 0, accuracy_percentage: 0, avg_stability: 0, created_at: '' });
    expect(r.ok).toBe(false);
  });

  it('converts thrown exceptions into retryable failures', async () => {
    insert.mockImplementation(async () => { throw new Error('socket hang up'); });
    const r = await saveAssessment(assessment);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.retryable).toBe(true);
  });
});
