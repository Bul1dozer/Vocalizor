import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { previewChoirInvitation, acceptChoirInvitation, declineChoirInvitation } from '../../lib/api';
import { extractInvitationToken } from '../../lib/invitation';

type Preview = { choirName: string; section: string; expiresAt: string };

/** Reads the token from the URL fragment, then removes it from the address bar and history entry. */
function takeTokenFromHash(): string | null {
  const token = extractInvitationToken(window.location.hash);
  if (token) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

export default function JoinChoir() {
  const { theme } = useStore();
  const isDark = theme === 'dark';
  const navigate = useNavigate();
  const [token] = useState<string | null>(takeTokenFromHash);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [declined, setDeclined] = useState(false);

  useEffect(() => {
    if (!token) return;
    let off = false;
    previewChoirInvitation(token).then((r) => { if (off) return; if (r.ok) setPreview(r.data); else setError(r.error.message); });
    return () => { off = true; };
  }, [token]);

  async function respond(accept: boolean) {
    if (!token) return;
    setBusy(true); setError('');
    const r = accept ? await acceptChoirInvitation(token, share) : await declineChoirInvitation(token);
    setBusy(false);
    if (!r.ok) { setError(r.error.message); return; }
    if (accept) navigate('/choir'); else setDeclined(true);
  }

  const card = `max-w-md mx-auto rounded-2xl p-6 space-y-4 ${isDark ? 'bg-gray-900 border border-gray-800 text-gray-200' : 'bg-white border border-gray-200 shadow-lg text-gray-800'}`;
  return (
    <div className={card}>
      <div className="text-center"><Users className="w-10 h-10 mx-auto mb-2 opacity-60" /><h1 className="text-xl font-bold">Choir invitation</h1></div>
      {!token && <p role="alert" className="text-sm text-red-500">This page needs an invitation link. Open the link you were sent, or paste it in Choir Mode.</p>}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {declined && <p className="text-sm">You declined the invitation.</p>}
      {preview && !declined && (
        <>
          <p className="text-sm">You have been invited to join <strong>{preview.choirName}</strong> in the <strong>{preview.section}</strong> section.</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} className="mt-1" />
            <span>Share my latest voice summary (suggested voice type and heuristic score) with the choir admin. Optional, and you can change it later.</span>
          </label>
          <div className="flex gap-3">
            <button disabled={busy} onClick={() => void respond(true)} className="flex-1 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white py-2 text-sm font-medium">Accept</button>
            <button disabled={busy} onClick={() => void respond(false)} className="flex-1 rounded-lg border py-2 text-sm font-medium">Decline</button>
          </div>
        </>
      )}
    </div>
  );
}
