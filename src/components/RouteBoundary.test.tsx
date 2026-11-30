import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { lazy } from 'react';
import { Screen } from './RouteBoundary';

afterEach(() => vi.restoreAllMocks());

describe('Screen (lazy chunk + error boundary)', () => {
  it('shows a loading state, then the screen', async () => {
    const Lazy = lazy(async () => ({ default: () => <div>loaded screen</div> }));
    render(<Screen><Lazy /></Screen>);
    expect(screen.getByRole('status').textContent).toMatch(/Loading/);
    await waitFor(() => expect(screen.getByText('loaded screen')).toBeTruthy());
  });
  it('a failed chunk load (offline / stale deploy) shows a reload prompt instead of a blank page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
    render(<Screen><Broken /></Screen>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/could not be loaded/);
    expect(screen.getByText('Reload')).toBeTruthy();
  });
  it('a render error is contained to the screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Boom = () => { throw new Error('boom'); };
    render(<div><span>layout stays</span><Screen><Boom /></Screen></div>);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('layout stays')).toBeTruthy();
  });
});
