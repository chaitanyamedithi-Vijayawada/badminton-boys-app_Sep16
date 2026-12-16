import { useEffect, useState } from 'react';
import { useOnline } from '../hooks/useOnline';
import { getLastSync, onLastSyncChange } from '../lib/offlineCache';
import { DEMO_MODE } from '../lib/supabase';

function formatSync(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
}

// Shown while the device has no connection: the app is showing the copy saved
// on this phone, and changes (RSVP, "I paid") wait until it's back online.
export default function OfflineBanner() {
  const online = useOnline();
  const [lastSync, setSync] = useState(getLastSync);
  useEffect(() => onLastSyncChange(() => setSync(getLastSync())), []);

  if (online || DEMO_MODE) return null;
  const when = formatSync(lastSync);
  return (
    <div
      role="status"
      style={{
        flexShrink: 0,
        display: 'flex', alignItems: 'center', gap: 8,
        margin: '0 12px 6px', padding: '6px 10px',
        borderRadius: 12,
        background: 'rgba(148, 163, 184, 0.12)',
        border: '1px solid rgba(148, 163, 184, 0.35)',
        color: '#e2e8f0', fontSize: 12, lineHeight: 1.3,
      }}
    >
      <span aria-hidden style={{ fontSize: 14 }}>📶</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <strong>You're offline</strong>
        <span style={{ opacity: 0.8 }}>{when ? ` · last updated ${when}` : ' · showing saved info'}</span>
      </span>
    </div>
  );
}
