import { fetchAssessments, fetchPracticeSessions } from './api';
import { enqueueRecord, pendingPayloads } from './offlineSync';
import { useStore } from '../store/useStore';
import type { VoiceAssessment, PracticeSession } from '../types';

const inFlight = new Map<string, Promise<void>>();

function mergeById<T extends { id: string; created_at: string }>(...lists: T[][]): T[] {
  const map = new Map<string, T>();
  for (const list of lists) for (const item of list) if (!map.has(item.id)) map.set(item.id, item);
  return [...map.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * After sign-in: show remote history plus anything still waiting in the outbox, and re-queue
 * local records the server has never seen (e.g. saved before the outbox existed and silently lost).
 * Single-flight per user. Never deletes anything; on fetch failure local data is left as is.
 */
export function hydrateUserData(userId: string): Promise<void> {
  const existing = inFlight.get(userId);
  if (existing) return existing;
  const p = (async () => {
    const [remoteA, remoteS, pendA, pendS] = await Promise.all([
      fetchAssessments(userId), fetchPracticeSessions(userId),
      pendingPayloads<VoiceAssessment>(userId, 'assessment'), pendingPayloads<PracticeSession>(userId, 'practice_session'),
    ]);
    if (useStore.getState().user?.id !== userId) return; // user changed while loading
    const { assessments, practiceSessions } = useStore.getState();
    const ownA = assessments.filter(a => a.user_id === userId);
    const ownS = practiceSessions.filter(s => s.user_id === userId);

    if (remoteA.ok) {
      const known = new Set([...remoteA.data.map(a => a.id), ...pendA.map(a => a.id)]);
      for (const a of ownA) if (!known.has(a.id)) await enqueueRecord('assessment', userId, a);
    }
    if (remoteS.ok) {
      const known = new Set([...remoteS.data.map(s => s.id), ...pendS.map(s => s.id)]);
      for (const s of ownS) if (!known.has(s.id)) await enqueueRecord('practice_session', userId, s);
    }
    useStore.setState({
      assessments: mergeById(remoteA.ok ? remoteA.data : [], pendA, ownA),
      practiceSessions: mergeById(remoteS.ok ? remoteS.data : [], pendS, ownS),
    });
    const latest = useStore.getState().assessments[0];
    if (latest && !useStore.getState().currentVoiceType) useStore.getState().setCurrentVoiceType(latest.primary_voice_type);
  })().finally(() => inFlight.delete(userId));
  inFlight.set(userId, p);
  return p;
}
