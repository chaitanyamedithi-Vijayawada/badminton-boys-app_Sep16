import { useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { DEMO_MODE } from '../lib/supabase';
import { DEMO_BLOCKED_EVENT, exitDemo } from '../lib/demo/mode';

// Shown only in guest demo mode: says this is a sample club, that nothing is
// saved, and gives a way back to the real login screen.
export default function DemoBanner() {
  const { showToast } = useApp();

  useEffect(() => {
    if (!DEMO_MODE) return;
    const onBlocked = () => showToast('That needs a real group account, so it is off in the demo.');
    window.addEventListener(DEMO_BLOCKED_EVENT, onBlocked);
    return () => window.removeEventListener(DEMO_BLOCKED_EVENT, onBlocked);
  }, [showToast]);

  if (!DEMO_MODE) return null;
  return (
    <div
      role="status"
      style={{
        flexShrink: 0,
        display: 'flex', alignItems: 'center', gap: 10,
        margin: '0 12px 6px', padding: '5px 6px 5px 10px',
        borderRadius: 12,
        background: 'rgba(251, 191, 36, 0.12)',
        border: '1px solid rgba(251, 191, 36, 0.35)',
        color: '#fde68a', fontSize: 12, lineHeight: 1.3,
      }}
    >
      <span aria-hidden style={{ fontSize: 14 }}>👀</span>
      <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        <strong style={{ color: '#fef3c7' }}>Demo</strong>
        <span style={{ opacity: 0.85 }}> · nothing is saved</span>
      </span>
      <button
        onClick={exitDemo}
        style={{
          flexShrink: 0, padding: '4px 10px', borderRadius: 8, cursor: 'pointer',
          border: '1px solid rgba(251, 191, 36, 0.5)', background: 'transparent',
          color: '#fef3c7', fontSize: 12, fontWeight: 600,
        }}
      >
        Exit demo
      </button>
    </div>
  );
}
