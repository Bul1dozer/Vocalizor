import { describe, it, expect, beforeEach, vi } from 'vitest';
import SW_SOURCE from '../../public/sw.js?raw';

type Handler = (e: Record<string, unknown>) => void;

/** Minimal in-memory Cache Storage. */
function makeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: Request | string) => (typeof r === 'string' ? new URL(r, 'https://app.test').href : r.url);
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return { add: async (r: Request | string) => { const res = await fetchImpl(r as Request); if (!res.ok) throw new Error('bad'); m.set(key(r), res); },
             put: async (r: Request | string, res: Response) => { m.set(key(r), res); }, match: async (r: Request | string) => m.get(key(r)) };
  };
  return {
    stores, open,
    match: async (r: Request | string) => { for (const m of stores.values()) { const hit = m.get(key(r)); if (hit) return hit.clone(); } return undefined; },
    keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n),
  };
}

/** Browsers resolve relative Request URLs against the worker's location; Node's Request does not. */
class BrowserLikeRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) { super(typeof input === 'string' ? new URL(input, 'https://app.test/').href : input, init); }
}

let fetchImpl: (r: Request) => Promise<Response>;
let handlers: Record<string, Handler>;
let caches: ReturnType<typeof makeCaches>;
let skipWaiting: ReturnType<typeof vi.fn>; let claim: ReturnType<typeof vi.fn>;

function loadWorker() {
  handlers = {}; caches = makeCaches(); skipWaiting = vi.fn(async () => undefined); claim = vi.fn(async () => undefined);
  const self = { addEventListener: (t: string, h: Handler) => { handlers[t] = h; }, skipWaiting, clients: { claim }, location: new URL('https://app.test/') };
  // Execute the real worker source with the service-worker globals it expects.
  new Function('self', 'caches', 'fetch', 'Request', 'Response', 'URL', SW_SOURCE)(self, caches, (r: Request) => fetchImpl(r), BrowserLikeRequest, Response, URL);
}

/** Dispatch a fetch event; returns the response the worker produced, or undefined if it did not respond. */
async function dispatch(url: string, init: { method?: string; mode?: RequestMode } = {}) {
  const request = new Request(url, { method: init.method ?? 'GET' });
  Object.defineProperty(request, 'mode', { value: init.mode ?? 'cors' });
  let responded: Promise<Response> | undefined; const waits: Promise<unknown>[] = [];
  handlers.fetch({ request, respondWith: (p: Promise<Response>) => { responded = p; }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
  const res = responded ? await responded : undefined; await Promise.all(waits);
  return res;
}
/** A same-origin fetch() in a browser yields type 'basic'; hand-made Responses are 'default', so label them like the browser does. */
const asBasic = (r: Response) => { Object.defineProperty(r, 'type', { value: 'basic' }); return r; };
const ok = (body: string, headers: Record<string, string> = {}) => asBasic(new Response(body, { status: 200, headers }));

beforeEach(() => { fetchImpl = async () => ok('<html>shell</html>'); loadWorker(); });

describe('install / activate', () => {
  it('precaches the app shell and activates immediately', async () => {
    const waits: Promise<unknown>[] = [];
    handlers.install({ waitUntil: (p: Promise<unknown>) => waits.push(p) }); await Promise.all(waits);
    expect(await caches.match('/')).toBeDefined(); expect(skipWaiting).toHaveBeenCalled();
  });
  it('a failed precache (offline during install) does not block installation', async () => {
    fetchImpl = async () => { throw new TypeError('offline'); };
    const waits: Promise<unknown>[] = [];
    handlers.install({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await expect(Promise.all(waits)).resolves.toBeDefined(); expect(skipWaiting).toHaveBeenCalled();
  });
  it('deletes only OLD vocalizor caches, never other sites\' caches, then claims clients', async () => {
    await caches.open('vocalizor-shell-v0'); await caches.open('vocalizor-assets-v0'); await caches.open('vocalizor-shell-v1'); await caches.open('some-other-app');
    const waits: Promise<unknown>[] = [];
    handlers.activate({ waitUntil: (p: Promise<unknown>) => waits.push(p) }); await Promise.all(waits);
    expect(await caches.keys()).toEqual(['vocalizor-shell-v1', 'some-other-app']);
    expect(claim).toHaveBeenCalled();
  });
});

describe('requests the worker must NOT touch', () => {
  it('ignores non-GET requests', async () => { expect(await dispatch('https://app.test/assets/a.js', { method: 'POST' })).toBeUndefined(); });
  it('ignores cross-origin requests (Supabase, fonts): API responses are never cached here', async () => {
    expect(await dispatch('https://abc.supabase.co/rest/v1/voice_assessments')).toBeUndefined();
    expect(await dispatch('https://fonts.googleapis.com/css2?family=Inter')).toBeUndefined();
    // The dangerous cases: foreign URLs that LOOK like static assets must still not be handled or cached.
    expect(await dispatch('https://fonts.gstatic.com/s/inter/v13/font.woff2')).toBeUndefined();
    expect(await dispatch('https://abc.supabase.co/storage/v1/object/public/avatars/me.png')).toBeUndefined();
    expect(await dispatch('https://cdn.example.net/assets/app.js')).toBeUndefined();
    expect(await dispatch('https://abc.supabase.co/auth/v1/user', { mode: 'navigate' })).toBeUndefined();
    expect([...caches.stores.values()].every((m) => m.size === 0)).toBe(true);
  });
  it('ignores the worker script itself and unrelated same-origin paths', async () => {
    expect(await dispatch('https://app.test/sw.js')).toBeUndefined();
    expect(await dispatch('https://app.test/some/api')).toBeUndefined();
  });
});

describe('navigation (network first, offline shell fallback)', () => {
  it('serves the network response and refreshes the cached shell', async () => {
    fetchImpl = async () => ok('<html>fresh</html>');
    const res = await dispatch('https://app.test/training', { mode: 'navigate' });
    expect(await res!.text()).toBe('<html>fresh</html>');
    expect(await (await caches.match('/'))!.text()).toBe('<html>fresh</html>');
  });
  it('offline: serves the cached shell for ANY app route, including an invitation deep link', async () => {
    fetchImpl = async () => ok('<html>shell</html>');
    await dispatch('https://app.test/', { mode: 'navigate' });
    fetchImpl = async () => { throw new TypeError('offline'); };
    for (const route of ['https://app.test/choir/join', 'https://app.test/training?exercise=scale-major']) {
      expect(await (await dispatch(route, { mode: 'navigate' }))!.text()).toBe('<html>shell</html>');
    }
  });
  it('offline with nothing cached: a clear 503 message, not a crash', async () => {
    fetchImpl = async () => { throw new TypeError('offline'); };
    const res = await dispatch('https://app.test/', { mode: 'navigate' });
    expect(res!.status).toBe(503); expect(await res!.text()).toMatch(/offline/i);
  });
  it('does not cache error pages or no-store responses as the shell', async () => {
    fetchImpl = async () => asBasic(new Response('oops', { status: 500 }));
    await dispatch('https://app.test/x', { mode: 'navigate' });
    fetchImpl = async () => ok('private', { 'Cache-Control': 'no-store' });
    await dispatch('https://app.test/y', { mode: 'navigate' });
    expect(await caches.match('/')).toBeUndefined();
  });
});

describe('static assets (cache first)', () => {
  it('fetches once, then serves hashed assets from cache without touching the network', async () => {
    let calls = 0; fetchImpl = async () => { calls++; return ok('console.log(1)'); };
    expect(await (await dispatch('https://app.test/assets/index-abc123.js'))!.text()).toBe('console.log(1)');
    expect(await (await dispatch('https://app.test/assets/index-abc123.js'))!.text()).toBe('console.log(1)');
    expect(calls).toBe(1);
  });
  it('also caches icons and the manifest', async () => {
    await dispatch('https://app.test/icon-192.png'); await dispatch('https://app.test/manifest.webmanifest');
    expect([...caches.stores.get('vocalizor-assets-v1')!.keys()]).toHaveLength(2);
  });
  it('never caches an opaque or cross-origin-typed response even when it looks successful', async () => {
    fetchImpl = async () => { const r = new Response('x', { status: 200 }); Object.defineProperty(r, 'type', { value: 'opaque' }); return r; };
    await dispatch('https://app.test/assets/odd.js');
    expect(caches.stores.get('vocalizor-assets-v1')?.size ?? 0).toBe(0);
  });
  it('never caches a failed asset response', async () => {
    fetchImpl = async () => asBasic(new Response('missing', { status: 404 }));
    await dispatch('https://app.test/assets/missing.js');
    expect(caches.stores.get('vocalizor-assets-v1')?.size ?? 0).toBe(0);
  });
});
