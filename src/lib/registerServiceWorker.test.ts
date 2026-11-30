import { describe, it, expect, vi, afterEach } from 'vitest';
import { registerServiceWorker } from './registerServiceWorker';

afterEach(() => { vi.unstubAllGlobals(); });

describe('registerServiceWorker', () => {
  it('does nothing outside production builds', () => {
    const register = vi.fn(); vi.stubGlobal('navigator', { serviceWorker: { register } });
    registerServiceWorker({ prod: false }); expect(register).not.toHaveBeenCalled();
  });
  it('does nothing in browsers without service worker support', () => {
    vi.stubGlobal('navigator', {}); expect(() => registerServiceWorker({ prod: true })).not.toThrow();
  });
  it('registers /sw.js in production once the page has loaded', async () => {
    const register = vi.fn(async () => ({})); vi.stubGlobal('navigator', { serviceWorker: { register } });
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'complete' });
    registerServiceWorker({ prod: true });
    expect(register).toHaveBeenCalledWith('/sw.js');
  });
  it('a registration failure is logged, never thrown (the app still works online)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const register = vi.fn(async () => { throw new Error('blocked'); }); vi.stubGlobal('navigator', { serviceWorker: { register } });
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'complete' });
    registerServiceWorker({ prod: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled(); warn.mockRestore();
  });
});
