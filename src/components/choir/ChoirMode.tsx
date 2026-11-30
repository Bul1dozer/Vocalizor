import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Plus, X, Copy, Mail } from 'lucide-react';
import { useStore } from '../../store/useStore';
import {
  createChoir, fetchChoirs, fetchChoirRoster, fetchChoirInvitations, createChoirInvitation, revokeChoirInvitation,
  updateMemberSection, removeChoirMember, setMyChoirSharing, buildInvitationLink,
} from '../../lib/api';
import { ok } from '../../lib/result';
import { extractInvitationToken } from '../../lib/invitation';
import ReferencePitchPanel from './ReferencePitchPanel';
import { CHOIR_SECTIONS } from '../../types';
import type { ChoirGroup, ChoirInvitation, ChoirRosterEntry, ChoirSection } from '../../types';

export default function ChoirMode() {
  const { theme, user } = useStore();
  const isDark = theme === 'dark';
  const navigate = useNavigate();
  const [choirs, setChoirs] = useState<ChoirGroup[]>([]);
  const [selected, setSelected] = useState<ChoirGroup | null>(null);
  const [roster, setRoster] = useState<ChoirRosterEntry[]>([]);
  const [invitations, setInvitations] = useState<ChoirInvitation[]>([]);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteSection, setInviteSection] = useState<ChoirSection>('Tenor');
  const [createdLink, setCreatedLink] = useState<{ link: string; email: string; expiresAt: string } | null>(null);
  const [pasted, setPasted] = useState('');

  const isAdmin = !!selected && selected.admin_user_id === user?.id;
  const card = `rounded-2xl p-4 transition-colors duration-300 ${isDark ? 'bg-gray-900 border border-gray-800' : 'bg-white border border-gray-200 shadow-lg'}`;
  const input = `rounded-lg px-3 py-2 text-sm border transition-colors duration-200 ${isDark ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const muted = isDark ? 'text-gray-500' : 'text-gray-400';

  useEffect(() => {
    let off = false;
    fetchChoirs().then((r) => { if (off) return; if (r.ok) setChoirs(r.data); else setError(r.error.message); });
    return () => { off = true; };
  }, [reload]);

  useEffect(() => {
    if (!selected) return;
    let off = false;
    const admin = selected.admin_user_id === user?.id;
    Promise.all([fetchChoirRoster(selected.id), admin ? fetchChoirInvitations(selected.id) : Promise.resolve(ok([] as ChoirInvitation[]))]).then(([rs, inv]) => {
      if (off) return;
      if (rs.ok) setRoster(rs.data); else setError(rs.error.message);
      if (inv.ok) setInvitations(inv.data); else setError(inv.error.message);
    });
    return () => { off = true; };
  }, [selected, user?.id, reload]);

  async function act<T>(run: () => Promise<{ ok: true; data: T } | { ok: false; error: { message: string } }>, after?: (d: T) => void) {
    setBusy(true); setError('');
    const r = await run();
    setBusy(false);
    if (!r.ok) { setError(r.error.message); return; }
    after?.(r.data);
    setReload((n) => n + 1);
  }

  const handleCreateChoir = () => {
    if (!user?.id || !newName.trim()) return;
    void act(() => createChoir(newName.trim(), user.id), (c) => { setShowCreate(false); setNewName(''); setSelected(c); setRoster([]); setInvitations([]); });
  };
  const handleInvite = () => {
    if (!selected || !inviteEmail.trim()) return;
    const email = inviteEmail.trim();
    void act(() => createChoirInvitation(selected.id, email, inviteSection), (c) => {
      setCreatedLink({ link: buildInvitationLink(window.location.origin, c.token), email, expiresAt: c.expiresAt });
      setInviteEmail('');
    });
  };
  const copyLink = async () => { try { await navigator.clipboard.writeText(createdLink?.link ?? ''); } catch { setError('Could not copy automatically. Select the link and copy it manually.'); } };
  const handleJoinPaste = () => {
    const t = extractInvitationToken(pasted);
    if (!t) { setError('That does not look like an invitation link or code.'); return; }
    navigate({ pathname: '/choir/join', hash: `#token=${t}` });
  };
  const select = (c: ChoirGroup | null) => { setSelected(c); setRoster([]); setInvitations([]); setCreatedLink(null); setError(''); };

  const sectionCounts = roster.reduce<Record<string, number>>((acc, m) => { acc[m.section] = (acc[m.section] || 0) + 1; return acc; }, {});
  const me = roster.find((m) => m.is_you);
  const pending = invitations.filter((i) => i.status === 'pending' && new Date(i.expires_at) > new Date());

  return (
    <div className="space-y-6 animate-[fade-in_0.4s_ease-out]">
      <div className="text-center">
        <h1 className={`font-[family-name:var(--font-display)] text-2xl font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>Choir Mode</h1>
        <p className={`text-sm mt-1 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Invite singers, assign sections, and keep their data private</p>
      </div>
      {error && <div role="alert" className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-2.5 text-sm text-red-500">{error}</div>}

      {!selected && (
        <>
          <div className="flex justify-center">
            <button onClick={() => setShowCreate(true)} className="flex items-center gap-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg px-5 py-2.5 text-sm font-medium transition-colors duration-200"><Plus className="w-4 h-4" /> Create Choir</button>
          </div>
          {showCreate && (
            <div className={card}>
              <div className="flex items-center justify-between mb-3">
                <h3 className={`text-sm font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>New Choir</h3>
                <button aria-label="Close" onClick={() => setShowCreate(false)} className={isDark ? 'text-gray-500 hover:text-gray-300' : 'text-gray-400 hover:text-gray-600'}><X className="w-4 h-4" /></button>
              </div>
              <div className="flex gap-2">
                <input aria-label="Choir name" type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Choir name" className={`flex-1 ${input}`} />
                <button disabled={busy} onClick={handleCreateChoir} className="rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white px-4 py-2 text-sm font-medium transition-colors duration-200">Create</button>
              </div>
            </div>
          )}
          <div className={card}>
            <h3 className={`text-sm font-medium mb-2 ${isDark ? 'text-white' : 'text-gray-900'}`}>Have an invitation?</h3>
            <div className="flex gap-2">
              <input aria-label="Invitation link or code" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste your invitation link or code" className={`flex-1 ${input}`} />
              <button onClick={handleJoinPaste} className="rounded-lg border border-primary-600 text-primary-600 px-4 py-2 text-sm font-medium">Open</button>
            </div>
          </div>
          <div className="space-y-3">
            {choirs.map((c) => (
              <button key={c.id} onClick={() => select(c)} className={`w-full text-left rounded-xl p-4 transition-colors duration-200 ${isDark ? 'bg-gray-900 border border-gray-800 hover:border-gray-700' : 'bg-white border border-gray-200 hover:border-gray-300 shadow-sm'}`}>
                <div className="flex items-center justify-between">
                  <div className={`font-medium ${isDark ? 'text-white' : 'text-gray-900'}`}>{c.name}</div>
                  <span className={`text-xs rounded-full px-2 py-0.5 border ${isDark ? 'border-gray-700 text-gray-400' : 'border-gray-200 text-gray-500'}`}>{c.admin_user_id === user?.id ? 'Admin' : 'Member'}</span>
                </div>
                <div className={`text-xs mt-1 ${muted}`}>Created {new Date(c.created_at).toLocaleDateString()}</div>
              </button>
            ))}
          </div>
          {choirs.length === 0 && !showCreate && <div className={`text-center py-12 ${muted}`}><Users className="w-12 h-12 mx-auto mb-3 opacity-30" /><p className="text-sm">No choirs yet. Create one, or open an invitation you received.</p></div>}
        </>
      )}

      {selected && (
        <div className="space-y-4">
          <button onClick={() => select(null)} className={`text-sm transition-colors duration-200 ${isDark ? 'text-primary-400 hover:text-primary-300' : 'text-primary-600 hover:text-primary-700'}`}>&larr; Back to choirs</button>
          <h2 className={`font-[family-name:var(--font-display)] text-xl font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>{selected.name}</h2>
          <div className="grid grid-cols-4 gap-3">
            {CHOIR_SECTIONS.map((section) => (
              <div key={section} className={`rounded-xl p-3 text-center transition-colors duration-300 ${isDark ? 'bg-gray-900 border border-gray-800' : 'bg-white border border-gray-200 shadow-sm'}`}>
                <div className={`text-xs font-medium ${muted}`}>{section}</div>
                <div className={`text-xl font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>{sectionCounts[section] || 0}</div>
              </div>
            ))}
          </div>

          <ReferencePitchPanel isDark={isDark} />

          {isAdmin && (
            <div className={`${card} space-y-3`}>
              <h3 className={`text-sm font-medium flex items-center gap-2 ${isDark ? 'text-white' : 'text-gray-900'}`}><Mail className="w-4 h-4" /> Invite a singer</h3>
              <p className={`text-xs ${muted}`}>The invitation can only be accepted by the account that signs in with this email address, once, within 7 days.</p>
              <div className="grid grid-cols-3 gap-2">
                <input aria-label="Singer email" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Singer email" className={`col-span-2 ${input}`} />
                <select aria-label="Section" value={inviteSection} onChange={(e) => setInviteSection(e.target.value as ChoirSection)} className={input}>{CHOIR_SECTIONS.map((s) => <option key={s}>{s}</option>)}</select>
              </div>
              <button disabled={busy || !inviteEmail.trim()} onClick={handleInvite} className="w-full rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white py-2 text-sm font-medium transition-colors duration-200">Create invitation link</button>
              {createdLink && (
                <div role="status" className={`rounded-lg p-3 space-y-2 text-xs ${isDark ? 'bg-gray-800 text-gray-300' : 'bg-gray-50 text-gray-700'}`}>
                  <div>Send this link to <strong>{createdLink.email}</strong>. It is shown <strong>only once</strong> and expires {new Date(createdLink.expiresAt).toLocaleDateString()}.</div>
                  <div className="flex gap-2"><input aria-label="Invitation link" readOnly value={createdLink.link} onFocus={(e) => e.currentTarget.select()} className={`flex-1 ${input}`} /><button aria-label="Copy link" onClick={copyLink} className="rounded-lg border px-3"><Copy className="w-4 h-4" /></button></div>
                </div>
              )}
              {pending.length > 0 && (
                <div className="space-y-1">
                  <div className={`text-xs font-medium ${muted}`}>Pending invitations</div>
                  {pending.map((i) => (
                    <div key={i.id} className="flex items-center justify-between text-sm">
                      <span className={isDark ? 'text-gray-300' : 'text-gray-700'}>{i.email} · {i.section}</span>
                      <button disabled={busy} onClick={() => void act(() => revokeChoirInvitation(i.id))} className="text-xs text-red-500 hover:underline">Revoke</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {roster.map((m) => (
            <div key={m.user_id} className={`flex items-center justify-between gap-3 p-3 rounded-xl transition-colors duration-300 ${isDark ? 'bg-gray-900 border border-gray-800' : 'bg-white border border-gray-200 shadow-sm'}`}>
              <div className="min-w-0">
                <div className={`text-sm font-medium truncate ${isDark ? 'text-white' : 'text-gray-900'}`}>{m.display_name}{m.is_you ? ' (you)' : ''}</div>
                <div className={`text-xs ${muted}`}>
                  {m.section}
                  {(isAdmin || m.is_you) && (m.voice_type ? ` · suggested ${m.voice_type}${m.confidence_score != null ? ` · heuristic score ${Math.round(m.confidence_score)}%` : ''}` : ' · voice summary not shared')}
                </div>
              </div>
              {isAdmin && (
                <div className="flex items-center gap-2">
                  <select aria-label={`Section for ${m.display_name}`} value={m.section} disabled={busy} onChange={(e) => void act(() => updateMemberSection(selected.id, m.user_id, e.target.value as ChoirSection))} className={input}>{CHOIR_SECTIONS.map((s) => <option key={s}>{s}</option>)}</select>
                  <button disabled={busy} onClick={() => { if (window.confirm(`Remove ${m.display_name} from ${selected.name}?`)) void act(() => removeChoirMember(selected.id, m.user_id)); }} className="text-xs text-red-500 hover:underline">Remove</button>
                </div>
              )}
            </div>
          ))}
          {roster.length === 0 && <div className={`text-center py-8 ${muted}`}><Users className="w-10 h-10 mx-auto mb-2 opacity-30" /><p className="text-sm">No singers yet.{isAdmin ? ' Invite your first singer above.' : ''}</p></div>}

          {me && (
            <div className={`${card} space-y-3`}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={!!me.voice_type} disabled={busy} onChange={(e) => void act(() => setMyChoirSharing(selected.id, e.target.checked))} className="mt-1" />
                <span className={isDark ? 'text-gray-300' : 'text-gray-700'}>Share my latest voice summary (suggested voice type and heuristic score) with this choir&apos;s admin. Other singers never see it. You can turn this off at any time.</span>
              </label>
              <button disabled={busy} onClick={() => { if (window.confirm(`Leave ${selected.name}?`)) void act(() => removeChoirMember(selected.id, me.user_id), () => select(null)); }} className="text-xs text-red-500 hover:underline">Leave this choir</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
