import { create } from 'zustand';
/** Number of components currently holding the microphone. Drives the visible "Mic on" indicator. */
export const useMicStatus = create<{ active: number; add: (d: 1 | -1) => void }>((set) => ({
  active: 0, add: (d) => set((s) => ({ active: Math.max(0, s.active + d) })),
}));
