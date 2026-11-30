import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AnalyticsDashboard from './AnalyticsDashboard';
import { useStore } from '../../store/useStore';
import { buildAssessment } from '../../audio/classifier';

const user = { id: 'u1', email: 'u@example.test', display_name: 'U', avatar_url: null, created_at: '', updated_at: '' };
const sessionRow = (over = {}) => ({ id: crypto.randomUUID(), user_id: 'u1', exercise_type: 'Major Scale', voice_type: 'Tenor' as const, duration_seconds: 300, notes_hit: 8, notes_missed: 2, accuracy_percentage: 80, avg_stability: 90, created_at: new Date().toISOString(), ...over });

beforeEach(() => { useStore.setState({ user, isAuthenticated: true, theme: 'dark', assessments: [], practiceSessions: [] }); });

describe('AnalyticsDashboard', () => {
  it('shows an empty state and no export button without data', () => {
    render(<AnalyticsDashboard />);
    expect(screen.getByText(/No data yet/)).toBeTruthy();
    expect(screen.queryByText(/Export my data/)).toBeNull();
    expect(screen.getAllByText('--').length).toBeGreaterThanOrEqual(2);       // no invented 0% scores
  });
  it('uses honest metric names and a weekly practice summary', () => {
    useStore.setState({ assessments: [buildAssessment('u1', 130, 500, 200, 350, 160, 250, 200, 340, 70)], practiceSessions: [sessionRow(), sessionRow({ duration_seconds: 600 })] });
    render(<AnalyticsDashboard />);
    expect(screen.getByText('Heuristic match score')).toBeTruthy();
    expect(screen.queryByText('Confidence')).toBeNull();
    expect(screen.getByText('Avg target accuracy')).toBeTruthy();
    expect(screen.getByText('15m · 1 day')).toBeTruthy();                       // last 7 days: 5 + 10 minutes on one day
    expect(screen.getByText(/semitones, lowest to highest note/)).toBeTruthy();
    expect(screen.getByText(/measured pitch steadiness instead/)).toBeTruthy();
  });
  it('a corrupt date no longer crashes the whole screen', () => {
    useStore.setState({ assessments: [{ ...buildAssessment('u1', 130, 500, 200, 350, 160, 250, 200, 340, 70), created_at: 'garbage' }], practiceSessions: [sessionRow({ created_at: '' })] });
    expect(() => render(<AnalyticsDashboard />)).not.toThrow();
    expect(screen.getAllByText('–').length).toBeGreaterThan(0);
  });
  it('exports only the signed-in user\'s data as a JSON download', async () => {
    useStore.setState({ assessments: [buildAssessment('u1', 130, 500, 200, 350, 160, 250, 200, 340, 70), buildAssessment('other', 100, 400, 150, 300, 120, 200, 150, 280, 60)], practiceSessions: [sessionRow(), sessionRow({ user_id: 'other' })] });
    let captured: Blob | null = null;
    const createObjectURL = vi.fn((b: Blob) => { captured = b; return 'blob:x'; }); const revoke = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    render(<AnalyticsDashboard />);
    fireEvent.click(screen.getByText('Export my data (JSON)'));
    expect(click).toHaveBeenCalled();
    const text = await (captured as unknown as Blob).text();
    const data = JSON.parse(text);
    expect(data.userId).toBe('u1'); expect(data.assessments).toHaveLength(1); expect(data.practiceSessions).toHaveLength(1);
    expect(data.assessments[0].user_id).toBe('u1'); expect(JSON.stringify(data)).not.toContain('"other"');
    click.mockRestore();
  });
});
