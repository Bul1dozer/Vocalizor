import { useCallback, useEffect, useRef, useState } from 'react';
import { ReferenceTone, ReferenceToneError } from '../audio/referenceTone';

/** Reference tone with guaranteed cleanup on unmount. `play` never throws: failures become `error`. */
export function useReferenceTone() {
  const toneRef = useRef<ReferenceTone | null>(null);
  const mounted = useRef(true);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const get = () => (toneRef.current ??= new ReferenceTone());

  const stop = useCallback(() => { toneRef.current?.stop(); if (mounted.current) setPlaying(false); }, []);
  const play = useCallback(async (frequency: number, durationMs = 1200): Promise<boolean> => {
    setError('');
    try {
      await get().play(frequency, durationMs, () => { if (mounted.current) setPlaying(false); });
      if (mounted.current) setPlaying(true);
      return true;
    } catch (e) {
      if (mounted.current) { setPlaying(false); setError(e instanceof ReferenceToneError ? e.userMessage : 'The reference note could not be played.'); }
      return false;
    }
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; toneRef.current?.stop(); }; }, []);
  return { play, stop, playing, error };
}
