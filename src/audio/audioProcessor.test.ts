import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AudioProcessor, AudioError, classifyMediaError } from './audioProcessor';

// ---- controllable browser audio fakes ----
type Listener = () => void;
class FakeTrack {
  stopped = false; listeners = new Map<string, Set<Listener>>();
  stop() { this.stopped = true; }
  addEventListener(t: string, l: Listener) { (this.listeners.get(t) ?? this.listeners.set(t, new Set()).get(t)!).add(l); }
  removeEventListener(t: string, l: Listener) { this.listeners.get(t)?.delete(l); }
  emit(t: string) { this.listeners.get(t)?.forEach((l) => l()); }
}
let tracks: FakeTrack[]; let contexts: FakeContext[]; let frameQueue: Array<[number, FrameRequestCallback]>; let frameId: number;
let toneHz = 220; let analyserThrows = false;

class FakeContext {
  state = 'running'; sampleRate = 44100; closed = false; listeners = new Set<Listener>();
  constructor() { contexts.push(this); if (ctxFactoryError) throw ctxFactoryError; }
  resume = vi.fn(async () => { this.state = 'running'; });
  close = vi.fn(async () => { this.state = 'closed'; this.closed = true; });
  addEventListener(_: string, l: Listener) { this.listeners.add(l); }
  removeEventListener(_: string, l: Listener) { this.listeners.delete(l); }
  createMediaStreamSource() { return { connect() {}, disconnect: vi.fn() }; }
  createAnalyser() {
    return {
      fftSize: 0, smoothingTimeConstant: 0, frequencyBinCount: 1024, getFloatFrequencyData() {},
      getFloatTimeDomainData: (arr: Float32Array) => {
        if (analyserThrows) throw new Error('analyser exploded');
        for (let i = 0; i < arr.length; i++) arr[i] = 0.5 * Math.sin((2 * Math.PI * toneHz * i) / 44100);
      },
    };
  }
}
let ctxFactoryError: Error | null = null;
let getUserMedia: ReturnType<typeof vi.fn>;

const runFrames = (n: number) => { for (let i = 0; i < n; i++) { const next = frameQueue.shift(); if (!next) return; next[1](performance.now()); } };
const domErr = (name: string) => Object.assign(new Error(name), { name });

beforeEach(() => {
  tracks = []; contexts = []; frameQueue = []; frameId = 0; ctxFactoryError = null; analyserThrows = false; toneHz = 220;
  getUserMedia = vi.fn(async () => { const t = new FakeTrack(); tracks.push(t); return { getTracks: () => [t] } as unknown as MediaStream; });
  vi.stubGlobal('AudioContext', FakeContext);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, writable: true, value: { getUserMedia } });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frameQueue.push([++frameId, cb]); return frameId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frameQueue = frameQueue.filter(([i]) => i !== id); });
});
afterEach(() => vi.unstubAllGlobals());

describe('AudioProcessor start failures', () => {
  it('permission denied: typed error, and NO AudioContext is created', async () => {
    getUserMedia.mockRejectedValue(domErr('NotAllowedError'));
    await expect(new AudioProcessor().start(() => {})).rejects.toMatchObject({ code: 'permission-denied' });
    expect(contexts).toHaveLength(0);
  });
  it('no microphone', async () => {
    getUserMedia.mockRejectedValue(domErr('NotFoundError'));
    await expect(new AudioProcessor().start(() => {})).rejects.toMatchObject({ code: 'no-device' });
  });
  it('microphone busy', async () => {
    getUserMedia.mockRejectedValue(domErr('NotReadableError'));
    await expect(new AudioProcessor().start(() => {})).rejects.toMatchObject({ code: 'device-in-use' });
  });
  it('unsupported browser (no mediaDevices)', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, writable: true, value: undefined });
    await expect(new AudioProcessor().start(() => {})).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('AudioContext creation failure releases the microphone that was already granted', async () => {
    ctxFactoryError = new Error('too many contexts');
    await expect(new AudioProcessor().start(() => {})).rejects.toMatchObject({ code: 'context-failed' });
    expect(tracks[0].stopped).toBe(true);
  });
  it('every error carries a user-facing message and keeps the cause for diagnostics', () => {
    const e = classifyMediaError(domErr('NotAllowedError'));
    expect(e).toBeInstanceOf(AudioError);
    expect(e.userMessage).toMatch(/blocked/i);
    expect(e.cause).toBeDefined();
  });
});

describe('AudioProcessor lifecycle', () => {
  it('stop() releases tracks, closes the context, cancels the animation frame and stops callbacks', async () => {
    const p = new AudioProcessor(); const cb = vi.fn();
    await p.start(cb);
    runFrames(2);
    const calls = cb.mock.calls.length;
    p.stop();
    expect(tracks[0].stopped).toBe(true);
    expect(contexts[0].close).toHaveBeenCalled();
    expect(frameQueue).toHaveLength(0);
    runFrames(3);
    expect(cb.mock.calls.length).toBe(calls);
    expect(p.isActive()).toBe(false);
  });
  it('stop() is idempotent', async () => {
    const p = new AudioProcessor(); await p.start(() => {});
    p.stop(); expect(() => p.stop()).not.toThrow();
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
  });
  it('rejects a second start while active (no overlapping processors) and can restart after stop', async () => {
    const p = new AudioProcessor(); await p.start(() => {});
    await expect(p.start(() => {})).rejects.toMatchObject({ code: 'already-running' });
    expect(contexts).toHaveLength(1);
    p.stop(); await p.start(() => {});
    expect(contexts).toHaveLength(2);
  });
  it('stop() during the permission prompt cancels the start and releases the stream when it arrives', async () => {
    let release!: (s: MediaStream) => void;
    getUserMedia.mockImplementation(() => new Promise<MediaStream>((r) => { release = r; }));
    const p = new AudioProcessor(); const started = p.start(() => {});
    p.stop();
    const t = new FakeTrack(); tracks.push(t);
    release({ getTracks: () => [t] } as unknown as MediaStream);
    await expect(started).rejects.toMatchObject({ code: 'cancelled' });
    expect(t.stopped).toBe(true);
    expect(contexts).toHaveLength(0);
  });
  it('a disconnected microphone stops everything and reports device-lost', async () => {
    const p = new AudioProcessor(); const onError = vi.fn();
    await p.start(() => {}, { onError });
    tracks[0].emit('ended');
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'device-lost' }));
    expect(contexts[0].close).toHaveBeenCalled();
    expect(p.isActive()).toBe(false);
  });
  it('an exception inside the analysis loop is reported, not swallowed, and resources are released', async () => {
    const p = new AudioProcessor(); const onError = vi.fn();
    await p.start(() => {}, { onError });
    analyserThrows = true; runFrames(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'processing-failed' }));
    expect(tracks[0].stopped).toBe(true);
  });
});

describe('AudioProcessor readings', () => {
  it('keeps accuracy (nearest-note intonation) separate from measured stability', async () => {
    toneHz = 226; // ~47 cents above A3: nearly a quarter-tone off, but perfectly steady
    const p = new AudioProcessor(); const readings: Array<{ accuracy: number; stability?: number; cents: number }> = [];
    await p.start((r) => { if (r) readings.push(r); });
    runFrames(6);
    expect(readings.length).toBe(6);
    expect(readings[0].stability).toBeUndefined();   // not enough frames yet: no invented default
    expect(readings[1].stability).toBeUndefined();
    const last = readings[5];
    expect(last.stability).toBeGreaterThan(95);      // steady
    expect(last.accuracy).toBeLessThan(60);          // but off the nearest note
    expect(last.cents).toBeGreaterThan(40);          // sharp of A3
    p.stop();
  });
});
