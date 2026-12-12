import { lowBalanceRule, isLowBalance } from '../lib/lowBalance';
import { readPaymentConfig, isDropIn } from '../lib/payments';
import { useState, useRef, useMemo } from 'react';
import { Plus, Trash2, Mail, Check, X, Archive, ArchiveRestore, Camera, ChevronDown, Users } from 'lucide-react';
import EmptyState from '../components/EmptyState';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';

import { uploadAvatarFor, removeAvatarFor } from '../lib/avatar';
import PlayerAvatar from '../components/PlayerAvatar';

const SKILL_LABELS: Record<string, { label: string; name: string; color: string; bg: string }> = {
  E: { label: 'E', name: 'Experienced',  color: 'text-amber-400',   bg: 'bg-amber-500/10 border-amber-500/30' },
  I: { label: 'I', name: 'Intermediate', color: 'text-indigo-400',  bg: 'bg-indigo-500/10 border-indigo-500/30' },
  B: { label: 'B', name: 'Beginner',     color: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/30' },
};

const AURORA_GLOW = { background: 'var(--card-bg)', borderColor: 'rgba(255,107,107,0.45)' };
const AURORA_CARD_BG = { background: 'var(--card-bg)', borderColor: 'var(--card-border)' };

export default function PlayersTab() {
  const { players, setPlayers, showToast, verifyAdminPin, settings, loadPlayers,
    handleSettleAndArchive, handleUnarchivePlayer, currentUser, completedSessions } = useApp();
  const showBalances = settings.show_balances === 'on';
  const isAdmin = currentUser?.role === 'admin';
  const [newName, setNewName] = useState('');

  // The club's fund holder (the `fund_manager` setting, set in the Admin tab).
  // Their ledger mixes their own play with money they front for the club, so
  // they are never flagged as low. Club totals live in Wallet → Club Fund.

  const handleAddPlayer = async () => {
    const name = newName.trim();
    if (!name) return;
    if (!verifyAdminPin()) return;
    if (players.find(p => p.name.toLowerCase() === name.toLowerCase())) {
      showToast('Player already exists');
      return;
    }
    // Plain insert (the name check above covers duplicates). Only show the
    // player once the server has saved them, so a refused add never looks done.
    const { error } = await supabase.from('players').insert({ name, skill: null });
    if (error) {
      showToast(/cap|limit|free plan/i.test(error.message)
        ? `Could not add ${name}: the free plan allows up to 8 active players.`
        : `Could not add ${name}: ${error.message}`);
      return;
    }
    await loadPlayers();
    setNewName('');
    showToast(`${name} added!`);
  };

  const handleDeletePlayer = async (name: string) => {
    if (!verifyAdminPin()) return;
    if (!window.confirm(`Delete ${name}? This cannot be undone.`)) return;
    await supabase.from('players').delete().eq('name', name);
    setPlayers(prev => prev.filter(p => p.name !== name));
    showToast(`${name} removed`);
  };

  const handleSetSkill = async (name: string, skill: string | null) => {
    if (!verifyAdminPin()) return;
    await supabase.from('players').update({ skill }).eq('name', name);
    setPlayers(prev => prev.map(p => p.name === name ? { ...p, skill } : p));
  };

  const [openRow, setOpenRow] = useState<string | null>(null);
  const nextSkill = (cur: string | null | undefined) => cur === 'E' ? 'I' : cur === 'I' ? 'B' : cur === 'B' ? null : 'E';

  // ── Admin avatar management ─────────────────────────────────────────────────
  // Admins can add / replace / remove any player's photo. Players can still
  // change their own from the profile menu, so nothing here locks them out.
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarTarget, setAvatarTarget] = useState<string | null>(null);
  const [uploadingAvatarFor, setUploadingAvatarFor] = useState<string | null>(null);

  const openAvatarPicker = (playerName: string) => {
    setAvatarTarget(playerName);
    avatarInputRef.current?.click();
  };

  const handleAdminAvatarFile = async (file: File | undefined) => {
    const target = avatarTarget;
    if (!file || !target) return;
    setUploadingAvatarFor(target);
    try {
      await uploadAvatarFor(target, file);
      await loadPlayers();
      showToast(`Photo updated for ${target}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadingAvatarFor(null);
      setAvatarTarget(null);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const handleAdminRemoveAvatar = async (playerName: string) => {
    if (!window.confirm(`Remove ${playerName}'s photo?`)) return;
    setUploadingAvatarFor(playerName);
    try {
      await removeAvatarFor(playerName);
      await loadPlayers();
      showToast(`Photo removed for ${playerName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Remove failed');
    } finally {
      setUploadingAvatarFor(null);
    }
  };

  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState('');

  const handleEditEmail = (name: string, currentEmail: string | null | undefined) => {
    setEditingEmail(name);
    setEmailDraft(currentEmail ?? '');
  };

  const handleSaveEmail = async (name: string) => {
    const trimmed = emailDraft.trim().toLowerCase();
    await supabase.from('players').update({ email: trimmed || null }).eq('name', name);
    setPlayers(prev => prev.map(p => p.name === name ? { ...p, email: trimmed || null } : p));
    setEditingEmail(null);
    showToast('Email saved');
  };

  const handleCancelEmail = () => {
    setEditingEmail(null);
    setEmailDraft('');
  };

  const activePlayers = players.filter(p => !p.archived);
  const archivedPlayers = players.filter(p => p.archived);
  const [showArchived, setShowArchived] = useState(false);

  // Same rule as Club Fund and the reminder emails (src/lib/lowBalance.ts).
  const lowRule = lowBalanceRule(settings);
  const payCfg = readPaymentConfig(settings);
  const lowBalancePlayers = activePlayers.filter(p => isLowBalance(p, lowRule)).length;

  const sorted = [...activePlayers].sort((a, b) => a.name.localeCompare(b.name));

  // All-time attendance % — regular sessions only (weekly play days), not extras.
  const regularSessions = useMemo(
    () => completedSessions.filter(s => !s.is_extra),
    [completedSessions]
  );
  const attendancePct = useMemo(() => {
    const totalSessions = regularSessions.length;
    const map: Record<string, number> = {};
    if (totalSessions === 0) return map;
    activePlayers.forEach(p => {
      const attended = regularSessions.filter(s => s.players?.includes(p.name)).length;
      map[p.name] = Math.round((attended / totalSessions) * 100);
    });
    return map;
  }, [regularSessions, activePlayers]);

  return (
    <div className="px-4 pt-4 pb-24 overflow-y-auto">
      {/* STATS SECTION */}
      <div className="flex gap-3 mb-5">
        <div
          style={AURORA_CARD_BG}
          className="backdrop-blur-md border border-violet-400/20 p-3 rounded-2xl flex-1 text-center"
        >
          <div className="text-2xl font-black tracking-tight text-slate-100 fl-num">{players.length}</div>
          <div className="text-[10px] uppercase font-bold tracking-wider text-slate-400 mt-0.5">Players</div>
        </div>
        {/* Balances are private: only admins see who is running low. Club
            totals live in Wallet → Club Fund. */}
        {isAdmin && (
          <div
            style={AURORA_CARD_BG}
            className="backdrop-blur-md border border-violet-400/20 p-3 rounded-2xl flex-1 text-center"
          >
            <div className="text-2xl font-black tracking-tight text-red-400">{lowBalancePlayers}</div>
            <div className="text-[10px] uppercase font-bold tracking-wider text-slate-400 mt-0.5">Low Balance</div>
          </div>
        )}
      </div>

      {/* ADD PLAYER SECTION */}
      {/* Shared hidden file input for admin avatar uploads (one per list, the
          target player is tracked in state). */}
      {isAdmin && (
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={e => handleAdminAvatarFile(e.target.files?.[0])}
        />
      )}

      {isAdmin && (
      <div className="flex gap-2 mb-5">
        <input
          type="text"
          value={newName}
          onChange={e => setNewName(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleAddPlayer()}
          placeholder="Add new player..."
          className="flex-1 min-w-0 bg-slate-950/40 border border-slate-800/80 rounded-xl px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-violet-500/50 transition-all backdrop-blur-md"
        />
        <button
          onClick={handleAddPlayer}
          className="btn-gradient flex-shrink-0 rounded-xl px-4 py-2.5 flex items-center gap-1.5 text-sm font-bold tracking-wide transition-all active:scale-95 shadow-md shadow-violet-950/20"
        >
          <Plus size={16} className="stroke-[2.5]" /> Add
        </button>
      </div>
      )}

      {/* Legend for the E / I / B badge on each row. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-3 px-1 text-[11px] text-slate-400" aria-hidden="true">
        <span className="font-semibold text-slate-500">Skill level:</span>
        {(['E', 'I', 'B'] as const).map(level => (
          <span key={level} className="flex items-center gap-1">
            <span className={`w-5 h-5 rounded-md border flex items-center justify-center text-[10px] font-black ${SKILL_LABELS[level].bg} ${SKILL_LABELS[level].color}`}>{level}</span>
            {SKILL_LABELS[level].name}
          </span>
        ))}
      </div>

      {/* ROSTER LIST */}
      {sorted.length === 0 && (
        <EmptyState
          icon={Users}
          title="No players yet"
          text={isAdmin
            ? 'Type a name above and tap Add. Each player can then log in and RSVP.'
            : 'Your organiser will add players here.'}
        />
      )}
      <div className="flex flex-col gap-1.5">
        {sorted.map(p => {
          const isLow = isAdmin && isLowBalance(p, lowRule);
          const open = openRow === p.name;
          const canSeeDetails = isAdmin || p.id === currentUser?.id;
          const skill = p.skill ? SKILL_LABELS[p.skill] : null;
          const pct = attendancePct[p.name];
          const pctColor = pct === undefined ? '' : pct >= 70 ? 'text-emerald-400' : pct >= 40 ? 'text-amber-400' : 'text-red-400';
          const bal = Math.round(p.balance * 100) / 100 || 0;
          // Admins always see balances; members only where the group has
          // turned on "Show balances to everyone" (track-only money).
          return (
            <div
              key={p.name}
              style={isLow ? AURORA_GLOW : AURORA_CARD_BG}
              className="rounded-2xl border px-3 py-2"
            >
              <div
                className="flex items-center gap-2.5"
                onClick={() => canSeeDetails && setOpenRow(open ? null : p.name)}
                role={canSeeDetails ? 'button' : undefined}
                aria-expanded={canSeeDetails ? open : undefined}
              >
                {/* Avatar: admins tap it to add or replace the photo. */}
                {isAdmin ? (
                  <button
                    onClick={e => { e.stopPropagation(); openAvatarPicker(p.name); }}
                    title={`Change ${p.name}'s photo`}
                    className="relative flex-shrink-0 rounded-full focus:outline-none"
                    disabled={uploadingAvatarFor === p.name}
                  >
                    <PlayerAvatar player={p} size={36} />
                    {uploadingAvatarFor === p.name && (
                      <span className="absolute inset-0 rounded-full bg-black/65 flex items-center justify-center text-[9px] font-bold text-white">…</span>
                    )}
                  </button>
                ) : (
                  <PlayerAvatar player={p} size={36} />
                )}

                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-100 truncate">
                    {p.name}
                    {isDropIn(payCfg, p.id) && <span className="ml-1.5 text-[10px] font-medium text-cyan-300/80 align-middle">Drop-in</span>}
                  </div>
                  {pct !== undefined && (
                    <div className="text-[11px] text-slate-500 leading-tight" title="All-time attendance at regular sessions">
                      Attendance <span className={`font-bold tabular-nums ${pctColor}`}>{pct}%</span>
                    </div>
                  )}
                </div>

                {/* One skill badge. Admins tap it to step E → I → B → none. */}
                <button
                  onClick={e => { e.stopPropagation(); if (isAdmin) handleSetSkill(p.name, nextSkill(p.skill)); }}
                  disabled={!isAdmin}
                  title={skill ? skill.name : 'No level set'}
                  aria-label={`${p.name}: ${skill ? skill.name : 'no level set'}${isAdmin ? '. Tap to change' : ''}`}
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center text-sm font-black flex-shrink-0 ${
                    skill ? `${skill.bg} ${skill.color}` : 'border-slate-700/60 text-slate-600'
                  }`}
                >
                  {skill ? skill.label : '–'}
                </button>

                {/* Balance (admins only; members see their own in Wallet) */}
                {(isAdmin || showBalances) && (
                  <span className={`w-[68px] text-right text-xs font-black tabular-nums flex-shrink-0 ${bal < 0 || isLow ? 'text-red-400' : 'text-teal-400'}`}>
                    {bal < 0 ? '−' : ''}${Math.abs(bal).toFixed(2)}
                  </span>
                )}
                {canSeeDetails && (
                  <ChevronDown size={14} className={`text-slate-500 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                )}
              </div>

              {open && (
                <div className="mt-2 pt-2 border-t border-white/[0.06] flex flex-col gap-2" onClick={e => e.stopPropagation()}>
                  {editingEmail === p.name ? (
                    <div className="flex items-center gap-2">
                      <Mail size={12} className="text-violet-500 flex-shrink-0" />
                      <input
                        type="email"
                        value={emailDraft}
                        onChange={e => setEmailDraft(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') handleSaveEmail(p.name); if (e.key === 'Escape') handleCancelEmail(); }}
                        placeholder="your@email.com"
                        autoFocus
                        className="flex-1 min-w-0 bg-slate-950/40 border border-slate-800 rounded-lg px-2 py-1 text-xs text-slate-100 placeholder-slate-600 outline-none focus:border-violet-500/40"
                      />
                      <button onClick={() => handleSaveEmail(p.name)} className="text-teal-400 p-0.5" aria-label="Save email"><Check size={14} /></button>
                      <button onClick={handleCancelEmail} className="text-slate-500 p-0.5" aria-label="Cancel"><X size={14} /></button>
                    </div>
                  ) : (
                    <button className="flex items-center gap-2 text-left min-w-0" onClick={() => handleEditEmail(p.name, p.email)}>
                      <Mail size={12} className={p.email ? 'text-violet-500/80' : 'text-slate-600'} />
                      <span className={`text-xs truncate ${p.email ? 'text-slate-400' : 'text-slate-600'}`}>{p.email ?? 'Add email...'}</span>
                    </button>
                  )}
                  {isAdmin && (
                    <div className="flex flex-wrap gap-2">
                      {p.avatar_url && (
                        <button onClick={() => handleAdminRemoveAvatar(p.name)} className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-800/60 text-slate-300">
                          <Camera size={12} /> Remove photo
                        </button>
                      )}
                      <button
                        onClick={() => {
                          if (!verifyAdminPin()) return;
                          if (!window.confirm(`Settle & archive ${p.name}?\n\nCurrent balance: ${p.balance.toFixed(2)}\nThis will zero their balance and remove them from active views.`)) return;
                          handleSettleAndArchive(p.name);
                        }}
                        className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-amber-900/20 text-amber-300"
                      >
                        <Archive size={12} /> Settle & Archive
                      </button>
                      <button onClick={() => handleDeletePlayer(p.name)} className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-red-900/20 text-red-300">
                        <Trash2 size={12} /> Delete
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Archived players section */}
      {archivedPlayers.length > 0 && (
        <div className="mt-6">
          <button
            onClick={() => setShowArchived(v => !v)}
            className="flex items-center gap-2 text-xs text-slate-500 hover:text-slate-400 mb-3 transition-colors"
          >
            <ArchiveRestore size={12} />
            Archived players ({archivedPlayers.length})
            <span className="text-slate-600">{showArchived ? '▲' : '▼'}</span>
          </button>
          {showArchived && (
            <div className="flex flex-col gap-2">
              {archivedPlayers.map(p => (
                <div key={p.name} style={AURORA_CARD_BG}
                  className="flex items-center justify-between rounded-2xl p-3 border border-slate-700/30 opacity-60">
                  <div>
                    <div className="text-xs font-semibold text-slate-400 uppercase">{p.name}</div>
                    <div className="text-[10px] text-slate-600">Balance: ${p.balance.toFixed(2)}</div>
                  </div>
                  {isAdmin && (
                    <button
                      onClick={() => {
                        if (!verifyAdminPin()) return;
                        handleUnarchivePlayer(p.name);
                      }}
                      className="text-[10px] text-violet-400 hover:text-violet-300 flex items-center gap-1 border border-violet-700/30 px-2 py-1 rounded-lg transition-colors"
                    >
                      <ArchiveRestore size={10} /> Unarchive
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="text-[10px] uppercase font-bold tracking-widest text-slate-500 text-center mt-6">
        Sorted A–Z · Long press to delete
      </div>
    </div>
  );
}
