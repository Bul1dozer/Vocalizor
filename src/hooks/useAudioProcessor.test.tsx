import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAudioProcessor } from './useAudioProcessor';
import { useMicStatus } from '../store/micStatus';

let tracks: Array<{ stopped: boolean; stop(): void; addEventListener(): void; removeEventListener(): void }>;
let getUserMedia: ReturnType<typeof vi.fn>;
let ctxClose: ReturnType<typeof vi.fn>;

class Ctx {
  state = 'running'; sampleRate = 44100;
  close = ctxClose; resume = async () => {}; addEventListener() {} removeEventListener() {}
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createAnalyser() { return { fftSize: 0, smoothingTimeConstant: 0, frequencyBinCount: 8, getFloatTimeDomainData() {}, getFloatFrequencyData() {} }; }
}

beforeEach(() => {
  tracks = []; ctxClose = vi.fn(async () => {}); useMicStatus.setState({ active: 0 });
  getUserMedia = vi.fn(async () => { const t = { stopped: false, stop() { this.stopped = true; }, addEventListener() {}, removeEventListener() {} }; tracks.push(t); return { getTracks: () => [t] } as unknown as MediaStream; });
  vi.stubGlobal('AudioContext', Ctx);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, writable: true, value: { getUserMedia } });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => vi.unstubAllGlobals());

describe('useAudioProcessor', () => {
  it('starts, shows the mic as active, and stops cleanly', async () => {
    const { result } = renderHook(() => useAudioProcessor());
    await act(async () => { expect(await result.current.start(() => {})).toBe(true); });
    expect(result.current.isRunning).toBe(true);
    expect(useMicStatus.getState().active).toBe(1);
    act(() => result.current.stop());
    expect(result.current.status).toBe('idle');
    expect(useMicStatus.getState().active).toBe(0);
    expect(tracks[0].stopped).toBe(true);
  });

  it('ignores repeated start clicks: only one microphone request is made', async () => {
    const { result } = renderHook(() => useAudioProcessor());
    await act(async () => { await Promise.all([result.current.start(() => {}), result.current.start(() => {}), result.current.start(() => {})]); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('releases the microphone when the component unmounts mid-recording', async () => {
    const { result, unmount } = renderHook(() => useAudioProcessor());
    await act(async () => { await result.current.start(() => {}); });
    unmount();
    expect(tracks[0].stopped).toBe(true);
    expect(ctxClose).toHaveBeenCalled();
    expect(useMicStatus.getState().active).toBe(0);
  });

  it('surfaces a permission error with a user-facing message and leaves no mic indicator on', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    const { result } = renderHook(() => useAudioProcessor());
    await act(async () => { expect(await result.current.start(() => {})).toBe(false); });
    expect(result.current.status).toBe('error');
    expect(result.current.error?.code).toBe('permission-denied');
    expect(result.current.error?.userMessage).toMatch(/blocked/i);
    expect(useMicStatus.getState().active).toBe(0);
  });

  it('allows a retry after an error', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    const { result } = renderHook(() => useAudioProcessor());
    await act(async () => { await result.current.start(() => {}); });
    await act(async () => { expect(await result.current.start(() => {})).toBe(true); });
    expect(result.current.error).toBeNull();
  });
});
