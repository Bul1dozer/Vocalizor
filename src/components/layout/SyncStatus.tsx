import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, AlertTriangle, Cloud } from 'lucide-react';
import { useSyncStatus } from '../../store/syncStatus';
import { retryNow } from '../../lib/offlineSync';

/** Visible synchronization state: pending, failed (with Retry), offline, or non-durable storage. */
export default function SyncStatus() {
  const { phase, pending, failed, durable, lastError } = useSyncStatus();
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  if (phase === 'unconfigured') return null;
  const base = 'flex items-center gap-1.5 text-xs rounded-full px-2.5 py-1 border';

  let content: React.ReactNode;
  if (failed > 0) {
    content = (
      <button type="button" onClick={() => void retryNow()} title={lastError ?? 'Some records could not be saved'} className={`${base} border-red-500/40 text-red-500 hover:bg-red-500/10`}>
        <AlertTriangle className="w-3.5 h-3.5" aria-hidden /> {failed} not saved · Retry
      </button>
    );
  } else if (phase === 'syncing') {
    content = <span className={`${base} border-primary-500/40 text-primary-500`}><RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden /> Syncing…</span>;
  } else if (pending > 0) {
    content = (
      <button type="button" onClick={() => void retryNow()} className={`${base} border-amber-500/40 text-amber-500 hover:bg-amber-500/10`}>
        <CloudOff className="w-3.5 h-3.5" aria-hidden /> {pending} waiting to sync{online ? ' · Retry' : ' (offline)'}
      </button>
    );
  } else if (!online) {
    content = <span className={`${base} border-gray-500/40 text-gray-500`}><CloudOff className="w-3.5 h-3.5" aria-hidden /> Offline</span>;
  } else if (phase === 'waiting-auth') {
    content = null;
  } else {
    content = <span className={`${base} border-transparent text-gray-500`} title="All changes are saved"><Cloud className="w-3.5 h-3.5" aria-hidden /> Saved</span>;
  }

  return (
    <div role="status" aria-live="polite" className="flex items-center gap-2">
      {!durable && <span className={`${base} border-amber-500/40 text-amber-500`} title="This browser blocked durable storage">Unsaved changes may be lost on reload</span>}
      {content}
    </div>
  );
}
