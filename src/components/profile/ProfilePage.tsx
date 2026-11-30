import { useId, useState } from 'react';
import { User, LogOut, Save, KeyRound, ShieldCheck } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { useAuth } from '../../hooks/useAuth';
import { updateProfile } from '../../lib/api';
import { useSyncStatus } from '../../store/syncStatus';
import { MIN_PASSWORD_LENGTH } from '../auth/SetNewPassword';

export default function ProfilePage() {
  const { theme, user, currentVoiceType, assessments, practiceSessions } = useStore();
  const { signOut, updatePassword } = useAuth();
  const pending = useSyncStatus((st) => st.pending + st.failed);
  const nameId = useId(); const pwId = useId(); const pw2Id = useId();
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null); const [pwBusy, setPwBusy] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const isDark = theme === 'dark';
  const [displayName, setDisplayName] = useState(user?.display_name || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  async function handleSave() {
    if (!user?.id) return;
    setSaving(true); setSaveError('');
    const res = await updateProfile(user.id, { display_name: displayName });
    if (res.ok) { setSaved(true); setTimeout(() => setSaved(false), 2000); }
    else setSaveError(res.error.message);
    setSaving(false);
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault(); setPwMsg(null);
    if (pw.length < MIN_PASSWORD_LENGTH) { setPwMsg({ ok: false, text: `Use at least ${MIN_PASSWORD_LENGTH} characters.` }); return; }
    if (pw !== pw2) { setPwMsg({ ok: false, text: 'The two passwords do not match.' }); return; }
    setPwBusy(true);
    try { await updatePassword(pw); setPwMsg({ ok: true, text: 'Password changed.' }); setPw(''); setPw2(''); }
    catch (err) { setPwMsg({ ok: false, text: err instanceof Error ? err.message : 'The password could not be changed.' }); }
    setPwBusy(false);
  }
  async function handleSignOut() { setSignOutError(''); try { await signOut(); } catch (err) { setSignOutError(err instanceof Error ? err.message : 'Could not sign out. Please try again.'); } }

  const a = assessments[0];
  const totalPractice = practiceSessions.reduce((sum,s) => sum+s.duration_seconds, 0);

  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-[fade-in_0.4s_ease-out]">
      <div className="text-center">
        <h1 className={`font-[family-name:var(--font-display)] text-2xl font-bold ${isDark?'text-white':'text-gray-900'}`}>Profile</h1>
        <p className={`text-sm mt-1 ${isDark?'text-gray-400':'text-gray-500'}`}>Manage your account and voice profile</p>
      </div>
      <div className={`rounded-2xl p-6 transition-colors duration-300 ${isDark?'bg-gray-900 border border-gray-800':'bg-white border border-gray-200 shadow-lg'}`}>
        <div className="flex items-center gap-4">
          <div className={`w-16 h-16 rounded-full flex items-center justify-center ${isDark?'bg-primary-600/20':'bg-primary-50'}`}><User className="w-8 h-8 text-primary-500" /></div>
          <div className="flex-1">
            <label htmlFor={nameId} className={`text-xs font-medium ${isDark?'text-gray-500':'text-gray-400'}`}>Display Name</label>
            <input id={nameId} type="text" value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder="Enter your name" className={`w-full rounded-lg px-3 py-1.5 text-sm border mt-0.5 transition-colors duration-200 ${isDark?'bg-gray-800 border-gray-700 text-white':'bg-white border-gray-300 text-gray-900'}`} />
            <div className={`text-xs mt-1 ${isDark?'text-gray-500':'text-gray-400'}`}>{user?.email||'No email'}</div>
          </div>
        </div>
        <div className="flex items-center gap-2 mt-4">
          <button onClick={handleSave} disabled={saving} className="flex items-center gap-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 text-white px-4 py-2 text-sm font-medium transition-colors duration-200 disabled:opacity-50"><Save className="w-3.5 h-3.5" />{saved?'Saved!':saving?'Saving...':'Save Changes'}</button>
        </div>
        {saveError && <div role="alert" className="mt-3 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-500">{saveError}</div>}
      </div>
      <div className={`rounded-2xl p-6 transition-colors duration-300 ${isDark?'bg-gray-900 border border-gray-800':'bg-white border border-gray-200 shadow-lg'}`}>
        <h2 className={`font-[family-name:var(--font-display)] text-lg font-bold mb-4 ${isDark?'text-white':'text-gray-900'}`}>Voice Profile</h2>
        {a ? (
          <div className="grid grid-cols-2 gap-3">
            {[['Voice Type', currentVoiceType||a.primary_voice_type], ['Heuristic match score', `${a.confidence_score}%`], ['Range', `${a.lowest_note} - ${a.highest_note}`], ['Practice Time', `${Math.round(totalPractice/60)} min`]].map(([l,v]) => (
              <div key={l} className={`rounded-xl p-3 transition-colors duration-300 ${isDark?'bg-gray-800':'bg-gray-50'}`}>
                <div className={`text-xs ${isDark?'text-gray-500':'text-gray-400'}`}>{l}</div>
                <div className={`text-sm font-bold ${isDark?'text-white':'text-gray-900'}`}>{v}</div>
              </div>
            ))}
          </div>
        ) : <p className={`text-sm ${isDark?'text-gray-500':'text-gray-400'}`}>No voice profile yet. Complete the calibration wizard to get started.</p>}
      </div>
      <form onSubmit={handleChangePassword} className={`rounded-2xl p-6 space-y-3 transition-colors duration-300 ${isDark?'bg-gray-900 border border-gray-800':'bg-white border border-gray-200 shadow-lg'}`}>
        <h2 className={`font-[family-name:var(--font-display)] text-lg font-bold flex items-center gap-2 ${isDark?'text-white':'text-gray-900'}`}><KeyRound className="w-4 h-4" aria-hidden /> Change password</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <div><label htmlFor={pwId} className={`text-xs font-medium ${isDark?'text-gray-500':'text-gray-400'}`}>New password</label><input id={pwId} type="password" autoComplete="new-password" value={pw} onChange={e=>setPw(e.target.value)} className={`w-full rounded-lg px-3 py-1.5 text-sm border mt-0.5 ${isDark?'bg-gray-800 border-gray-700 text-white':'bg-white border-gray-300 text-gray-900'}`} /></div>
          <div><label htmlFor={pw2Id} className={`text-xs font-medium ${isDark?'text-gray-500':'text-gray-400'}`}>Confirm new password</label><input id={pw2Id} type="password" autoComplete="new-password" value={pw2} onChange={e=>setPw2(e.target.value)} className={`w-full rounded-lg px-3 py-1.5 text-sm border mt-0.5 ${isDark?'bg-gray-800 border-gray-700 text-white':'bg-white border-gray-300 text-gray-900'}`} /></div>
        </div>
        {pwMsg && <div role={pwMsg.ok ? 'status' : 'alert'} className={`rounded-lg px-3 py-2 text-sm border ${pwMsg.ok ? 'bg-green-500/10 border-green-500/30 text-green-500' : 'bg-red-500/10 border-red-500/30 text-red-500'}`}>{pwMsg.text}</div>}
        <button type="submit" disabled={pwBusy || !pw} className="rounded-lg bg-primary-600 hover:bg-primary-700 text-white px-4 py-2 text-sm font-medium disabled:opacity-50">{pwBusy ? 'Saving...' : 'Change password'}</button>
      </form>
      <div className={`rounded-2xl p-6 text-sm space-y-2 transition-colors duration-300 ${isDark?'bg-gray-900 border border-gray-800 text-gray-400':'bg-white border border-gray-200 shadow-lg text-gray-600'}`}>
        <h2 className={`font-[family-name:var(--font-display)] text-lg font-bold flex items-center gap-2 ${isDark?'text-white':'text-gray-900'}`}><ShieldCheck className="w-4 h-4" aria-hidden /> Your data</h2>
        <p>Vocalizor does <strong>not</strong> record or store audio. Your microphone is analysed live on this device; only the resulting numbers (range, scores, practice results) are saved to your account.</p>
        <p>Voice type and match scores are automated estimates, not a diagnosis. You choose whether a choir admin may see your summary, and you can withdraw that at any time. Download your data from the Analytics page.</p>
      </div>
      <div>
        <button onClick={handleSignOut} className={`flex items-center gap-2 w-full rounded-xl p-3 text-sm font-medium transition-colors duration-200 ${isDark?'bg-gray-900 border border-gray-800 text-gray-400 hover:bg-gray-800':'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50 shadow-sm'}`}><LogOut className="w-4 h-4" /> Sign Out</button>
        {pending > 0 && <p className={`text-xs mt-2 ${isDark?'text-gray-500':'text-gray-400'}`}>{pending} item{pending === 1 ? '' : 's'} not yet synced. {pending === 1 ? 'It stays' : 'They stay'} safely on this device and sync when you sign in again.</p>}
        {signOutError && <p role="alert" className="text-xs mt-2 text-red-500">{signOutError}</p>}
      </div>
    </div>
  );
}
