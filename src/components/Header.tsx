import { useState, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import ClubSwitcher from './clubs/ClubSwitcher';
import { homeAdmins } from '../lib/homeAdmins';
import { uploadAvatarFor, removeAvatarFor } from '../lib/avatar';
import { getPushStatus, enablePush, onPushStatusChange, type PushStatus } from '../lib/notifications';
import type { AlertKind, AlertPrefs } from '../lib/alertPrefs';

const ALERT_OPTIONS: { kind: AlertKind; label: string; hint: string }[] = [
  { kind: 'reminder',    label: 'Session reminder',   hint: 'The day before a session you said you\'re going to' },
  { kind: 'cancel_by',   label: 'Cancel-by warning',  hint: '2 hours before changes close' },
  { kind: 'waitlist',    label: 'Waitlist',           hint: 'When you get a spot, or move back to the waitlist' },
  { kind: 'low_balance', label: 'Low balance',        hint: 'When your wallet runs low' },
  { kind: 'payment',     label: 'Payments & charges', hint: 'Payment confirmed, session charges' },
];
import { makeInitials, THEMES, getSavedTheme, applyTheme, type ThemeId } from '../lib/constants';
import { Delete, Camera, Mail, X } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { canUseBiometrics, biometricLabel, hasPasskeyOnDevice, disablePasskeyOnDevice } from '../lib/passkeys';
import type { TabId } from '../types';
import { isRetiredTab } from '../lib/navGroups';
import AccountLegal from './AccountLegal';
import { isMascotEnabled, setMascotEnabled, playMascot } from '../lib/mascot';

const PAD = ['1','2','3','4','5','6','7','8','9','','0','⌫'];

function PinPad({ pin, onChange, length = 4 }: { pin: string; onChange: (p: string) => void; length?: number }) {
  const handleDigit = (d: string) => { if (pin.length < length) onChange(pin + d); };
  const handleDelete = () => onChange(pin.slice(0, -1));
  return (
    <div style={{ width: '100%', maxWidth: 220, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 12, marginBottom: 16 }}>
        {Array.from({ length }).map((_, i) => (
          <div key={i} style={{
            width: 12, height: 12, borderRadius: '50%',
            background: i < pin.length ? 'var(--accent)' : 'transparent',
            border: `2px solid ${i < pin.length ? 'var(--accent)' : '#334155'}`,
            transition: 'all 0.15s',
          }} />
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
        {PAD.map((key, i) => {
          if (key === '') return <div key={i} />;
          if (key === '⌫') return (
            <button key={i} onClick={handleDelete} style={{
              height: 44, borderRadius: 10, background: '#1e293b',
              border: '1px solid #334155', color: '#94a3b8',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}><Delete size={16} /></button>
          );
          return (
            <button key={i} onClick={() => handleDigit(key)} style={{
              height: 44, borderRadius: 10, background: '#1e293b',
              border: '1px solid #334155', color: '#f1f5f9',
              fontSize: 18, fontWeight: 600, cursor: 'pointer',
            }}>{key}</button>
          );
        })}
      </div>
    </div>
  );
}

export default function Header({ showAdmins = false }: { showAdmins?: boolean }) {
  const { myName, players, adminNames, settings, logout, showToast, loginWithPin, setupPin, loadPlayers, hiddenTabs, toggleTabVisibility } = useApp();

  const currentPlayer = players.find(p => p.name === myName);
  // Emails aren't readable from the players table any more, so your own
  // comes from club_player_emails() (src/lib/emails.ts).
  const [myEmail, setMyEmail] = useState<string | null>(null);
  const refreshMyEmail = useCallback(async () => {
    if (!currentPlayer?.id) { setMyEmail(null); return; }
    const { loadEmailMap } = await import('../lib/emails');
    const map = await loadEmailMap();
    setMyEmail(map[currentPlayer.id] ?? currentPlayer.email ?? null);
  }, [currentPlayer?.id, currentPlayer?.email]);
  useEffect(() => { void refreshMyEmail(); }, [refreshMyEmail]);
  const initials = myName ? makeInitials(myName) : '?';

  const [showModal, setShowModal] = useState(false);
  const [changePinStep, setChangePinStep] = useState<null | 'current' | 'new' | 'confirm'>( null);
  const [editingEmail, setEditingEmail] = useState(false);
  const [emailDraft, setEmailDraft] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  // Live theme state mirrored from the saved theme so the picker swatches
  // highlight correctly and updates take effect immediately.
  const [activeTheme, setActiveTheme] = useState<ThemeId>(getSavedTheme);
  const handleThemeChange = (id: ThemeId) => {
    setActiveTheme(id);
    applyTheme(id);
  };
  // Shirt size + photo upload state
  const [savingShirt, setSavingShirt] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  // Collapsible sections — shirt size and theme are set-once settings, so they
  // stay folded behind a summary row to keep the menu short.
  const [shirtOpen, setShirtOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [mascotOn, setMascotOn] = useState(isMascotEnabled);
  const [tabsOpen, setTabsOpen] = useState(false);

  // Per-device push notification status, shown in the profile modal so players
  // can see whether they'll get reminders and turn them on themselves.
  const [pushStatus, setPushStatus] = useState<PushStatus | 'loading'>('loading');
  const [enablingPush, setEnablingPush] = useState(false);
  // Which alerts this player wants (saved on their player row, so it follows
  // them to every device). Missing = on.
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertPrefs, setAlertPrefs] = useState<AlertPrefs>({});
  const [alertSaveError, setAlertSaveError] = useState<string | null>(null);
  useEffect(() => { setAlertPrefs(currentPlayer?.notifyPrefs ?? {}); }, [currentPlayer?.notifyPrefs]);

  const toggleAlert = async (kind: AlertKind) => {
    if (!myName) return;
    const prev = alertPrefs;
    const next: AlertPrefs = { ...prev };
    if (next[kind] === false) delete next[kind]; else next[kind] = false;
    setAlertPrefs(next);
    setAlertSaveError(null);
    const { supabase } = await import('../lib/supabase');
    const { error } = await supabase.from('players').update({ notify_prefs: next }).eq('name', myName);
    if (error) {
      setAlertPrefs(prev);
      setAlertSaveError('Could not save. Try again in a moment.');
      return;
    }
    await loadPlayers();
  };

  useEffect(() => {
    if (!showModal || !myName) return;
    let active = true;
    const refresh = () => getPushStatus().then(s => { if (active) setPushStatus(s); });
    refresh();
    const unsub = onPushStatusChange(refresh);
    return () => { active = false; unsub(); };
  }, [showModal, myName]);

  const handleEnablePush = async () => {
    if (!myName) return;
    setEnablingPush(true);
    try {
      setPushStatus(await enablePush(myName, adminNames));
    } finally {
      setEnablingPush(false);
    }
  };

  const TAB_MANAGEMENT: { id: TabId; label: string; icon: string }[] = [
    { id: 'sessions',   label: 'Home',        icon: '' },
    { id: 'match',      label: 'Matches',     icon: '' },
    { id: 'tournament', label: 'Cup',         icon: '' },
    { id: 'fees',       label: 'Wallet',      icon: '' },
    { id: 'players',    label: 'Players',     icon: '' },
    { id: 'history',    label: 'Session History', icon: '' },
    { id: 'exercises',  label: 'Stretch',     icon: '' },
    { id: 'admin',      label: 'Admin',       icon: '' },
  ];

  // Shared styling for a collapsed settings row: label left, current value right.
  const settingRowStyle: React.CSSProperties = {
    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '8px 2px', background: 'none', border: 'none',
    borderTop: '1px solid #1e1e2e', cursor: 'pointer', textAlign: 'left',
  };
  const settingLabelStyle: React.CSSProperties = { fontSize: 13, color: '#cbd5e1', fontWeight: 500 };
  const settingValueStyle: React.CSSProperties = { fontSize: 13, color: '#8b93a7', display: 'flex', alignItems: 'center', gap: 4 };

  const EMOJIS = ['🏸', '⚡', '🔥', '💪', '🎯', '🦅', '🐉', '🦁', '🐯', '🦊', '🐺', '🦄', '🎮', '🚀', '⭐', '💎', '🏆', '👑', '🎸', '🎲'];

  const handleSaveEmail = async (email: string) => {
    const { supabase } = await import('../lib/supabase');
    const clean = email.trim().toLowerCase();
    if (clean && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(clean)) { showToast('That email doesn\'t look right'); return; }
    const { error } = await supabase.from('players').update({ email: clean || null }).eq('name', myName!);
    if (error) { showToast('Could not save your email. Please try again.'); return; }
    await refreshMyEmail();
    setEditingEmail(false);
    showToast(clean ? 'Email saved' : 'Email removed');
  };

  const handleSaveEmoji = async (emoji: string) => {
    const { supabase } = await import('../lib/supabase');
    await supabase.from('players').update({ emoji: emoji || null }).eq('name', myName!);
    await loadPlayers();
    setShowEmojiPicker(false);
  };

  // Save the chosen shirt size to the player row. Empty string clears it.
  const handleSaveShirtSize = async (size: string) => {
    if (!myName) return;
    setSavingShirt(true);
    try {
      const { supabase } = await import('../lib/supabase');
      await supabase.from('players').update({ shirt_size: size || null }).eq('name', myName);
      await loadPlayers();
    } finally {
      setSavingShirt(false);
    }
  };

  // Resize an uploaded image to a small JPEG (~200×200 covered, ~10-30KB).
  // Done client-side so the upload payload is tiny and display is instant.
  // Upload an avatar to the 'avatars' bucket and store the public URL on the
  // player's row. The filename is keyed off player name so each player has one
  // slot they overwrite when they re-upload. A cache-busting `?v=<ts>` query
  // string is appended so the new photo replaces the old one in the UI.
  const handleAvatarFile = async (file: File) => {
    if (!myName) return;
    setAvatarError(null);
    setUploadingAvatar(true);
    try {
      await uploadAvatarFor(myName, file);
      await loadPlayers();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      setAvatarError(message);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!myName) return;
    if (!window.confirm('Remove your profile photo?')) return;
    setUploadingAvatar(true);
    setAvatarError(null);
    try {
      await removeAvatarFor(myName);
      await loadPlayers();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Remove failed';
      setAvatarError(message);
    } finally {
      setUploadingAvatar(false);
    }
  };
  
  // Face ID on this device (passkeys). Turning it on happens at the next PIN
  // login, which is where the app has the PIN it needs to register safely.
  const [bioAvailable, setBioAvailable] = useState(false);
  const [faceIdOn, setFaceIdOn] = useState(false);
  useEffect(() => { canUseBiometrics().then(setBioAvailable); }, []);
  useEffect(() => { if (showModal && myName) setFaceIdOn(hasPasskeyOnDevice(myName)); }, [showModal, myName]);

  const toggleFaceId = () => {
    if (!myName) return;
    const label = biometricLabel();
    if (faceIdOn) {
      if (!window.confirm(`Turn off ${label} login on this device? You'll use your PIN instead.`)) return;
      disablePasskeyOnDevice(myName);
      setFaceIdOn(false);
      return;
    }
    if (!window.confirm(`To turn on ${label}, log out and log back in with your PIN. You'll be asked right after. Log out now?`)) return;
    try { localStorage.removeItem(`lb_passkey_offer_dismissed_${myName}`); } catch { /* ignore */ }
    closeModal();
    logout();
  };

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [verifiedCurrentPin, setVerifiedCurrentPin] = useState('');

  const resetPinState = () => {
    setChangePinStep(null);
    setCurrentPin(''); setNewPin(''); setConfirmPin(''); setPinError(''); setVerifiedCurrentPin('');
  };

  const closeModal = () => { setShowModal(false); resetPinState(); };
  const dialogRef = useDialog<HTMLDivElement>(showModal, closeModal);

  // Auto-advance once a PIN is complete (4 or 6 digits)
  const myPinLength = players.find(p => p.name === myName)?.pinLength ?? 4;
  const [newPinLength, setNewPinLength] = useState<4 | 6>(4);
  const handleCurrentPin = async (p: string) => {
    setCurrentPin(p); setPinError('');
    if (p.length === myPinLength && myName) {
      const ok = await loginWithPin(myName, p);
      if (ok) { setVerifiedCurrentPin(p); setChangePinStep('new'); setCurrentPin(''); }
      else { setPinError('Incorrect PIN. Please try again.'); setCurrentPin(''); }
    }
  };

  const handleNewPin = (p: string) => {
    setNewPin(p);
    if (p.length === newPinLength) setChangePinStep('confirm');
  };

  const handleConfirmPin = async (p: string) => {
    setConfirmPin(p); setPinError('');
    if (p.length === newPin.length) {
      if (p !== newPin) {
        setPinError('PINs do not match. Try again.');
        setConfirmPin(''); setNewPin(''); setChangePinStep('new');
        return;
      }
      if (myName) {
        try {
          await setupPin(myName, newPin, verifiedCurrentPin);
          closeModal();
        } catch {
          setPinError('Could not change PIN. Please try again.');
          setConfirmPin(''); setNewPin(''); setChangePinStep('new');
        }
      }
    }
  };

  return (
    <>
    <div className="px-4 pb-3 sticky top-0 z-50"
      style={{
        // Clear the real status bar / notch / Dynamic Island instead of a fixed 40px.
        paddingTop: 'max(12px, calc(env(safe-area-inset-top, 0px) + 8px))',
        // Solid dark bar behind the status bar and header so content scrolling
        // underneath doesn't show through as a hazy band.
        background: 'linear-gradient(to bottom, var(--top-color) 0%, var(--top-color) 85%, transparent)',
      }}>
      <div
        className="rounded-2xl px-4 py-3 border flex items-center justify-between mb-2"
        style={{
          // Dark, logo-coloured card so the CourtCrew logo stands out on every theme.
          background: 'var(--card-bg)',
          borderColor: 'var(--card-border)',
        }}
      >
        <div className="app-name-animated flex items-center gap-2 min-w-0">
          <img src="/brand/mark.png" alt="CourtCrew" className="h-9 w-auto flex-shrink-0 select-none" draggable={false} />
          {/* Lettering taken straight from the CourtCrew logo so it always matches it. */}
          <img src="/brand/wordmark.png" alt="Court Crew"
            className="h-6 w-auto min-w-0 shrink object-contain object-left select-none" draggable={false} />
        </div>
        <button
          onClick={() => setShowModal(true)}
          className="flex-shrink-0 flex items-center gap-1.5 bg-slate-900/40 border border-slate-800/80 rounded-xl px-2.5 py-1 hover:border-violet-500/50 transition-colors backdrop-blur-md"
          title="Profile"
        >
<div
            className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-black flex-shrink-0 shadow-inner overflow-hidden"
            style={{
              background: currentPlayer?.color?.bg || '#1e293b',
              color: currentPlayer?.color?.fg || '#94a3b8',
              fontSize: currentPlayer?.emoji ? 16 : undefined,
            }}
          >
            {currentPlayer?.avatar_url ? (
              <img
                src={currentPlayer.avatar_url}
                alt={myName || ''}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              currentPlayer?.emoji || initials
            )}
          </div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 hidden sm:inline">
            {myName ? 'Profile' : 'Switch'}
          </span>
        </button>
      </div>

     {showAdmins && <AdminPills names={homeAdmins(adminNames, settings)} />}
    </div>

      {/* Profile Modal */}
      {showModal && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 9999,
            background: 'rgba(0,0,0,0.8)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            // Keep the sheet clear of the iPhone status bar and home bar.
            padding: 16,
            paddingTop: 'max(16px, calc(env(safe-area-inset-top, 0px) + 12px))',
            paddingBottom: 'max(16px, calc(env(safe-area-inset-bottom, 0px) + 12px))',
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
          }}
          onClick={closeModal}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Profile"
            tabIndex={-1}
            onClick={e => e.stopPropagation()}
            style={{
              background: '#0f172a', border: '1px solid #1e293b',
              borderRadius: 20, padding: '12px 24px 24px', width: '100%', maxWidth: 320,
              display: 'flex', flexDirection: 'column', gap: 4,
              margin: 'auto',
              position: 'relative',
              outline: 'none',
            }}
          >
            <button
              type="button"
              data-autofocus
              onClick={closeModal}
              aria-label="Close profile"
              style={{
                // Stays pinned while a tall profile scrolls on a phone.
                position: 'sticky', top: 'max(8px, calc(env(safe-area-inset-top, 0px) + 8px))', zIndex: 2,
                alignSelf: 'flex-end', marginRight: -14,
                display: 'flex', alignItems: 'center', gap: 4,
                padding: '6px 10px', borderRadius: 10,
                background: '#1e293b', border: '1px solid #334155',
                color: '#cbd5e1', fontSize: 12, fontWeight: 600, cursor: 'pointer',
              }}
            >
              <X size={14} aria-hidden="true" /> Close
            </button>
     {/* Player info */}
     {myName && currentPlayer && (
              <div style={{ paddingBottom: 8, borderBottom: '1px solid #1e293b' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, position: 'relative' }}>
                  {/* Avatar: tap to change photo or emoji — shows uploaded photo first,
                      falling back to emoji, then initials. */}
                  <button
                    onClick={() => setShowEmojiPicker(v => !v)}
                    style={{
                      width: 56, height: 56, borderRadius: 16,
                      background: currentPlayer.avatar_url ? '#0f172a' : currentPlayer.color.bg,
                      color: currentPlayer.color.fg,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: currentPlayer.emoji ? 28 : 18,
                      fontWeight: 700, border: '2px solid color-mix(in srgb, var(--accent) 30%, transparent)',
                      cursor: 'pointer', flexShrink: 0, position: 'relative',
                      overflow: 'hidden', padding: 0,
                    }}
                    title="Change photo or emoji"
                    aria-label="Change photo or emoji"
                  >
                    {currentPlayer.avatar_url ? (
                      <img
                        src={currentPlayer.avatar_url}
                        alt={myName}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                    ) : (
                      <>{currentPlayer.emoji || initials}</>
                    )}
                  </button>
                  <span aria-hidden="true" style={{
                      position: 'absolute', left: 40, top: 40,
                      background: 'var(--accent)', borderRadius: '50%',
                      width: 26, height: 26, pointerEvents: 'none',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: '2px solid #0f172a', boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
                    }}><Camera size={14} color="#fff" strokeWidth={2.5} /></span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>{myName}</div>
                    {/* Skill badge */}
                    {currentPlayer.skill && (
                      <span style={{
                        fontSize: 10, fontWeight: 700, padding: '2px 8px',
                        borderRadius: 20, marginTop: 4, display: 'inline-block',
                        background: currentPlayer.skill === 'E' ? 'color-mix(in srgb, var(--accent) 15%, transparent)' :
                                    currentPlayer.skill === 'I' ? 'rgba(45,212,191,0.15)' :
                                    'rgba(251,191,36,0.15)',
                        color: currentPlayer.skill === 'E' ? 'var(--accent)' :
                               currentPlayer.skill === 'I' ? '#2dd4bf' : '#fbbf24',
                        border: `1px solid ${currentPlayer.skill === 'E' ? 'color-mix(in srgb, var(--accent) 30%, transparent)' :
                                              currentPlayer.skill === 'I' ? 'rgba(45,212,191,0.3)' :
                                              'rgba(251,191,36,0.3)'}`,
                      }}>
                        {currentPlayer.skill === 'E' ? 'Experienced' :
                         currentPlayer.skill === 'I' ? 'Intermediate' : 'Beginner'}
                      </span>
                    )}
                    {/* Email */}
                    <div style={{ marginTop: 6 }}>
                  {editingEmail ? (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <input
                        type="email"
                        value={emailDraft}
                        onChange={e => setEmailDraft(e.target.value)}
                        placeholder="your@email.com"
                        autoFocus
                        style={{
                          flex: 1, background: '#1e293b', border: '1px solid #334155',
                          borderRadius: 8, padding: '6px 10px', color: '#f1f5f9',
                          fontSize: 13, outline: 'none',
                        }}
                      />
                      <button
                        onClick={() => handleSaveEmail(emailDraft)}
                        style={{
                          background: 'var(--accent)', color: '#fff', border: 'none',
                          borderRadius: 8, padding: '6px 10px', fontSize: 12,
                          fontWeight: 700, cursor: 'pointer',
                        }}
                      >Save</button>
                      <button
                        onClick={() => setEditingEmail(false)}
                        style={{
                          background: '#1e293b', color: '#94a3b8', border: '1px solid #334155',
                          borderRadius: 8, padding: '6px 10px', fontSize: 12, cursor: 'pointer',
                        }}
                      >✕</button>
                    </div>
                  ) : (
                    <button
                      onClick={() => { setEmailDraft(myEmail ?? ''); setEditingEmail(true); }}
                      style={{
                        background: 'none', border: 'none', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', gap: 6, padding: 0,
                      }}
                    >
                      <Mail size={13} color="#94a3b8" />
                      <span style={{
                        fontSize: 12, color: myEmail ? '#94a3b8' : '#475569',
                        textDecoration: 'underline', textDecorationStyle: 'dotted',
                      }}>
                        {myEmail ?? 'Add email address'}
                      </span>
                    </button>
                  )}
                </div>
                  </div>
                </div>

                {/* Emoji picker */}
                {showEmojiPicker && (
                  <div style={{
                    display: 'flex', flexWrap: 'wrap', gap: 8,
                    background: '#1e293b', borderRadius: 12, padding: 12,
                    marginBottom: 8, border: '1px solid #334155',
                  }}>
                    <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                      <label style={{
                        flex: 1, padding: '8px 12px', borderRadius: 10,
                        background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 700,
                        cursor: uploadingAvatar ? 'wait' : 'pointer', textAlign: 'center',
                        opacity: uploadingAvatar ? 0.6 : 1,
                      }}>
                        {uploadingAvatar ? 'Uploading…' : currentPlayer.avatar_url ? 'Change photo' : 'Upload photo'}
                        <input
                          type="file"
                          accept="image/*"
                          disabled={uploadingAvatar}
                          onChange={e => {
                            const f = e.target.files?.[0];
                            if (f) handleAvatarFile(f);
                            e.target.value = '';
                          }}
                          style={{ display: 'none' }}
                        />
                      </label>
                      {currentPlayer.avatar_url && !uploadingAvatar && (
                        <button
                          onClick={handleRemoveAvatar}
                          style={{
                            padding: '8px 12px', borderRadius: 10,
                            background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.30)',
                            color: '#f87171', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                          }}
                        >Remove</button>
                      )}
                    </div>
                    {avatarError && (
                      <div style={{ width: '100%', fontSize: 11, color: '#f87171' }}>{avatarError}</div>
                    )}
                    <div style={{ width: '100%', fontSize: 11, color: '#64748b' }}>Or pick an emoji:</div>
                    {EMOJIS.map(e => (
                      <button
                        key={e}
                        onClick={() => handleSaveEmoji(e)}
                        style={{
                          fontSize: 24, border: 'none',
                          cursor: 'pointer', padding: 4, borderRadius: 8,
                          background: currentPlayer.emoji === e ? 'color-mix(in srgb, var(--accent) 15%, transparent)' : 'transparent',
                        }}
                      >{e}</button>
                    ))}
                    <button
                      onClick={() => handleSaveEmoji('')}
                      style={{
                        fontSize: 10, color: '#475569', background: 'none',
                        border: '1px solid #334155', cursor: 'pointer',
                        padding: '4px 8px', borderRadius: 8, alignSelf: 'center',
                      }}
                    >Reset</button>
                  </div>
                )}

                {/* Shirt size — collapsed to a summary row; expand to pick */}
                <div style={{ marginTop: 4 }}>
                  <button onClick={() => setShirtOpen(o => !o)} style={settingRowStyle}>
                    <span style={settingLabelStyle}>Shirt size</span>
                    <span style={settingValueStyle}>
                      {currentPlayer.shirt_size || 'Not set'}
                      <span style={{ fontSize: 10 }}>{shirtOpen ? '▲' : '▼'}</span>
                    </span>
                  </button>
                  {shirtOpen && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '4px 0 10px' }}>
                      {(['XS', 'S', 'M', 'L', 'XL', 'XXL'] as const).map(s => {
                        const active = currentPlayer.shirt_size === s;
                        return (
                          <button
                            key={s}
                            onClick={() => handleSaveShirtSize(s)}
                            disabled={savingShirt}
                            style={{
                              flex: '1 1 auto', minWidth: 40, padding: '7px 10px',
                              borderRadius: 8,
                              background: active ? 'var(--accent)' : '#1e293b',
                              border: active ? '1px solid var(--accent)' : '1px solid #334155',
                              color: active ? 'var(--accent-text)' : '#94a3b8',
                              fontSize: 12, fontWeight: 700, cursor: 'pointer',
                            }}
                          >{s}</button>
                        );
                      })}
                      {currentPlayer.shirt_size && (
                        <button
                          onClick={() => handleSaveShirtSize('')}
                          disabled={savingShirt}
                          title="Clear shirt size"
                          style={{
                            padding: '7px 10px', borderRadius: 8,
                            background: 'transparent', border: '1px solid #334155',
                            color: '#64748b', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                          }}
                        >✕</button>
                      )}
                    </div>
                  )}
                </div>

                {/* Notifications status — lets players see and fix their own
                    push state (biggest cause of missed reminders is an expired
                    or never-granted subscription on their device). */}
                <div style={{ marginTop: 0 }}>
                  <div style={{ ...settingRowStyle, cursor: 'default' }}>
                    <span style={settingLabelStyle}>Notifications</span>
                    {pushStatus === 'loading' ? (
                      <span style={settingValueStyle}>…</span>
                    ) : pushStatus === 'on' ? (
                      <span style={{ ...settingValueStyle, color: '#34d399', fontWeight: 700 }}>On</span>
                    ) : pushStatus === 'blocked' ? (
                      <span style={{ ...settingValueStyle, color: '#f87171', fontWeight: 700 }}>Blocked</span>
                    ) : pushStatus === 'unavailable' ? (
                      <span style={{ ...settingValueStyle, color: '#8b93a7' }}>Not available</span>
                    ) : (
                      <button
                        onClick={handleEnablePush}
                        disabled={enablingPush}
                        style={{
                          fontSize: 12, fontWeight: 700, cursor: enablingPush ? 'wait' : 'pointer',
                          padding: '4px 12px', borderRadius: 8,
                          background: 'color-mix(in srgb, var(--accent) 15%, transparent)',
                          border: '1px solid color-mix(in srgb, var(--accent) 35%, transparent)',
                          color: 'var(--accent)',
                        }}
                      >{enablingPush ? 'Enabling…' : 'Off — Enable'}</button>
                    )}
                  </div>
                  {pushStatus === 'blocked' && (
                    <div style={{ fontSize: 11, color: '#64748b', padding: '0 2px 8px' }}>
                      Notifications are blocked. Enable them for this site in your browser settings.
                    </div>
                  )}
                  {pushStatus === 'unavailable' && (
                    <div style={{ fontSize: 11, color: '#64748b', padding: '0 2px 8px' }}>
                      Add CourtCrew to your Home Screen to get notifications. On iPhone: Share → Add to Home Screen, then open it from the new icon.
                    </div>
                  )}
                  {pushStatus === 'on' && (
                    <>
                      <button onClick={() => setAlertsOpen(o => !o)} style={settingRowStyle}>
                        <span style={settingLabelStyle}>Choose alerts</span>
                        <span style={{ ...settingValueStyle, color: alertsOpen ? 'var(--accent)' : '#8b93a7' }}>
                          {ALERT_OPTIONS.filter(o => alertPrefs[o.kind] !== false).length} of {ALERT_OPTIONS.length} on
                          <span style={{ fontSize: 10 }}>{alertsOpen ? '▲' : '▼'}</span>
                        </span>
                      </button>
                      {alertsOpen && (
                        <div style={{ padding: '0 2px 8px' }}>
                          {ALERT_OPTIONS.map(o => {
                            const on = alertPrefs[o.kind] !== false;
                            return (
                              <button
                                key={o.kind}
                                onClick={() => toggleAlert(o.kind)}
                                role="switch"
                                aria-checked={on}
                                style={{ ...settingRowStyle, borderTop: 'none', padding: '7px 2px', alignItems: 'flex-start' }}
                              >
                                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                  <span style={{ fontSize: 13, color: '#cbd5e1' }}>{o.label}</span>
                                  <span style={{ fontSize: 11, color: '#64748b' }}>{o.hint}</span>
                                </span>
                                <span style={{ ...settingValueStyle, color: on ? 'var(--accent)' : '#8b93a7', fontWeight: 700, flexShrink: 0, marginLeft: 8 }}>
                                  {on ? 'On' : 'Off'}
                                </span>
                              </button>
                            );
                          })}
                          {alertSaveError && (
                            <div style={{ fontSize: 11, color: '#f87171' }}>{alertSaveError}</div>
                          )}
                          <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
                            Club announcements always come through. Emails are not affected.
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

              </div>
            )}

            {/* Theme picker — collapsed to a summary row showing the active
                theme; expand to see the swatches. Saved in localStorage so each
                device remembers its choice. */}
            {changePinStep === null && (
              <div>
                <button onClick={() => setThemeOpen(o => !o)} style={settingRowStyle}>
                  <span style={settingLabelStyle}>Theme</span>
                  <span style={{ ...settingValueStyle, color: themeOpen ? 'var(--accent)' : '#8b93a7' }}>
                    {THEMES.find(t => t.id === activeTheme)?.label ?? 'Default'}
                    <span style={{ fontSize: 10 }}>{themeOpen ? '▲' : '▼'}</span>
                  </span>
                </button>
                {themeOpen && (
                  <div style={{ display: 'flex', gap: 8, padding: '4px 0 10px' }}>
                    {THEMES.map(theme => (
                      <button
                        key={theme.id}
                        onClick={() => handleThemeChange(theme.id)}
                        title={theme.label}
                        style={{
                          flex: 1, height: 48, borderRadius: 10,
                          background: theme.swatchGradient,
                          border: activeTheme === theme.id ? '2px solid var(--accent)' : '1px solid rgba(255,255,255,0.08)',
                          cursor: 'pointer', display: 'flex', alignItems: 'center',
                          justifyContent: 'center', padding: 0,
                          boxShadow: activeTheme === theme.id ? '0 0 0 2px var(--accent)' : 'none',
                        }}
                      >
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Mascot on/off — saved per device */}
            {changePinStep === null && (
              <button
                onClick={() => {
                  const next = !mascotOn;
                  setMascotEnabled(next);
                  setMascotOn(next);
                  if (next) playMascot('cheer');
                }}
                style={settingRowStyle}
                role="switch"
                aria-checked={mascotOn}
              >
                <span style={settingLabelStyle}>Mascot animations</span>
                <span style={{ ...settingValueStyle, color: mascotOn ? 'var(--accent)' : '#8b93a7' }}>
                  {mascotOn ? 'On' : 'Off'}
                </span>
              </button>
            )}

            {/* Manage tabs — show/hide tabs from the bottom nav */}
            {changePinStep === null && (
              <div>
                <button onClick={() => setTabsOpen(o => !o)} style={settingRowStyle}>
                  <span style={settingLabelStyle}>Manage tabs</span>
                  <span style={{ ...settingValueStyle, color: tabsOpen ? 'var(--accent)' : '#8b93a7' }}>
                    {hiddenTabs.filter(t => !isRetiredTab(t)).length} hidden
                    <span style={{ fontSize: 10 }}>{tabsOpen ? '▲' : '▼'}</span>
                  </span>
                </button>
                {tabsOpen && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '4px 0 10px' }}>
                    {TAB_MANAGEMENT.filter(tab => !isRetiredTab(tab.id)).map(tab => {
                      const visible = !hiddenTabs.includes(tab.id);
                      return (
                        <button
                          key={tab.id}
                          onClick={() => toggleTabVisibility(tab.id)}
                          style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '8px 12px', borderRadius: 8,
                            background: visible ? '#1e293b' : '#0f172a',
                            border: visible ? '1px solid #334155' : '1px solid #1e293b',
                            cursor: 'pointer',
                          }}
                        >
                          <span style={{ fontSize: 12, color: visible ? '#cbd5e1' : '#475569', fontWeight: 500 }}>
                            {tab.label}
                          </span>
                          <span style={{
                            width: 36, height: 20, borderRadius: 10,
                            background: visible ? 'var(--accent)' : '#334155',
                            position: 'relative', transition: 'background 0.2s',
                            flexShrink: 0,
                          }}>
                            <span style={{
                              position: 'absolute', top: 2, left: visible ? 18 : 2,
                              width: 16, height: 16, borderRadius: '50%',
                              background: '#fff', transition: 'left 0.2s',
                            }} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Change PIN flow */}
            {changePinStep === null && (
              <>
                <button
                  onClick={() => { setPinError(''); setChangePinStep('current'); }}
                  style={settingRowStyle}
                >
                  <span style={settingLabelStyle}>Change PIN</span>
                  <span style={{ ...settingValueStyle, fontSize: 11 }}>›</span>
                </button>
                {bioAvailable && myName && (
                  <button onClick={toggleFaceId} style={settingRowStyle}>
                    <span style={settingLabelStyle}>{biometricLabel()} login</span>
                    <span style={{ ...settingValueStyle, fontSize: 11, color: faceIdOn ? '#34d399' : undefined }}>
                      {faceIdOn ? 'On' : 'Off'} ›
                    </span>
                  </button>
                )}
                <ClubSwitcher />
                <button
                  onClick={() => {
                    if (!window.confirm('Log out?')) return;
                    closeModal();
                    logout();
                  }}
                  style={{
                    width: '100%', padding: '10px 16px', borderRadius: 10, marginTop: 12,
                    background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.28)',
                    color: '#f87171', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                    textAlign: 'center',
                  }}
                >
                  Log out
                </button>
                <AccountLegal showToast={showToast} onDeleted={() => { closeModal(); logout(); }} />
              </>
            )}

            {changePinStep === 'current' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#94a3b8' }}>Enter current PIN</div>
                {pinError && <div style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{pinError}</div>}
                <PinPad pin={currentPin} onChange={handleCurrentPin} length={myPinLength} />
                <button onClick={resetPinState} style={{ fontSize: 12, color: '#475569', background: 'none', border: 'none', cursor: 'pointer' }}>Cancel</button>
                <div style={{ fontSize: 11, color: '#374151', textAlign: 'center' }}>
                  Forgot your PIN? Log out, tap your name, then tap "Forgot PIN?" to get a code by email.
                </div>
              </div>
            )}

            {changePinStep === 'new' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#94a3b8' }}>Enter new PIN</div>
                <div role="radiogroup" aria-label="PIN length" style={{ display: 'flex', gap: 4, padding: 3, borderRadius: 10, background: '#1e293b', border: '1px solid #334155' }}>
                  {([4, 6] as const).map(n => (
                    <button key={n} role="radio" aria-checked={newPinLength === n}
                      onClick={() => { setNewPinLength(n); setNewPin(''); }}
                      style={{
                        padding: '5px 12px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600,
                        background: newPinLength === n ? 'var(--accent)' : 'transparent',
                        color: newPinLength === n ? '#fff' : '#94a3b8',
                      }}>{n} digits</button>
                  ))}
                </div>
                <PinPad pin={newPin} onChange={handleNewPin} length={newPinLength} />
                <button onClick={resetPinState} style={{ fontSize: 12, color: '#475569', background: 'none', border: 'none', cursor: 'pointer' }}>Cancel</button>
              </div>
            )}

            {changePinStep === 'confirm' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#94a3b8' }}>Confirm new PIN</div>
                {pinError && <div style={{ fontSize: 12, color: '#f87171', textAlign: 'center' }}>{pinError}</div>}
                <PinPad pin={confirmPin} onChange={handleConfirmPin} length={newPin.length || newPinLength} />
                <button onClick={resetPinState} style={{ fontSize: 12, color: '#475569', background: 'none', border: 'none', cursor: 'pointer' }}>Cancel</button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

const PILL_TONES = [
  { glow: 'var(--accent)', chip: 'bg-violet-500/10 text-violet-400 border-violet-500/25', label: 'text-violet-400' },
  { glow: 'var(--accent-from)', chip: 'bg-rose-500/10 text-rose-400 border-rose-500/25', label: 'text-rose-400' },
];

function AdminPills({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {names.map((name, i) => {
        const tone = PILL_TONES[i % PILL_TONES.length];
        const initials = name.split(' ').map((w) => w[0]).join('').toUpperCase().slice(0, 2);
        return (
          <div key={name} className="flex-1 min-w-[8rem] flex items-center gap-2.5 rounded-2xl p-3 border backdrop-blur-md transition-all duration-300 "
            style={{ background: 'var(--card-bg)', borderColor: 'var(--card-border)' }}>
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs font-black tracking-wider border flex-shrink-0 ${tone.chip}`}>{initials}</div>
            <div>
              <div className="text-xs font-bold text-slate-200 tracking-wide">{name}</div>
              <div className={`text-[9px] font-extrabold tracking-[0.15em] uppercase mt-0.5 ${tone.label}`}>Group admin</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
