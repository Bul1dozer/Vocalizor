import { useId, useState } from 'react';
import { Music } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';

type Mode = 'signin' | 'signup' | 'forgot';
const field = 'w-full rounded-lg px-3 py-2 text-sm border bg-gray-800 border-gray-700 text-white';
const labelCls = 'block text-xs font-medium text-gray-400 mb-1';

export default function AuthPage() {
  const { signUp, signIn, resetPassword } = useAuth();
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const emailId = useId(); const passwordId = useId();

  const switchMode = (m: Mode) => { setMode(m); setError(''); setNotice(''); };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setNotice(''); setLoading(true);
    try {
      if (mode === 'signup') {
        const { needsConfirmation } = await signUp(email, password);
        if (needsConfirmation) setNotice('Almost done: check your email for a confirmation link, then come back and sign in. If you already have an account, just sign in instead.');
      } else if (mode === 'forgot') {
        await resetPassword(email);
        setNotice('If an account exists for that address, we have sent a link to reset the password. Check your inbox (and spam folder).');
      } else await signIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    }
    setLoading(false);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-950 px-4">
      <div className="w-full max-w-sm space-y-6 animate-[fade-in_0.4s_ease-out]">
        <div className="text-center">
          <div className="flex justify-center mb-4"><Music className="w-12 h-12 text-primary-500" aria-hidden /></div>
          <h1 className="font-[family-name:var(--font-display)] text-2xl font-bold text-white">Vocalizor</h1>
          <p className="text-gray-400 text-sm mt-1">Discover your voice</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4 bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {error && <div role="alert" className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-2.5 text-sm text-red-500">{error}</div>}
          {notice && <div role="status" className="rounded-lg bg-green-500/10 border border-green-500/30 px-4 py-2.5 text-sm text-green-400">{notice}</div>}
          <div>
            <label htmlFor={emailId} className={labelCls}>Email</label>
            <input id={emailId} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required className={field} placeholder="you@example.com" />
          </div>
          {mode !== 'forgot' && (
            <div>
              <label htmlFor={passwordId} className={labelCls}>Password</label>
              <input id={passwordId} type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} className={field} placeholder="Min 6 characters" />
            </div>
          )}
          <button type="submit" disabled={loading} className="w-full rounded-lg bg-primary-600 hover:bg-primary-700 text-white py-2.5 text-sm font-medium transition-colors duration-200 disabled:opacity-50">
            {loading ? 'Please wait...' : mode === 'signup' ? 'Create Account' : mode === 'forgot' ? 'Send reset link' : 'Sign In'}
          </button>
          {mode === 'signin' && <button type="button" onClick={() => switchMode('forgot')} className="w-full text-sm text-gray-400 hover:text-gray-300">Forgot your password?</button>}
          <button type="button" onClick={() => switchMode(mode === 'signup' || mode === 'forgot' ? 'signin' : 'signup')} className="w-full text-sm text-primary-400 hover:text-primary-300 transition-colors duration-200">
            {mode === 'signup' ? 'Already have an account? Sign in' : mode === 'forgot' ? 'Back to sign in' : "Don't have an account? Sign up"}
          </button>
        </form>
      </div>
    </div>
  );
}
