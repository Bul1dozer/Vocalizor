import { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { useStore } from '../store/useStore';
import { useAuthFlow } from '../store/authFlow';
import { hydrateUserData } from '../lib/userData';
import type { UserProfile } from '../types';

export function useAuth() {
  const { user, setUser } = useStore();

  useEffect(() => {
    async function fetchProfile(userId: string, email: string) {
      const { data } = await supabase.from('profiles').select('*').eq('id', userId).single();
      if (data) { setUser(data as UserProfile); }
      else {
        const p: UserProfile = { id: userId, email, display_name: null, avatar_url: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        await supabase.from('profiles').insert({ id: userId, email, display_name: null });
        setUser(p);
      }
      void hydrateUserData(userId);
    }
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) fetchProfile(session.user.id, session.user.email ?? '');
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') useAuthFlow.getState().setRecovery(true);   // arrived from a reset email: ask for a new password first
      if (session?.user) await fetchProfile(session.user.id, session.user.email ?? '');
      else setUser(null);
    });
    return () => subscription.unsubscribe();
  }, [setUser]);

  /**
   * Returns `needsConfirmation: true` when Supabase did not start a session (email confirmation is on). The UI must then tell the
   * user to check their inbox. The message is deliberately the same whether or not the address is already registered.
   */
  async function signUp(email: string, password: string): Promise<{ needsConfirmation: boolean }> {
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    if (error) throw error;
    return { needsConfirmation: !data.session };
  }
  async function signIn(email: string, password: string) { const { error } = await supabase.auth.signInWithPassword({ email, password }); if (error) throw error; }
  /** Always resolves the same way for the caller (no hint whether the address exists); real failures such as rate limits still throw. */
  async function resetPassword(email: string) { const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin }); if (error) throw error; }
  async function updatePassword(password: string) { const { error } = await supabase.auth.updateUser({ password }); if (error) throw error; useAuthFlow.getState().setRecovery(false); }
  async function signOut() { const { error } = await supabase.auth.signOut(); if (error) throw error; setUser(null); }

  return { user, signUp, signIn, signOut, resetPassword, updatePassword, isAuthenticated: !!user };
}
