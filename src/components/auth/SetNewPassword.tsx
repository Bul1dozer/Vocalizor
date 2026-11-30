import { useId, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useAuthFlow } from '../../store/authFlow';

export const MIN_PASSWORD_LENGTH = 6;

/** Shown after the user follows a password-reset email: they are signed in but must choose a new password first. */
export default function SetNewPassword() {
  const { updatePassword } = useAuth();
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(''); const [loading, setLoading] = useState(false);
  const a = useId(); const b = useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError('');
    if (password.length < MIN_PASSWORD_LENGTH) { setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`); return; }
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setLoading(true);
    try { await updatePassword(password); } catch (err) { setError(err instanceof Error ? err.message : 'The password could not be changed. Please try again.'); }
    setLoading(false);
  }
  const field = 'w-full rounded-lg px-3 py-2 text-sm border bg-gray-800 border-gray-700 text-white';
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-950 px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 bg-gray-900 border border-gray-800 rounded-2xl p-6">
        <div className="text-center"><KeyRound className="w-10 h-10 mx-auto text-primary-500 mb-2" aria-hidden /><h1 className="text-xl font-bold text-white">Choose a new password</h1></div>
        {error && <div role="alert" className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-2.5 text-sm text-red-500">{error}</div>}
        <div><label htmlFor={a} className="block text-xs font-medium text-gray-400 mb-1">New password</label><input id={a} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required className={field} /></div>
        <div><label htmlFor={b} className="block text-xs font-medium text-gray-400 mb-1">Confirm new password</label><input id={b} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required className={field} /></div>
        <button type="submit" disabled={loading} className="w-full rounded-lg bg-primary-600 hover:bg-primary-700 text-white py-2.5 text-sm font-medium disabled:opacity-50">{loading ? 'Please wait...' : 'Save new password'}</button>
        <button type="button" onClick={() => useAuthFlow.getState().setRecovery(false)} className="w-full text-sm text-gray-400 hover:text-gray-300">Skip for now</button>
      </form>
    </div>
  );
}
