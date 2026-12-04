import { useState } from 'react';
import { invokeFunction } from '../lib/auth';

// Profile footer: privacy/terms links and "Delete my account" (required by the
// App Store and Google Play for any app with sign-in).
export default function AccountLegal({ onDeleted, showToast }: {
  onDeleted: () => void;
  showToast: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    const typed = window.prompt(
      'Delete your CourtCrew account?\n\n'
      + 'This removes your login, Face ID, PIN, email, photo and push alerts, and takes you off the player list of every group you are in. '
      + 'Each group keeps its money records (top-ups and session charges) for its accounts. '
      + 'Settle any balance with your organiser first.\n\nType DELETE to confirm.',
    );
    if (typed?.trim().toUpperCase() !== 'DELETE') return;
    setBusy(true);
    try {
      const { data, error } = await invokeFunction<{ ok?: boolean; error?: string }>('account', {
        action: 'delete-account', confirm: 'DELETE',
      });
      if (error || !data?.ok) {
        const code = data?.error;
        showToast(code === 'last_admin'
          ? 'You are the only admin of a group. Make someone else an admin first.'
          : 'Could not delete your account. Please try again or ask an admin.');
        return;
      }
      showToast('Your account was deleted.');
      onDeleted();
    } finally {
      setBusy(false);
    }
  };

  const link = { color: '#64748b', fontSize: 11, textDecoration: 'underline' } as const;
  return (
    <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      <div style={{ display: 'flex', gap: 14 }}>
        <a href="/privacy.html" target="_blank" rel="noopener" style={link}>Privacy</a>
        <a href="/terms.html" target="_blank" rel="noopener" style={link}>Terms</a>
      </div>
      <button
        onClick={remove}
        disabled={busy}
        style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 11, cursor: 'pointer', opacity: busy ? 0.5 : 1 }}
      >
        {busy ? 'Deleting…' : 'Delete my account'}
      </button>
    </div>
  );
}
