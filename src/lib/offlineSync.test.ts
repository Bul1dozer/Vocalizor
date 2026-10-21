import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createIndexedDbOutbox, outboxKey, type OutboxStore } from './outbox';
import {
  enqueueRecord, syncNow, requeueFailed, setSyncDeps, resetSyncDeps, migrateLegacyQueue, MAX_ATTEMPTS, backoffDelay, retryNow,
} from './offlineSync';
import { fail, ok, type Result } from './result';
import { useStore } from '../store/useStore';
import { useSyncStatus } from '../store/syncStatus';

let store: OutboxStore;
let dbCounter = 0;
let session: string | null;
let clock: number;
let sender: ReturnType<typeof vi.fn<(p: Record<string, unknown>) => Promise<Result<unknown>>>>;

const rec = (id: string, userId = 'userA') => ({ id, user_id: userId, value: 1 });
const netErr = () => fail({ kind: 'network', retryable: true, message: 'offline' });

beforeEach(() => {
  store = createIndexedDbOutbox(`test-outbox-${++dbCounter}`);
  session = 'userA';
  clock = 1_000_000;
  sender = vi.fn(async () => ok({ duplicate: false }));
  useStore.setState({ offlineQueue: [] });
  useSyncStatus.setState({ phase: 'idle', pending: 0, failed: 0 });
  setSyncDeps({
    getOutbox: async () => store, getSessionUserId: async () => session, now: () => clock, isConfigured: () => true,
    senders: { assessment: sender, practice_session: sender },
  });
});
afterEach(() => resetSyncDeps());

describe('outbox durability', () => {
  it('writes to durable storage before any network call, and survives a "reload"', async () => {
    session = null; // nothing can be sent
    const r = await enqueueRecord('assessment', 'userA', rec('a1'));
    expect(r.ok).toBe(true);
    expect(sender).not.toHaveBeenCalled();
    const reopened = createIndexedDbOutbox(`test-outbox-${dbCounter}`); // fresh handle = page reload
    expect((await reopened.listByUser('userA')).map(i => i.recordId)).toEqual(['a1']);
  });

  it('is idempotent: queueing the same record twice keeps one item', async () => {
    session = null;
    await enqueueRecord('assessment', 'userA', rec('a1'));
    const again = await enqueueRecord('assessment', 'userA', rec('a1'));
    expect(again.ok && again.data.alreadyQueued).toBe(true);
    expect(await store.listAll()).toHaveLength(1);
  });

  it('refuses a record that belongs to another account', async () => {
    const r = await enqueueRecord('assessment', 'userA', rec('a1', 'userB'));
    expect(r.ok).toBe(false);
    expect(await store.listAll()).toHaveLength(0);
  });
});

describe('sync outcomes', () => {
  it('removes an item only after the server confirms', async () => {
    await enqueueRecord('assessment', 'userA', rec('a1'));
    await syncNow();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(await store.listAll()).toHaveLength(0);
    expect(useSyncStatus.getState().pending).toBe(0);
  });

  it('REGRESSION: a failed request (returned, not thrown) never deletes the queued item', async () => {
    sender.mockResolvedValue(netErr());
    await enqueueRecord('assessment', 'userA', rec('a1'));
    await syncNow();
    const items = await store.listByUser('userA');
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe('pending');
    expect(items[0].attempts).toBe(1);
    expect(items[0].nextAttemptAt).toBe(clock + backoffDelay(1));
    expect(items[0].lastError?.kind).toBe('network');
    expect(useSyncStatus.getState().pending).toBe(1);
  });

  it('honours backoff unless a retry is forced', async () => {
    sender.mockResolvedValue(netErr());
    await enqueueRecord('assessment', 'userA', rec('a1'));
    await syncNow();
    sender.mockClear();
    await syncNow();                       // still inside the backoff window
    expect(sender).not.toHaveBeenCalled();
    sender.mockResolvedValue(ok({ duplicate: false }));
    await syncNow({ force: true });        // e.g. the browser fired `online`
    expect(sender).toHaveBeenCalledTimes(1);
    expect(await store.listAll()).toHaveLength(0);
  });

  it('stops after a network failure instead of hammering the server', async () => {
    sender.mockResolvedValue(netErr());
    session = null;
    await enqueueRecord('assessment', 'userA', rec('a1'));
    await enqueueRecord('assessment', 'userA', rec('a2'));
    session = 'userA';
    await syncNow({ force: true });
    expect(sender).toHaveBeenCalledTimes(1);
    expect(await store.listAll()).toHaveLength(2);
  });

  it('keeps permission failures as failed (never deleted) and can requeue them', async () => {
    sender.mockResolvedValue(fail({ kind: 'permission', retryable: false, message: 'denied' }));
    await enqueueRecord('assessment', 'userA', rec('a1'));
    await syncNow();
    expect((await store.listAll())[0].status).toBe('failed');
    expect(useSyncStatus.getState().failed).toBe(1);

    sender.mockResolvedValue(ok({ duplicate: false }));
    expect(await requeueFailed('userA')).toBe(1);
    await syncNow({ force: true });
    expect(await store.listAll()).toHaveLength(0);
  });

  it('moves an item to failed after the maximum number of retryable attempts, still kept', async () => {
    sender.mockResolvedValue(netErr());
    await enqueueRecord('assessment', 'userA', rec('a1'));
    for (let i = 0; i < MAX_ATTEMPTS; i++) await syncNow({ force: true });
    const [item] = await store.listAll();
    expect(item.status).toBe('failed');
    expect(item.attempts).toBe(MAX_ATTEMPTS);
  });

  it('treats an already-persisted record (duplicate primary key) as synced without duplicating', async () => {
    sender.mockResolvedValue(ok({ duplicate: true }));
    await enqueueRecord('assessment', 'userA', rec('a1'));
    await syncNow();
    expect(await store.listAll()).toHaveLength(0);
  });

  it('does not send a payload whose owner differs from the account', async () => {
    const now = clock;
    await store.put({ key: outboxKey('userA', 'assessment', 'x'), userId: 'userA', kind: 'assessment', recordId: 'x', payload: { id: 'x', user_id: 'userB' }, status: 'pending', attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now });
    await syncNow({ force: true });
    expect(sender).not.toHaveBeenCalled();
    expect((await store.listAll())[0].status).toBe('failed');
  });

  it('retryNow requeues failed items and syncs them', async () => {
    sender.mockResolvedValue(fail({ kind: 'validation', retryable: false, message: 'bad' }));
    await enqueueRecord('assessment', 'userA', rec('a1'));
    await syncNow();
    sender.mockResolvedValue(ok({ duplicate: false }));
    await retryNow();
    expect(await store.listAll()).toHaveLength(0);
  });
});

describe('single-flight', () => {
  it('runs one sync at a time and picks up items queued mid-run', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    let active = 0; let maxActive = 0;
    sender.mockImplementation(async () => { active++; maxActive = Math.max(maxActive, active); await gate; active--; return ok({ duplicate: false }); });

    await enqueueRecord('assessment', 'userA', rec('a1'));
    const runs = [syncNow(), syncNow(), syncNow()];
    await vi.waitFor(() => expect(sender).toHaveBeenCalledTimes(1));
    await enqueueRecord('assessment', 'userA', rec('a2')); // arrives while a run is in flight
    release();
    await Promise.all(runs);
    await syncNow();

    expect(maxActive).toBe(1);
    expect(sender).toHaveBeenCalledTimes(2); // each record sent exactly once
    expect(await store.listAll()).toHaveLength(0);
  });
});

describe('account isolation', () => {
  it("never sends another user's items and keeps them across sign-out and account switch", async () => {
    await enqueueRecord('assessment', 'userA', rec('a1'));
    sender.mockResolvedValue(netErr()); // A's item stays queued
    await syncNow({ force: true });

    session = null;                       // A signs out
    await syncNow({ force: true });
    expect(await store.listByUser('userA')).toHaveLength(1);

    session = 'userB';                    // B signs in on the same browser
    sender.mockReset(); sender.mockResolvedValue(ok({ duplicate: false }));
    await enqueueRecord('assessment', 'userB', rec('b1', 'userB'));
    await syncNow({ force: true });
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0][0].user_id).toBe('userB');
    expect(await store.listByUser('userA')).toHaveLength(1); // A's work was NOT discarded

    session = 'userA';                    // A returns
    await syncNow({ force: true });
    expect(await store.listByUser('userA')).toHaveLength(0);
  });

  it('status counts only the current account', async () => {
    session = null;
    await enqueueRecord('assessment', 'userA', rec('a1'));
    session = 'userB';
    await enqueueRecord('assessment', 'userB', rec('b1', 'userB'));
    sender.mockResolvedValue(netErr());
    await syncNow({ force: true });
    expect(useSyncStatus.getState().pending).toBe(1);
  });
});

describe('legacy queue migration', () => {
  it('moves valid items into the outbox and keeps unmigratable ones', async () => {
    useStore.setState({ offlineQueue: [
      { action: 'saveAssessment', data: rec('old1') },
      { action: 'mystery', data: { x: 1 } },
      { action: 'savePracticeSession', data: { id: 'p1' } }, // no user_id
    ] });
    const r = await migrateLegacyQueue();
    expect(r).toEqual({ migrated: 1, kept: 2 });
    expect((await store.listByUser('userA'))[0].recordId).toBe('old1');
    expect(useStore.getState().offlineQueue).toHaveLength(2);
  });
});
