import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioProcessor, AudioError } from '../audio/audioProcessor';
import { useMicStatus } from '../store/micStatus';
import type { PitchReading } from '../types';

export type AudioStatus = 'idle' | 'starting' | 'running' | 'error';

/**
 * Shared microphone lifecycle for Pitch Monitor, Calibration and Training:
 * one processor at a time, typed user-facing errors, and guaranteed release on stop/unmount.
 */
export function useAudioProcessor(options: { onError?: (e: AudioError) => void } = {}) {
  const onErrorRef = useRef(options.onError);
  useEffect(() => { onErrorRef.current = options.onError; });
  const processorRef = useRef<AudioProcessor | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const micCountedRef = useRef(false);
  const [status, setStatus] = useState<AudioStatus>('idle');
  const [error, setError] = useState<AudioError | null>(null);

  const setMic = useCallback((on: boolean) => {
    if (on === micCountedRef.current) return;
    micCountedRef.current = on;
    useMicStatus.getState().add(on ? 1 : -1);
  }, []);

  const release = useCallback(() => {
    processorRef.current?.stop();
    processorRef.current = null;
    busyRef.current = false;
    setMic(false);
  }, [setMic]);

  const stop = useCallback(() => {
    release();
    if (mountedRef.current) setStatus('idle');
  }, [release]);

  const start = useCallback(async (onPitch: (r: PitchReading | null) => void): Promise<boolean> => {
    if (busyRef.current) return false; // ignore repeated start clicks: never two processors
    busyRef.current = true;
    setError(null); setStatus('starting');
    const processor = new AudioProcessor();
    processorRef.current = processor;
    try {
      await processor.start(onPitch, {
        onError: (e) => { release(); if (mountedRef.current) { setError(e); setStatus('error'); onErrorRef.current?.(e); } },
      });
      if (!mountedRef.current) { release(); return false; }
      setMic(true); setStatus('running');
      return true;
    } catch (e) {
      release();
      const err = e instanceof AudioError ? e : new AudioError('unknown', e);
      if (err.code === 'cancelled') { if (mountedRef.current) setStatus('idle'); return false; }
      if (import.meta.env.DEV) console.warn('[Vocalizor/audio] start failed:', err.code, err.cause ?? '');
      if (mountedRef.current) { setError(err); setStatus('error'); }
      return false;
    }
  }, [release, setMic]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; release(); };
  }, [release]);

  return { status, error, isRunning: status === 'running', isStarting: status === 'starting', start, stop };
}
