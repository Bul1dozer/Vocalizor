import { create } from 'zustand';

export type SyncPhase = 'idle' | 'syncing' | 'waiting-auth' | 'unconfigured';

export interface SyncStatusState {
  phase: SyncPhase;
  pending: number;
  failed: number;
  /** False when the outbox could only use memory (data would not survive a reload). */
  durable: boolean;
  lastSyncedAt: number | null;
  lastError: string | null;
  set: (patch: Partial<Omit<SyncStatusState, 'set'>>) => void;
}

/** Not persisted: always derived from the outbox. */
export const useSyncStatus = create<SyncStatusState>((set) => ({
  phase: 'idle', pending: 0, failed: 0, durable: true, lastSyncedAt: null, lastError: null,
  set: (patch) => set(patch),
}));
