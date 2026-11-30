import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const auth = vi.hoisted(() => ({
  signUp: vi.fn(), signInWithPassword: vi.fn(), resetPasswordForEmail: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(),
  getSession: vi.fn(async () => ({ data: { session: null } })),
  handler: null as null | ((event: string, session: unknown) => Promise<void>),
}));
vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      signUp: auth.signUp, signInWithPassword: auth.signInWithPassword, resetPasswordForEmail: auth.resetPasswordForEmail, updateUser: auth.updateUser, signOut: auth.signOut, getSession: auth.getSession,
      onAuthStateChange: (h: (e: string, s: unknown) => Promise<void>) => { auth.handler = h; return { data: { subscription: { unsubscribe: vi.fn() } } }; },
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: null }) }) }), insert: async () => ({}) }),
  },
}));
vi.mock('../lib/userData', () => ({ hydrateUserData: vi.fn(async () => undefined) }));

import { useAuth } from './useAuth';
import { useAuthFlow } from '../store/authFlow';

beforeEach(() => { Object.values(auth).forEach((f) => typeof f === 'function' && 'mockReset' in f && (f as ReturnType<typeof vi.fn>).mockReset()); auth.getSession.mockResolvedValue({ data: { session: null } }); useAuthFlow.setState({ recovery: false }); });

describe('useAuth', () => {
  it('sign-up asks the user to confirm by email when Supabase starts no session, and sends the app origin as the redirect', async () => {
    auth.signUp.mockResolvedValue({ data: { session: null, user: { id: 'x' } }, error: null });
    const { result } = renderHook(() => useAuth());
    let out: { needsConfirmation: boolean } | undefined;
    await act(async () => { out = await result.current.signUp('a@example.test', 'secret1'); });
    expect(out).toEqual({ needsConfirmation: true });
    expect(auth.signUp).toHaveBeenCalledWith({ email: 'a@example.test', password: 'secret1', options: { emailRedirectTo: window.location.origin } });
  });
  it('sign-up needs no confirmation when a session is returned', async () => {
    auth.signUp.mockResolvedValue({ data: { session: { access_token: 't' }, user: { id: 'x' } }, error: null });
    const { result } = renderHook(() => useAuth());
    await act(async () => { expect((await result.current.signUp('a@example.test', 'secret1')).needsConfirmation).toBe(false); });
  });
  it('surfaces sign-up and sign-in errors', async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: new Error('Password should be at least 6 characters') });
    auth.signInWithPassword.mockResolvedValue({ error: new Error('Invalid login credentials') });
    const { result } = renderHook(() => useAuth());
    await act(async () => { await expect(result.current.signUp('a@example.test', 'x')).rejects.toThrow(/at least 6/); });
    await act(async () => { await expect(result.current.signIn('a@example.test', 'wrong')).rejects.toThrow(/Invalid login/); });
  });
  it('password reset sends the link back to the app origin', async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    const { result } = renderHook(() => useAuth());
    await act(async () => { await result.current.resetPassword('a@example.test'); });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('a@example.test', { redirectTo: window.location.origin });
  });
  it('arriving from a reset email switches to the new-password flow; saving the password ends it', async () => {
    auth.updateUser.mockResolvedValue({ error: null });
    const { result } = renderHook(() => useAuth());
    await act(async () => { await auth.handler?.('PASSWORD_RECOVERY', null); });
    expect(useAuthFlow.getState().recovery).toBe(true);
    await act(async () => { await result.current.updatePassword('brand-new-1'); });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'brand-new-1' });
    expect(useAuthFlow.getState().recovery).toBe(false);
  });
  it('a failed password change keeps the recovery flow open', async () => {
    auth.updateUser.mockResolvedValue({ error: new Error('New password should be different') });
    useAuthFlow.setState({ recovery: true });
    const { result } = renderHook(() => useAuth());
    await act(async () => { await expect(result.current.updatePassword('same')).rejects.toThrow(/different/); });
    expect(useAuthFlow.getState().recovery).toBe(true);
  });
});
