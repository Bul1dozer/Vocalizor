/** Registers the service worker in production builds only (never in dev, where it would cache stale code). */
export function registerServiceWorker(opts: { prod?: boolean } = {}): void {
  const prod = opts.prod ?? import.meta.env.PROD;
  if (!prod || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const register = () => navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('[Vocalizor] service worker registration failed; the app still works online.', e));
  if (document.readyState === 'complete') register(); else window.addEventListener('load', register, { once: true });
}
