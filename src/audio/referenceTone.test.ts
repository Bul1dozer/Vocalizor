import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ReferenceTone, ReferenceToneError, REFERENCE_TONE_GAIN } from './referenceTone';

let contexts: FakeCtx[]; let oscillators: Array<{ type: string; frequency: { value: number }; stop: ReturnType<typeof vi.fn>; started: boolean }>;
let gains: Array<{ peak: number }>; let resumeDelay: Promise<void> | null = null; let ctorThrows = false;

class FakeCtx {
  state = 'running'; currentTime = 0; destination = {}; close = vi.fn(async () => { this.state = 'closed'; });
  resume = vi.fn(async () => { if (resumeDelay) await resumeDelay; this.state = 'running'; });
  constructor() { if (ctorThrows) throw new Error('no audio'); contexts.push(this); if (suspended) this.state = 'suspended'; }
  createOscillator() {
    const o = { type: '', frequency: { value: 0 }, stop: vi.fn(), start() { o.started = true; }, connect() {}, disconnect() {}, started: false };
    oscillators.push(o); return o;
  }
  createGain() {
    const g = { peak: 0, gain: { setValueAtTime() {}, linearRampToValueAtTime(v: number) { g.peak = Math.max(g.peak, v); } }, connect() {} };
    gains.push(g); return g;
  }
}
let suspended = false;

beforeEach(() => { contexts = []; oscillators = []; gains = []; resumeDelay = null; ctorThrows = false; suspended = false; vi.useFakeTimers(); vi.stubGlobal('AudioContext', FakeCtx); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('ReferenceTone', () => {
  it('plays a sine at the requested frequency at a capped volume', async () => {
    const t = new ReferenceTone();
    await t.play(440, 1000);
    expect(oscillators[0]).toMatchObject({ type: 'sine', started: true }); expect(oscillators[0].frequency.value).toBe(440);
    expect(gains[0].peak).toBeLessThanOrEqual(REFERENCE_TONE_GAIN); expect(REFERENCE_TONE_GAIN).toBeLessThanOrEqual(0.2);
    expect(t.isPlaying()).toBe(true);
  });
  it('stops by itself after the duration, releases the AudioContext, and calls onEnd', async () => {
    const t = new ReferenceTone(); const onEnd = vi.fn();
    await t.play(440, 800, onEnd);
    vi.advanceTimersByTime(801);
    expect(onEnd).toHaveBeenCalled(); expect(t.isPlaying()).toBe(false); expect(contexts[0].close).toHaveBeenCalled();
  });
  it('a new tone replaces the old one and never leaves two contexts open', async () => {
    const t = new ReferenceTone();
    await t.play(220); await t.play(330);
    expect(contexts[0].close).toHaveBeenCalled(); expect(contexts[1].state).toBe('running'); expect(oscillators[1].frequency.value).toBe(330);
  });
  it('stop() is idempotent and cancels the pending end timer', async () => {
    const t = new ReferenceTone(); const onEnd = vi.fn();
    await t.play(440, 500, onEnd); t.stop(); expect(() => t.stop()).not.toThrow();
    vi.advanceTimersByTime(1000); expect(onEnd).not.toHaveBeenCalled(); expect(contexts[0].close).toHaveBeenCalledTimes(1);
  });
  it('stop() while the context is still resuming cancels the start and closes the context', async () => {
    suspended = true; let release!: () => void; resumeDelay = new Promise<void>((r) => { release = r; });
    const t = new ReferenceTone(); const p = t.play(440);
    t.stop(); release(); await p;
    expect(oscillators).toHaveLength(0); expect(contexts[0].close).toHaveBeenCalled(); expect(t.isPlaying()).toBe(false);
  });
  it('rejects frequencies outside the playable range with a user-facing message', async () => {
    const t = new ReferenceTone();
    await expect(t.play(5)).rejects.toBeInstanceOf(ReferenceToneError);
    await expect(t.play(Number.NaN)).rejects.toMatchObject({ userMessage: expect.stringMatching(/range/) });
  });
  it('reports an unsupported browser and a failing audio device cleanly', async () => {
    vi.stubGlobal('AudioContext', undefined);
    await expect(new ReferenceTone().play(440)).rejects.toMatchObject({ userMessage: expect.stringMatching(/cannot play audio/) });
    vi.stubGlobal('AudioContext', FakeCtx); ctorThrows = true;
    await expect(new ReferenceTone().play(440)).rejects.toMatchObject({ userMessage: expect.stringMatching(/could not be played/) });
  });
});
