/**
 * Offline-first persistence for user records.
 *
 * Contract:
 *  1. `enqueueRecord` writes to a durable per-user IndexedDB outbox FIRST. A record is
 *     never "saved" merely because a network call returned.
 *  2. The sync engine sends outbox items for the signed-in user only (account isolation).
 *  3. An item is deleted ONLY after the server confirms persistence (success, or the
 *     primary key already exists, which makes retries idempotent). Every other outcome
 *     keeps the item and records the error.
 *  4. One sync run at a time per tab (single-flight) and across tabs (Web Locks, when available).
 *  5. `navigator.onLine` is only a hint to try sooner; it never decides whether data is saved.
 */
import { supabase, isSupabaseConfigured } from './supabase';
import { saveAssessment, savePracticeSession } from './api';
import { ok, fail, type Result, type ApiError } from './result';
import { createDefaultOutbox, outboxKey, type OutboxItem, type OutboxStore, type RecordKind } from './outbox';
import { useSyncStatus } from '../store/syncStatus';
import { useStore } from '../store/useStore';
import type { VoiceAssessment, PracticeSession } from '../types';

export const MAX_ATTEMPTS = 12;
const BASE_DELAY_MS = 5_000;
const MAX_DELAY_MS = 5 * 60_000;
export const backoffDelay = (attempts: number) => Math.min(BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1), MAX_DELAY_MS);

export interface SyncDeps {
  getOutbox: () => Promise<OutboxStore>;
  getSessionUserId: () => Promise<string | null>;
  now: () => number;
  isConfigured: () => boolean;
  senders: Record<RecordKind, (payload: Record<string, unknown>) => Promise<Result<unknown>>>;
}

const defaultDeps = (): SyncDeps => {
  let outbox: Promise<OutboxStore> | null = null;
  return {
    getOutbox: () => (outbox ??= createDefaultOutbox()),
    getSessionUserId: async () => {
      try { return (await supabase.auth.getSession()).data.session?.user?.id ?? null; } catch { return null; }
    },
    now: () => Date.now(),
    isConfigured: () => isSupabaseConfigured,
    senders: {
      assessment: (p) => saveAssessment(p as unknown as VoiceAssessment),
      practice_session: (p) => savePracticeSession(p as unknown as PracticeSession),
    },
  };
};

let deps: SyncDeps = defaultDeps();
/** Test seam. */
export function setSyncDeps(partial: Partial<SyncDeps>) { deps = { ...deps, ...partial }; }
export function resetSyncDeps() { stopTimer(); deps = defaultDeps(); running = null; rerun = false; rerunForce = false; }

// ---------- status ----------

async function refreshStatus(extra: Partial<Parameters<ReturnType<typeof useSyncStatus.getState>['set']>[0]> = {}) {
  try {
    const outbox = await deps.getOutbox();
    const userId = (await deps.getSessionUserId()) ?? useStore.getState().user?.id ?? null;
    const items = userId ? await outbox.listByUser(userId) : [];
    useSyncStatus.getState().set({
      pending: items.filter(i => i.status === 'pending').length,
      failed: items.filter(i => i.status === 'failed').length,
      durable: outbox.durable,
      ...extra,
    });
  } catch (e) {
    console.warn('[Vocalizor] could not read outbox status', e);
  }
}
export const refreshSyncStatus = () => refreshStatus();

// ---------- enqueue ----------

export type EnqueueResult = Result<{ key: string; alreadyQueued: boolean }>;

export async function enqueueRecord(kind: RecordKind, userId: string, record: { id: string; user_id: string }): Promise<EnqueueResult> {
  if (!userId || !record?.id || record.user_id !== userId) {
    return fail({ kind: 'validation', retryable: false, message: 'This record does not belong to the signed-in account and was not saved.' });
  }
  const now = deps.now();
  const item: OutboxItem = {
    key: outboxKey(userId, kind, record.id), userId, kind, recordId: record.id,
    payload: { ...record } as Record<string, unknown>,
    status: 'pending', attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now,
  };
  try {
    const outbox = await deps.getOutbox();
    const inserted = await outbox.putIfAbsent(item);
    await refreshStatus();
    void syncNow();
    return ok({ key: item.key, alreadyQueued: !inserted });
  } catch (e) {
    const err: ApiError = { kind: 'storage', retryable: false, message: 'Could not save to this device. Free up storage or allow site data, then try again.', detail: e instanceof Error ? e.message : String(e) };
    console.error('[Vocalizor] outbox write failed', e);
    return fail(err);
  }
}

export const enqueueAssessment = (a: VoiceAssessment) => enqueueRecord('assessment', a.user_id, a);
export const enqueuePracticeSession = (s: PracticeSession) => enqueueRecord('practice_session', s.user_id, s);

/** Payloads still waiting for a user, so the UI can show them before they sync. */
export async function pendingPayloads<T>(userId: string, kind: RecordKind): Promise<T[]> {
  const outbox = await deps.getOutbox();
  return (await outbox.listByUser(userId)).filter(i => i.kind === kind).map(i => i.payload as T);
}

// ---------- sync ----------

export interface SyncSummary { synced: number; failed: number; retryLater: number; skipped: 'locked' | 'unconfigured' | 'no-session' | null }

let running: Promise<SyncSummary> | null = null;
let rerun = false;
let rerunForce = false;
let timer: ReturnType<typeof setTimeout> | null = null;
const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };

async function withTabLock<T>(fn: () => Promise<T>, onLocked: T): Promise<T> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager } | undefined)?.locks;
  if (!locks?.request) return fn();
  return locks.request('vocalizor-outbox-sync', { ifAvailable: true }, async (lock) => (lock ? fn() : onLocked)) as Promise<T>;
}

async function runOnce(force: boolean): Promise<SyncSummary> {
  const summary: SyncSummary = { synced: 0, failed: 0, retryLater: 0, skipped: null };
  if (!deps.isConfigured()) { summary.skipped = 'unconfigured'; await refreshStatus({ phase: 'unconfigured' }); return summary; }
  const userId = await deps.getSessionUserId();
  if (!userId) { summary.skipped = 'no-session'; await refreshStatus({ phase: 'waiting-auth' }); return summary; }

  const outbox = await deps.getOutbox();
  await refreshStatus({ phase: 'syncing' });
  const due = (await outbox.listByUser(userId))
    .filter(i => i.status === 'pending' && (force || i.nextAttemptAt <= deps.now()))
    .sort((a, b) => a.createdAt - b.createdAt);

  for (const queued of due) {
    const item = await outbox.get(queued.key); // re-read: it may have changed or been removed
    if (!item || item.status !== 'pending' || item.userId !== userId) continue;

    // Defense in depth: never send a payload that claims a different owner.
    if (item.payload.user_id !== userId) {
      await outbox.put({ ...item, status: 'failed', updatedAt: deps.now(), lastError: { kind: 'validation', message: 'Record owner does not match the account.' } });
      summary.failed++; continue;
    }

    const result = await deps.senders[item.kind](item.payload);
    if (result.ok) {
      await outbox.delete(item.key); // confirmed persisted: the ONLY place an item is removed by sync
      summary.synced++;
      useSyncStatus.getState().set({ lastSyncedAt: deps.now(), lastError: null });
      continue;
    }

    const attempts = item.attempts + 1;
    const exhausted = attempts >= MAX_ATTEMPTS;
    const permanent = !result.error.retryable || exhausted;
    await outbox.put({
      ...item, attempts, updatedAt: deps.now(),
      status: permanent ? 'failed' : 'pending',
      nextAttemptAt: permanent ? item.nextAttemptAt : deps.now() + backoffDelay(attempts),
      lastError: { kind: result.error.kind, message: result.error.message, detail: result.error.detail },
    });
    useSyncStatus.getState().set({ lastError: result.error.message });
    if (permanent) summary.failed++; else summary.retryLater++;
    if (result.error.kind === 'network') break; // the server is unreachable: stop hammering, retry later
  }
  return summary;
}

export function syncNow(opts: { force?: boolean } = {}): Promise<SyncSummary> {
  if (running) { rerun = true; rerunForce ||= !!opts.force; return running; }
  rerunForce = !!opts.force;
  running = (async () => {
    let summary: SyncSummary = { synced: 0, failed: 0, retryLater: 0, skipped: null };
    try {
      do {
        rerun = false;
        const force = rerunForce; rerunForce = false;
        summary = await withTabLock(() => runOnce(force), { synced: 0, failed: 0, retryLater: 0, skipped: 'locked' } as SyncSummary);
      } while (rerun);
    } catch (e) {
      console.error('[Vocalizor] sync run crashed; queued data is untouched', e);
    } finally {
      running = null;
      const phase = useSyncStatus.getState().phase;
      await refreshStatus({ phase: phase === 'syncing' ? 'idle' : phase });
      await scheduleNext();
    }
    return summary;
  })();
  return running;
}

async function scheduleNext() {
  stopTimer();
  try {
    const userId = await deps.getSessionUserId();
    if (!userId) return;
    const pending = (await (await deps.getOutbox()).listByUser(userId)).filter(i => i.status === 'pending');
    if (pending.length === 0) return;
    const next = Math.min(...pending.map(i => i.nextAttemptAt));
    timer = setTimeout(() => { void syncNow(); }, Math.max(1_000, next - deps.now()));
  } catch { /* status refresh already logs storage problems */ }
}

/** Put failed items back in the queue (manual Retry, or after the user signs in again). */
export async function requeueFailed(userId: string): Promise<number> {
  const outbox = await deps.getOutbox();
  const failed = (await outbox.listByUser(userId)).filter(i => i.status === 'failed');
  for (const i of failed) await outbox.put({ ...i, status: 'pending', attempts: 0, nextAttemptAt: deps.now(), updatedAt: deps.now() });
  await refreshStatus();
  return failed.length;
}

export async function retryNow(): Promise<SyncSummary> {
  const userId = await deps.getSessionUserId();
  if (userId) await requeueFailed(userId);
  return syncNow({ force: true });
}

/** Explicit user action only. Never called automatically (sign-out and account switches keep all items). */
export async function discardItem(key: string): Promise<void> {
  await (await deps.getOutbox()).delete(key);
  await refreshStatus();
}

// ---------- legacy migration ----------

/** Move items from the old localStorage `offlineQueue` into the durable outbox. Unmigratable items are kept. */
export async function migrateLegacyQueue(): Promise<{ migrated: number; kept: number }> {
  const legacy = useStore.getState().offlineQueue;
  if (!legacy.length) return { migrated: 0, kept: 0 };
  const outbox = await deps.getOutbox();
  const remaining: typeof legacy = [];
  let migrated = 0;
  for (const entry of legacy) {
    const kind: RecordKind | null = entry.action === 'saveAssessment' ? 'assessment' : entry.action === 'savePracticeSession' ? 'practice_session' : null;
    const d = entry.data as { id?: unknown; user_id?: unknown } | null;
    if (!kind || !d || typeof d.id !== 'string' || typeof d.user_id !== 'string') { remaining.push(entry); continue; }
    try {
      const now = deps.now();
      await outbox.putIfAbsent({
        key: outboxKey(d.user_id, kind, d.id), userId: d.user_id, kind, recordId: d.id,
        payload: { ...(d as Record<string, unknown>) }, status: 'pending', attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now,
      });
      migrated++;
    } catch { remaining.push(entry); }
  }
  useStore.setState({ offlineQueue: remaining });
  if (remaining.length) console.warn(`[Vocalizor] ${remaining.length} legacy queued item(s) could not be migrated and were kept.`);
  return { migrated, kept: remaining.length };
}

// ---------- lifecycle ----------

/** Wire triggers: reload, reconnect, tab becoming visible, auth changes. Returns a stop function. */
export function startSyncEngine(): () => void {
  const onOnline = () => { void syncNow({ force: true }); };
  const onVisible = () => { if (document.visibilityState === 'visible') void syncNow(); };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
      void (async () => { if (session?.user) await requeueFailed(session.user.id); await syncNow({ force: true }); })();
    } else if (event === 'SIGNED_OUT') {
      void refreshStatus({ phase: 'waiting-auth' });
    }
  });
  void (async () => { await migrateLegacyQueue(); await refreshStatus(); await syncNow(); })();
  return () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
    subscription.unsubscribe();
    stopTimer();
  };
}
