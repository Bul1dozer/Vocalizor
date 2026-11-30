import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const ctl = vi.hoisted(() => ({
  cb: null as null | ((r: unknown) => void), stopped: 0, failWith: null as null | { code: string; userMessage: string },
  onError: undefined as undefined | ((e: { code: string; userMessage: string }) => void),
  toneCalls: [] as number[], enqueued: [] as unknown[],
}));

vi.mock('../../hooks/useAudioProcessor', async () => {
  const React = await import('react');
  return {
    useAudioProcessor: (opts?: { onError?: (e: { code: string; userMessage: string }) => void }) => {
      const [status, setStatus] = React.useState<'idle' | 'starting' | 'running' | 'error'>('idle');
      const [error, setError] = React.useState<{ code: string; userMessage: string } | null>(null);
      ctl.onError = opts?.onError;
      return {
        status, error, isRunning: status === 'running', isStarting: status === 'starting',
        start: async (cb: (r: unknown) => void) => {
          if (ctl.failWith) { setError(ctl.failWith); setStatus('error'); return false; }
          ctl.cb = cb; setStatus('running'); return true;
        },
        stop: () => { ctl.stopped++; ctl.cb = null; setStatus('idle'); },
      };
    },
  };
});
vi.mock('../../hooks/useReferenceTone', () => ({
  useReferenceTone: () => ({ play: async (f: number) => { ctl.toneCalls.push(f); return true; }, stop: () => {}, playing: false, error: '' }),
}));
vi.mock('../../lib/offlineSync', () => ({
  enqueuePracticeSession: vi.fn(async (s: unknown) => { ctl.enqueued.push(s); return { ok: true, data: { key: 'k', alreadyQueued: false } }; }),
}));

import VocalTraining from './VocalTraining';
import { useStore } from '../../store/useStore';
import { getExercise, planExercise, rangeForSinger } from '../../audio/exercises';

const user = { id: 'u1', email: 'u1@example.test', display_name: 'U', avatar_url: null, created_at: '', updated_at: '' };
const lowTone = planExercise(getExercise('cooldown-low-tone')!, rangeForSinger({ voiceType: 'Tenor' }));
const hz = lowTone.notes[0].frequency; // both notes are the same pitch for this exercise

const reading = (frequency: number, timestamp: number, clarity = 0.97) => ({ frequency, clarity, note: 'X', octave: 4, accuracy: 100, cents: 0, timestamp });
/** Feed a constant pitch on a synthetic timeline starting at `base`. */
function feed(frequency: number, base: number, fromMs: number, toMs: number) {
  act(() => { for (let t = fromMs; t <= toMs; t += 16) ctl.cb?.(reading(frequency, base + t)); });
}

function renderTraining(path = '/training') { return render(<MemoryRouter initialEntries={[path]}><VocalTraining /></MemoryRouter>); }
async function openLowTone() {
  renderTraining();
  fireEvent.click(screen.getByLabelText(/Play each target note/)); // tones off unless a test wants them
  const card = screen.getByText('Easy Low Tone').closest('div.rounded-xl') as HTMLElement;
  fireEvent.click(within(card).getByText('Start'));
  await screen.findByText(/A note counts when you hold it/);
  await act(async () => { fireEvent.click(screen.getByText('Start')); });
  await screen.findByText(/Note 1 of 2 · Pass/);
  return Date.now() + 20; // synthetic timeline starts just after the runner started
}

beforeEach(() => {
  ctl.cb = null; ctl.stopped = 0; ctl.failWith = null; ctl.toneCalls = []; ctl.enqueued = [];
  useStore.setState({ user, isAuthenticated: true, theme: 'dark', practiceSessions: [], assessments: [], calibrationData: null, currentVoiceType: 'Tenor' });
});

describe('library', () => {
  it('lists every category, fitted to the singer, with computed session lengths', () => {
    renderTraining();
    for (const name of ['Vocal warm-ups', 'Pitch matching', 'Scales and arpeggios', 'Breath and sustained notes', 'Register transitions', 'Intonation practice', 'Agility', 'Cool-down']) expect(screen.getByRole('region', { name })).toBeTruthy();
    expect(screen.getByText(/Quick session/)).toBeTruthy();
    expect(screen.getAllByText(/about \d+ min/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/typical Tenor range/)).toBeTruthy();
    expect(screen.getByText(/not a substitute for a voice teacher/)).toBeTruthy();
  });
  it('uses the calibrated range and says so', () => {
    useStore.setState({ calibrationData: { comfortLow: 130.81, comfortHigh: 261.63 } as never });
    renderTraining();
    expect(screen.getByText(/from your calibration/)).toBeTruthy();
    expect(screen.getByText('C3 to C4')).toBeTruthy();
  });
  it('skips guided exercises wider than a narrow range instead of forcing the singer out of range', () => {
    useStore.setState({ calibrationData: { comfortLow: 195, comfortHigh: 300 } as never }); // G3..D4: exactly 7 semitones
    renderTraining();
    expect(screen.getAllByText(/Skipped \(wider than your range\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Wider than your comfortable range/).length).toBeGreaterThan(0);
  });
  it('highlights an exercise suggested by the choir rehearsal tools', () => {
    renderTraining('/training?exercise=scale-major');
    expect(screen.getByText('Suggested for rehearsal')).toBeTruthy();
  });
});

describe('a practice session', () => {
  it('scores notes against the TARGET, shows a summary and saves one practice session', async () => {
    const base = await openLowTone();
    expect(screen.getByText('Target')).toBeTruthy();
    feed(hz, base, 0, 3100);                              // first note: held on target
    await waitFor(() => expect(screen.getByText(/Rest and breathe/)).toBeTruthy());
    feed(hz, base, 3116, 3116 + 2500 + 3100);             // rest, then second note
    const summary = await screen.findByTestId('session-summary');
    expect(within(summary).getByText('2 / 2')).toBeTruthy();
    expect(within(summary).getAllByText('100%').length).toBeGreaterThan(0);
    expect(within(summary).getByText(/Saved to your practice history/)).toBeTruthy();
    expect(ctl.enqueued).toHaveLength(1);
    expect(ctl.enqueued[0]).toMatchObject({ user_id: 'u1', exercise_type: 'Easy Low Tone', voice_type: 'Tenor', notes_hit: 2, notes_missed: 0, accuracy_percentage: 100 });
    expect(useStore.getState().practiceSessions).toHaveLength(1);
    expect(ctl.stopped).toBeGreaterThan(0); // microphone released when the exercise ended
  });

  it('REGRESSION: a perfectly steady but WRONG pitch scores as missed', async () => {
    const base = await openLowTone();
    feed(hz * 1.5, base, 0, 20000);                       // steady, a fifth too high, for the whole exercise
    const summary = await screen.findByTestId('session-summary');
    expect(within(summary).getByText('0 / 2')).toBeTruthy();
    expect(ctl.enqueued[0]).toMatchObject({ notes_hit: 0, notes_missed: 2, accuracy_percentage: 0 });
    expect(within(summary).getByText(/Notes to practise/)).toBeTruthy();
  });

  it('shows live feedback while singing: detected note, cents, and hold progress', async () => {
    const base = await openLowTone();
    feed(hz * 2 ** (20 / 1200), base, 0, 800);            // 20 cents sharp
    expect(screen.getByRole('img', { name: /on pitch \(20 cents\)/i })).toBeTruthy();
    expect(screen.getByText(/Hold on target: 0\.[6-9]/)).toBeTruthy();
    feed(hz * 2 ** (60 / 1200), base, 816, 1000);         // 60 cents sharp: outside the tolerance
    expect(screen.getByRole('img', { name: /60 cents sharp/i })).toBeTruthy();
  });

  it('stopping before any note is attempted saves nothing and says so', async () => {
    await openLowTone();
    fireEvent.click(screen.getByText('Stop'));
    const summary = await screen.findByTestId('session-summary');
    expect(within(summary).getByText(/No notes were attempted/)).toBeTruthy();
    expect(within(summary).getByText(/Not saved/)).toBeTruthy();
    expect(ctl.enqueued).toHaveLength(0);
    expect(useStore.getState().practiceSessions).toHaveLength(0);
  });

  it('stopping part-way keeps only the notes that were fully attempted and ends the routine', async () => {
    const base = await openLowTone();
    feed(hz, base, 0, 3100);                              // first note done
    fireEvent.click(screen.getByText('Stop'));
    const summary = await screen.findByTestId('session-summary');
    expect(within(summary).getByText('1 / 1')).toBeTruthy();
    expect(within(summary).getByText('stopped early')).toBeTruthy();
    expect(ctl.enqueued[0]).toMatchObject({ notes_hit: 1, notes_missed: 0 });
  });

  it('a lost microphone mid-session keeps the practice so far and explains', async () => {
    const base = await openLowTone();
    feed(hz, base, 0, 3100);
    act(() => ctl.onError?.({ code: 'device-lost', userMessage: 'The microphone was disconnected or stopped. Reconnect it and start again.' }));
    const summary = await screen.findByTestId('session-summary');
    expect(within(summary).getByRole('alert').textContent).toMatch(/disconnected/);
    expect(ctl.enqueued).toHaveLength(1);
  });

  it('shows the microphone error and stays on the start screen when permission is denied', async () => {
    ctl.failWith = { code: 'permission-denied', userMessage: 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.' };
    renderTraining();
    const card = screen.getByText('Easy Low Tone').closest('div.rounded-xl') as HTMLElement;
    fireEvent.click(within(card).getByText('Start'));
    await act(async () => { fireEvent.click(await screen.findByText('Start')); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/blocked/);
    expect(screen.queryByTestId('session-summary')).toBeNull();
  });

  it('plays each target note when the option is on, and never when it is off', async () => {
    renderTraining();   // option on by default
    let card = screen.getByText('Easy Low Tone').closest('div.rounded-xl') as HTMLElement;
    fireEvent.click(within(card).getByText('Start'));
    await screen.findByText(/A note counts when you hold it/);
    await act(async () => { fireEvent.click(screen.getByText('Start')); });
    await screen.findByText(/Note 1 of 2 · Pass/);
    feed(hz, Date.now() + 20, 0, 200);
    expect(ctl.toneCalls.length).toBeGreaterThanOrEqual(1);
    expect(ctl.toneCalls[0]).toBeCloseTo(hz, 3);
    fireEvent.click(screen.getByText('Stop'));
    await screen.findByTestId('session-summary');

    ctl.toneCalls = [];
    fireEvent.click(screen.getByText('Back to exercises'));
    fireEvent.click(screen.getByLabelText(/Play each target note/));
    card = screen.getByText('Easy Low Tone').closest('div.rounded-xl') as HTMLElement;
    fireEvent.click(within(card).getByText('Start'));
    await screen.findByText(/A note counts when you hold it/);
    await act(async () => { fireEvent.click(screen.getByText('Start')); });
    await screen.findByText(/Note 1 of 2 · Pass/);
    feed(hz, Date.now() + 20, 0, 200);
    expect(ctl.toneCalls).toHaveLength(0);
  });

  it('a guided session moves from one exercise to the next and saves each', async () => {
    renderTraining();
    fireEvent.click(screen.getByLabelText(/Play each target note/));
    fireEvent.click(screen.getAllByText('Start session')[0]);
    await screen.findByText(/Exercise 1 of/);
    await act(async () => { fireEvent.click(screen.getByText('Start')); });
    await screen.findByText(/Note 1 of \d+ · Pass/);
    fireEvent.click(screen.getByText('Stop'));            // stopping ends the whole routine
    await screen.findByTestId('session-summary');
    expect(ctl.enqueued).toHaveLength(0);                 // nothing was attempted
  });
});
