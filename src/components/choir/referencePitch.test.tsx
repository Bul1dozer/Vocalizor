import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const tone = vi.hoisted(() => ({ play: vi.fn<(f: number, ms?: number) => Promise<boolean>>(async () => true), stop: vi.fn(), playing: false, error: '' }));
vi.mock('../../hooks/useReferenceTone', () => ({ useReferenceTone: () => tone }));
import ReferencePitchPanel from './ReferencePitchPanel';

beforeEach(() => { tone.play.mockClear(); tone.stop.mockClear(); tone.playing = false; tone.error = ''; });
const renderPanel = () => render(<MemoryRouter><ReferencePitchPanel isDark /></MemoryRouter>);

describe('ReferencePitchPanel', () => {
  it('plays the selected note at its equal-tempered frequency', () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('Reference note'), { target: { value: '60' } }); // C4
    fireEvent.click(screen.getByText('Play note'));
    expect(tone.play.mock.calls[0][0]).toBeCloseTo(261.63, 1);
  });
  it('the tuning button plays A4 = 440 Hz and selects it', () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('Reference note'), { target: { value: '50' } });
    fireEvent.click(screen.getByText(/Tuning note A4/));
    expect(tone.play.mock.calls[0][0]).toBeCloseTo(440, 5);
    expect((screen.getByLabelText('Reference note') as HTMLSelectElement).value).toBe('69');
  });
  it('offers Stop while playing and calls stop', () => {
    tone.playing = true; renderPanel();
    fireEvent.click(screen.getByText('Stop')); expect(tone.stop).toHaveBeenCalled(); expect(screen.queryByText('Play note')).toBeNull();
  });
  it('is honest that it plays on this device only, and links to warm-ups that preselect the exercise', () => {
    renderPanel();
    expect(screen.getByText(/this device only/)).toBeTruthy();
    expect(screen.getByText('Major Scale').getAttribute('href')).toBe('/training?exercise=scale-major');
  });
  it('shows a failure to play instead of failing silently', () => {
    tone.error = 'This browser cannot play audio.'; renderPanel();
    expect(screen.getByRole('alert').textContent).toMatch(/cannot play audio/);
  });
  it('covers C2 to C6', () => {
    renderPanel();
    const opts = Array.from((screen.getByLabelText('Reference note') as HTMLSelectElement).options).map((o) => o.text);
    expect(opts[0]).toBe('C2'); expect(opts.at(-1)).toBe('C6'); expect(opts).toContain('A4');
  });
});
