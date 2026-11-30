import { Component, Suspense, type ErrorInfo, type ReactNode } from 'react';

export function PageLoading() {
  return <div role="status" aria-live="polite" className="py-16 text-center text-sm opacity-60">Loading…</div>;
}

/**
 * Catches render errors and failed lazy-chunk loads (for example an open tab after a new deploy replaced the hashed files,
 * or no connection on first visit to a screen) and offers a reload instead of leaving a blank page.
 */
export class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('[Vocalizor] screen failed to load or render', error, info.componentStack); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="max-w-md mx-auto my-16 rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center space-y-3">
        <h2 className="font-bold">This screen could not be loaded</h2>
        <p className="text-sm opacity-80">You may be offline, or the app was updated while this page was open. Reload to get the latest version.</p>
        <button onClick={() => window.location.reload()} className="rounded-lg bg-primary-600 hover:bg-primary-700 text-white px-4 py-2 text-sm font-medium">Reload</button>
      </div>
    );
  }
}

/** One boundary + suspense per screen so a failing screen never takes the whole layout down. */
export function Screen({ children }: { children: ReactNode }) {
  return <RouteErrorBoundary><Suspense fallback={<PageLoading />}>{children}</Suspense></RouteErrorBoundary>;
}
