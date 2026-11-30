import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';

const ctl = vi.hoisted(() => ({ cb: null as null | ((r: unknown) => void), failWith: null as null | { code: string; userMessage: string }, enqueued: [] as unknown[] }));

vi.mock('../../hooks/useAudioProcessor', async () => {
  const React = await import('react');
  return {
    useAudioProcessor: () => {
      const [status, setStatus] = React.useState<'idle' | 'starting' | 'running' | 'error'>('idle');
      const [error, setError] = React.useState<{ code: string; userMessage: string } | null>(null);
      return {
        status, error, isRunning: status === 'running', isStarting: status === 'starting',
        start: async (cb: (r: unknown) => void) => { if (ctl.failWith) { setError(ctl.failWith); setStatus('error'); return false; } ctl.cb = cb; setStatus('running'); return true; },
        stop: () => { ctl.cb = null; setStatus('idle'); },
      };
    },
  };
});
vi.mock('../../lib/offlineSync', () => ({
  enqueueAssessment: vi.fn(async (a: unknown) => { ctl.enqueued.push(a); return { ok: true, data: { key: 'k', alreadyQueued: false } }; }),
}));

import CalibrationWizard from './CalibrationWizard';
import { useStore } from '../../store/useStore';

const user = { id: 'u1', email: 'u1@example.test', display_name: 'U', avatar_url: null, created_at: '', updated_at: '' };
const reading = (frequency: number, timestamp: number, clarity = 0.97) => ({ frequency, clarity, note: 'X', octave: 3, accuracy: 100, cents: 0, timestamp });

/** Record one take: `freqAt(i)` gives the pitch of frame i; frames are 16 ms apart. */
async function record(durationMs: number, freqAt: (i: number) => number, clarity = 0.97) {
  await act(async () => { fireEvent.click(screen.getByText('Start Recording')); });
  act(() => { let i = 0; for (let t = 0; t <= durationMs; t += 16, i++) ctl.cb?.(reading(freqAt(i), 1000 + t, clarity)); });
  fireEvent.click(screen.getByText('Stop Recording'));
}
const next = () => fireEvent.click(screen.getByText('Next'));
const sweep = (lo: number, hi: number, n: number) => (i: number) => lo * (hi / lo) ** ((i % n) / n);

async function runWizard(highHz: number) {
  await record(3200, () => 130);               next();   // lowest, held steady
  await record(3200, () => highHz);            next();   // highest, held steady
  await record(5200, sweep(110, 180, 300));    next();   // speaking range
  await record(5200, sweep(150, 350, 300));    next();   // comfortable singing range
  next();                                                // review -> calculate
}

beforeEach(() => { ctl.cb = null; ctl.failWith = null; ctl.enqueued = []; useStore.setState({ user, isAuthenticated: true, theme: 'dark', assessments: [], calibrationData: null, currentVoiceType: null }); });

describe('CalibrationWizard (end to end with a controllable microphone)', () => {
  it('turns four good recordings into a voice estimate, labelled as a heuristic, and saves it', async () => {
    render(<CalibrationWizard />);
    await runWizard(500);
    expect(await screen.findByText(/Heuristic match score: \d+%/)).toBeTruthy();
    expect(screen.getByText(/not a probability, a clinical diagnosis/)).toBeTruthy();
    expect(screen.queryByText(/Confidence:/)).toBeNull();
    expect(screen.queryByTestId('comparison')).toBeNull();      // first assessment: nothing to compare
    expect(await screen.findByText(/Saved on this device and syncing/)).toBeTruthy();
    expect(ctl.enqueued).toHaveLength(1);
    const a = ctl.enqueued[0] as { user_id: string; lowest_freq: number; highest_freq: number; stability_score: number; primary_voice_type: string };
    expect(a.user_id).toBe('u1');
    expect(a.lowest_freq).toBeCloseTo(130, 0); expect(a.highest_freq).toBeCloseTo(500, 0);
    expect(a.stability_score).toBe(100);                         // a perfectly steady tone, MEASURED (not the old constant 70)
    expect(useStore.getState().assessments).toHaveLength(1);
    expect(useStore.getState().currentVoiceType).toBe(a.primary_voice_type);
    expect(useStore.getState().calibrationData?.tessituraLowFreq).toBeGreaterThan(150); // measured from the comfort take, not comfort x 1.1
  });

  it('retaking compares with the previous assessment and describes differences without claiming progress', async () => {
    render(<CalibrationWizard />);
    await runWizard(500);
    await screen.findByText(/Heuristic match score/);
    fireEvent.click(screen.getByText('Retake calibration'));
    await runWizard(500 * 2 ** (4 / 12));                       // the highest note is 4 semitones higher this time
    const box = await screen.findByTestId('comparison');
    expect(within(box).getByText(/Highest note: 4 semitones higher than last time/)).toBeTruthy();
    expect(within(box).getByText(/Lowest note: about the same/)).toBeTruthy();
    expect(within(box).getByText(/microphone, room/)).toBeTruthy();
    expect(box.textContent).not.toMatch(/improv|better|progress/i);
    expect(useStore.getState().assessments).toHaveLength(2);
    expect(ctl.enqueued).toHaveLength(2);
  });

  it('rejects a recording that is too short, explains why, and lets the user try again', async () => {
    render(<CalibrationWizard />);
    await record(300, () => 130);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too short/);
    expect(screen.getByText('Next').closest('button')!.hasAttribute('disabled')).toBe(true);
    await record(3200, () => 130);
    expect(screen.getByText(/Measured \d+ clear readings/)).toBeTruthy();
    expect(screen.getByText('Next').closest('button')!.hasAttribute('disabled')).toBe(false);
  });

  it('rejects a noisy recording instead of measuring garbage', async () => {
    render(<CalibrationWizard />);
    await record(3200, () => 130, 0.3);                         // low clarity: unreliable frames
    expect((await screen.findByRole('alert')).textContent).toMatch(/too noisy or unclear/);
  });

  it('refuses to classify a range that is reversed or narrower than a fifth and says what to retake', async () => {
    render(<CalibrationWizard />);
    await record(3200, () => 400);  next();                     // "lowest" is above "highest"
    await record(3200, () => 130);  next();
    await record(5200, sweep(110, 180, 300)); next();
    await record(5200, sweep(150, 350, 300)); next();
    next();
    expect((await screen.findByRole('alert')).textContent).toMatch(/lowest note is not below your highest note/);
    expect(screen.queryByText(/Heuristic match score/)).toBeNull();
    expect(ctl.enqueued).toHaveLength(0);
  });

  it('shows a clear message when the microphone is blocked and nothing is recorded', async () => {
    ctl.failWith = { code: 'permission-denied', userMessage: 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.' };
    render(<CalibrationWizard />);
    await act(async () => { fireEvent.click(screen.getByText('Start Recording')); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/blocked/);
  });
});
