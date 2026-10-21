/**
 * Durable, per-user outbox for records waiting to be persisted to Supabase.
 * Backed by IndexedDB; falls back to memory (flagged `durable: false`) only when
 * IndexedDB is unavailable, so the UI can warn that data will not survive a reload.
 */
export type RecordKind = 'assessment' | 'practice_session';

export interface OutboxItem {
  /** `${userId}|${kind}|${recordId}`: enqueueing the same record twice is a no-op. */
  key: string;
  userId: string;
  kind: RecordKind;
  recordId: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'failed';
  attempts: number;
  createdAt: number;
  updatedAt: number;
  nextAttemptAt: number;
  lastError?: { kind: string; message: string; detail?: string };
}

export interface OutboxStore {
  readonly durable: boolean;
  /** Returns false if an item with the same key already exists (nothing is overwritten). */
  putIfAbsent(item: OutboxItem): Promise<boolean>;
  put(item: OutboxItem): Promise<void>;
  get(key: string): Promise<OutboxItem | undefined>;
  delete(key: string): Promise<void>;
  listByUser(userId: string): Promise<OutboxItem[]>;
  listAll(): Promise<OutboxItem[]>;
}

export const outboxKey = (userId: string, kind: RecordKind, recordId: string) => `${userId}|${kind}|${recordId}`;

export function createMemoryOutbox(): OutboxStore {
  const map = new Map<string, OutboxItem>();
  const clone = <T,>(v: T): T => structuredClone(v);
  return {
    durable: false,
    async putIfAbsent(item) { if (map.has(item.key)) return false; map.set(item.key, clone(item)); return true; },
    async put(item) { map.set(item.key, clone(item)); },
    async get(key) { const v = map.get(key); return v ? clone(v) : undefined; },
    async delete(key) { map.delete(key); },
    async listByUser(userId) { return [...map.values()].filter(i => i.userId === userId).map(clone); },
    async listAll() { return [...map.values()].map(clone); },
  };
}

const STORE = 'outbox';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

export function createIndexedDbOutbox(dbName = 'vocalizor-outbox'): OutboxStore {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (!dbPromise) {
      dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(dbName, 1);
        r.onupgradeneeded = () => {
          const store = r.result.createObjectStore(STORE, { keyPath: 'key' });
          store.createIndex('userId', 'userId');
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => { dbPromise = null; reject(r.error); };
        r.onblocked = () => { dbPromise = null; reject(new Error('IndexedDB open blocked')); };
      });
    }
    return dbPromise;
  };
  const tx = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);

  return {
    durable: true,
    async putIfAbsent(item) {
      const store = await tx('readwrite');
      try { await req(store.add(item)); return true; }
      catch (e) {
        if ((e as DOMException)?.name === 'ConstraintError') return false;
        throw e;
      }
    },
    async put(item) { await req((await tx('readwrite')).put(item)); },
    async get(key) { return (await req((await tx('readonly')).get(key))) as OutboxItem | undefined; },
    async delete(key) { await req((await tx('readwrite')).delete(key)); },
    async listByUser(userId) { return (await req((await tx('readonly')).index('userId').getAll(userId))) as OutboxItem[]; },
    async listAll() { return (await req((await tx('readonly')).getAll())) as OutboxItem[]; },
  };
}

/** Prefer IndexedDB; if it is missing or cannot open, fall back to memory (non-durable). */
export async function createDefaultOutbox(): Promise<OutboxStore> {
  if (typeof indexedDB === 'undefined') return createMemoryOutbox();
  try {
    const store = createIndexedDbOutbox();
    await store.listAll(); // proves the DB opens
    return store;
  } catch (e) {
    console.warn('[Vocalizor] IndexedDB unavailable; offline queue will not survive reloads.', e);
    return createMemoryOutbox();
  }
}
