import { useCallback, useEffect, useState } from 'react';
import { Trophy, Plus, Trash2, X, FlaskConical, RotateCcw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useApp } from '../context/AppContext';
import { notifyTournamentWinners } from '../lib/notifications';
import { cupResult, cupResultOrSimulated, playersOf, type CupResult, type CupTournament, type CupTeam, type CupMatch } from '../lib/cupResult';
import { TEST_PREFIX, formatOf } from '../lib/leaderboard';
import TournamentLeaderboard from './TournamentLeaderboard';

interface CupData { t: CupTournament & { id: string }; teams: CupTeam[]; matches: CupMatch[] }

/** The newest Cup tournament (active or finished) with its teams and matches. */
async function loadLatestCup(): Promise<CupData | null> {
  const { data: tRows } = await supabase.from('tournaments').select('*')
    .order('created_at', { ascending: false }).limit(1);
  const t = tRows?.[0] as (CupTournament & { id: string }) | undefined;
  if (!t) return null;
  const [{ data: teams }, { data: matches }] = await Promise.all([
    supabase.from('tournament_teams').select('*').eq('tournament_id', t.id),
    supabase.from('tournament_matches').select('*').eq('tournament_id', t.id),
  ]);
  return { t, teams: (teams as CupTeam[]) ?? [], matches: (matches as CupMatch[]) ?? [] };
}

interface FormStart { test: boolean; name: string; result: CupResult | null; note: string | null; participants: string[] }

/** Every player on a Cup team, once each. */
function cupPlayers(teams: CupTeam[]): string[] {
  return [...new Set(teams.flatMap(t => playersOf(t.name)))];
}

export interface WinnerRow {
  id: string;
  tournament_name: string;
  played_month: string | null;       // 'YYYY-MM'
  champions: string[];
  runners_up: string[];
  third_place: string[] | null;
  participants: string[] | null;
  format: string | null;            // 'singles' | 'doubles'; null on older rows
  final_score: string | null;
  created_at: string;
}

const GOLD = '#facc15';
const SILVER = '#cbd5e1';
const BRONZE = '#d97706';

/** Players → display text. Doubles with four or more players are shown as
 *  pairs: "Eli & Finn · Gus & Hal" (two teams sharing 3rd). Singles: "Eli · Gus". */
function namesText(names: string[], singles = false): string {
  if (singles) return names.join(' · ');
  if (names.length <= 2) return names.join(' & ');
  const pairs: string[] = [];
  for (let i = 0; i < names.length; i += 2) pairs.push(names.slice(i, i + 2).join(' & '));
  return pairs.join(' · ');
}

function fmtMonth(m: string | null) {
  if (!m) return '';
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

// Tournament winners board. "Add winners from Cup" fills in the names and final
// score from the Cup tournament; the admin checks them and saves. "Test" does
// the same with a test entry (random results if the Cup isn't finished) that
// "Reset test entries" removes. Newest first.
export default function TournamentWinners() {
  const { players, currentUser, pinVerified, showToast } = useApp();
  const isAdmin = currentUser?.role === 'admin' || pinVerified;
  const [rows, setRows] = useState<WinnerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormStart | null>(null);
  const [opening, setOpening] = useState(false);
  // In-app confirms (installed apps can block window.confirm).
  const [confirmRemove, setConfirmRemove] = useState<WinnerRow | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const testRows = rows.filter(r => r.tournament_name.startsWith(TEST_PREFIX));

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('tournament_winners')
      .select('*')
      .order('played_month', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false });
    setRows((data as WinnerRow[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('tournament_winners')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tournament_winners' }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const remove = async (row: WinnerRow) => {
    setBusy(true);
    const { error } = await supabase.from('tournament_winners').delete().eq('id', row.id);
    setBusy(false);
    setConfirmRemove(null);
    if (error) { showToast("Couldn't remove it. Try again."); return; }
    showToast('Removed');
    load();
  };

  const resetTests = async () => {
    setBusy(true);
    const { error } = await supabase.from('tournament_winners').delete().like('tournament_name', `${TEST_PREFIX}%`);
    setBusy(false);
    setConfirmReset(false);
    if (error) { showToast("Couldn't remove the test entries. Try again."); return; }
    showToast('Test entries removed');
    load();
  };

  // Open the form filled in from the Cup tournament.
  const openForm = async (test: boolean) => {
    setOpening(true);
    setConfirmReset(false);
    try {
      const cup = await loadLatestCup();
      if (!cup) { setForm({ test, name: '', result: null, participants: [], note: 'No Cup tournament found. Fill in the names yourself.' }); return; }
      const participants = cupPlayers(cup.teams);
      if (test) {
        const { result, simulated } = cupResultOrSimulated(cup.t, cup.teams, cup.matches);
        setForm({
          test, name: cup.t.name, result, participants,
          note: !result ? 'The Cup has no results to test with. Fill in names yourself.'
            : simulated ? "Test entry: the Cup isn't finished, so these winners come from random test scores."
              : 'Test entry: winners taken from the Cup results.',
        });
      } else {
        const result = cupResult(cup.t, cup.teams, cup.matches);
        setForm({
          test, name: cup.t.name, result, participants,
          note: result ? 'Filled in from the Cup results. Check them and save.'
            : "The Cup final hasn't been played yet, so names are empty. Fill them in or come back after the final.",
        });
      }
    } catch {
      setForm({ test, name: '', result: null, participants: [], note: "Couldn't load the Cup results. Fill in the names yourself." });
    } finally {
      setOpening(false);
    }
  };

  return (
    <div>
      {isAdmin && !form && (
        <div className="mb-4 flex flex-col gap-2">
          <button onClick={() => openForm(false)} disabled={opening}
            className="w-full py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60"
            style={{ background: GOLD, color: '#1a1300' }}>
            <Plus size={16} /> {opening ? 'Loading Cup results…' : 'Add winners from Cup'}
          </button>
          <div className="flex gap-2">
            <button onClick={() => openForm(true)} disabled={opening}
              className="flex-1 py-2.5 rounded-xl border border-amber-400/50 text-amber-300 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60">
              <FlaskConical size={14} /> Test
            </button>
            <button onClick={() => setConfirmReset(true)}
              className="flex-1 py-2.5 rounded-xl border border-red-500/50 text-red-300 text-sm font-semibold flex items-center justify-center gap-1.5">
              <RotateCcw size={14} /> Reset tests{testRows.length ? ` (${testRows.length})` : ''}
            </button>
          </div>
          {confirmReset && (
            <div className="rounded-xl p-3 border border-red-500/60 text-sm">
              <p className="text-slate-200 mb-3">
                {testRows.length
                  ? `Remove ${testRows.length} test ${testRows.length === 1 ? 'entry' : 'entries'} from the Winners board? Real entries stay.`
                  : 'There are no test entries right now.'}
              </p>
              <div className="flex gap-2">
                <button onClick={() => setConfirmReset(false)} className="flex-1 py-2 rounded-lg bg-white/[0.06] text-slate-300">
                  {testRows.length ? 'Cancel' : 'OK'}
                </button>
                {testRows.length > 0 && (
                  <button onClick={resetTests} disabled={busy} className="flex-1 py-2 rounded-lg bg-red-500/80 text-white font-semibold">
                    {busy ? 'Removing…' : 'Yes, remove'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {form && (
        <AddWinnerForm
          start={form}
          clubPlayers={players.filter(p => !p.archived).map(p => p.name).sort((a, b) => a.localeCompare(b))}
          onCancel={() => setForm(null)}
          onSaved={() => { const t = form.test; setForm(null); showToast(t ? 'Test entry added' : 'Winners added 🏆'); load(); }}
          onError={msg => showToast(msg)}
        />
      )}

      {!loading && <TournamentLeaderboard rows={rows} isAdmin={isAdmin} />}

      {loading ? (
        <div className="text-center text-slate-500 text-sm py-10">Loading winners…</div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-3 text-center py-12 px-6">
          <Trophy size={44} style={{ color: GOLD, opacity: 0.5 }} />
          <p className="text-slate-300 text-sm font-semibold">No winners yet</p>
          <p className="text-slate-500 text-xs">
            {isAdmin ? 'Add the winners after each tournament and they\'ll show up here.' : 'Winners will show up here after each tournament.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="text-xs font-extrabold uppercase tracking-wider text-slate-400 mt-2">Every tournament</div>
          {rows.map((r, i) => {
            const singles = formatOf(r) === 'singles';
            return (
            <div key={r.id} className="rounded-2xl overflow-hidden border"
              style={{
                background: 'linear-gradient(160deg, rgba(250,204,21,0.14), rgba(16,15,10,0.95) 55%)',
                borderColor: i === 0 ? 'rgba(250,204,21,0.65)' : 'rgba(250,204,21,0.28)',
                boxShadow: i === 0 ? '0 0 18px rgba(250,204,21,0.25)' : undefined,
              }}>
              <div className="flex items-start justify-between gap-2 p-4 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Trophy size={24} style={{ color: GOLD }} className="flex-shrink-0" />
                  <div className="min-w-0">
                    <div className="text-lg font-bold text-white leading-tight truncate">{r.tournament_name}</div>
                    <div className="text-sm font-semibold" style={{ color: GOLD }}>
                      {fmtMonth(r.played_month)}
                      {r.final_score && <span className="text-slate-400 font-medium"> · Final {r.final_score}</span>}
                    </div>
                  </div>
                </div>
                {isAdmin && (
                  <button onClick={() => setConfirmRemove(r)} aria-label="Remove" className="p-1.5 text-slate-500 hover:text-red-400">
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
              {confirmRemove?.id === r.id && (
                <div className="mx-4 mb-3 rounded-xl p-3 border border-red-500/60 text-sm">
                  <p className="text-slate-200 mb-3">Remove "{r.tournament_name}" from the winners list?</p>
                  <div className="flex gap-2">
                    <button onClick={() => setConfirmRemove(null)} className="flex-1 py-2 rounded-lg bg-white/[0.06] text-slate-300">Cancel</button>
                    <button onClick={() => remove(r)} disabled={busy} className="flex-1 py-2 rounded-lg bg-red-500/80 text-white font-semibold">
                      {busy ? 'Removing…' : 'Yes, remove'}
                    </button>
                  </div>
                </div>
              )}

              <Side label="🥇 Winners" color={GOLD} names={r.champions} singles={singles} big />
              {r.runners_up.length > 0 && (
                <Side label="🥈 Runners-up" color={SILVER} names={r.runners_up} singles={singles} />
              )}
              {(r.third_place?.length ?? 0) > 0 && (
                <Side label="🥉 3rd place" color={BRONZE} names={r.third_place ?? []} singles={singles} />
              )}
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Side({ label, color, names, singles, big }: {
  label: string; color: string; names: string[]; singles: boolean; big?: boolean;
}) {
  return (
    <div className="px-4 pb-4">
      <div className="text-xs font-extrabold uppercase tracking-wider mb-2" style={{ color }}>{label}</div>
      <div className={big ? 'text-lg font-bold text-white' : 'text-base font-semibold text-slate-200'}>
        {namesText(names, singles)}
      </div>
    </div>
  );
}

function NamesInput({ label, color, names, setNames, clubPlayers }: {
  label: string; color: string; names: string[]; setNames: (v: string[]) => void; clubPlayers: string[];
}) {
  const [text, setText] = useState('');
  const add = (n: string) => {
    const v = n.trim();
    if (v && !names.includes(v)) setNames([...names, v]);
    setText('');
  };
  const suggestions = text.trim()
    ? clubPlayers.filter(p => p.toLowerCase().includes(text.trim().toLowerCase()) && !names.includes(p)).slice(0, 5)
    : [];
  return (
    <div className="mb-2">
      <div className="text-xs font-bold mb-1.5" style={{ color }}>{label}</div>
      {names.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {names.map(n => (
            <span key={n} className="px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1"
              style={{ background: color, color: '#111' }}>
              {n}
              <button onClick={() => setNames(names.filter(x => x !== n))} aria-label={`Remove ${n}`}><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <input value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(text); } }}
          placeholder="Type a name"
          className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-sm" />
        <button onClick={() => add(text)} disabled={!text.trim()}
          className="px-3 rounded-lg text-sm font-bold disabled:opacity-40" style={{ background: color, color: '#111' }}>Add</button>
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {suggestions.map(s => (
            <button key={s} onClick={() => add(s)}
              className="px-2.5 py-1 rounded-full text-xs border border-slate-600 text-slate-300">+ {s}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function AddWinnerForm({ start, clubPlayers, onCancel, onSaved, onError }: {
  start: FormStart; clubPlayers: string[]; onCancel: () => void; onSaved: () => void; onError: (msg: string) => void;
}) {
  const [name, setName] = useState(start.name);
  const [month, setMonth] = useState(() => new Date().toLocaleDateString('en-CA').slice(0, 7));
  const [score, setScore] = useState(start.result?.finalScore ?? '');
  const [champions, setChampions] = useState<string[]>(start.result?.champions ?? []);
  const [runnersUp, setRunnersUp] = useState<string[]>(start.result?.runnersUp ?? []);
  const [third, setThird] = useState<string[]>(start.result?.third ?? []);
  const [participants, setParticipants] = useState<string[]>(start.participants);
  const [format, setFormat] = useState<'singles' | 'doubles'>(
    (start.result?.champions.length ?? 2) === 1 ? 'singles' : 'doubles');
  const [saving, setSaving] = useState(false);

  const canSave = !!name.trim() && !!month && champions.length > 0 && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const title = start.test ? `${TEST_PREFIX}${name.trim().replace(TEST_PREFIX, '')}` : name.trim();
      const { error } = await supabase.from('tournament_winners').insert({
        tournament_name: title,
        played_month: month,
        champions,
        runners_up: runnersUp,
        third_place: third,
        participants: [...new Set([...participants, ...champions, ...runnersUp, ...third])],
        format,
        final_score: score.trim() || null,
      });
      if (error) throw error;
      // Let the whole club know (fire-and-forget; a push failure never blocks saving).
      // Test entries never notify anyone.
      if (!start.test) notifyTournamentWinners(name.trim(), champions);
      onSaved();
    } catch (e) {
      onError("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl p-4 mb-4 border" style={{ background: 'rgba(15,18,20,0.97)', borderColor: 'rgba(250,204,21,0.4)' }}>
      <div className="flex items-center justify-between mb-3">
        <div className="text-base font-bold text-white">{start.test ? 'Test winners entry' : 'Add tournament winners'}</div>
        <button onClick={onCancel} aria-label="Close" className="text-slate-400"><X size={18} /></button>
      </div>
      {start.note && (
        <p className={`text-xs mb-3 rounded-lg px-3 py-2 ${start.test ? 'bg-amber-400/10 text-amber-200' : 'bg-white/[0.05] text-slate-300'}`}>
          {start.note}{start.test ? " It won't notify anyone. Remove it with Reset tests." : ''}
        </p>
      )}

      <label className="block text-xs text-slate-400 mb-1">Tournament name</label>
      <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Winter Cup"
        className="w-full mb-3 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-sm" />

      <div className="flex gap-2 mb-4">
        <div className="flex-1 min-w-0">
          <label className="block text-xs text-slate-400 mb-1">Month played</label>
          <input type="month" value={month} onChange={e => setMonth(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-sm" />
        </div>
        <div className="flex-1 min-w-0">
          <label className="block text-xs text-slate-400 mb-1">Final score (optional)</label>
          <input value={score} onChange={e => setScore(e.target.value)} placeholder="21–18"
            className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-sm" />
        </div>
      </div>

      <label className="block text-xs text-slate-400 mb-1">Type</label>
      <div className="grid grid-cols-2 gap-2 mb-4">
        {(['doubles', 'singles'] as const).map(f => (
          <button key={f} onClick={() => setFormat(f)}
            className="py-2 rounded-lg text-sm font-semibold border capitalize"
            style={format === f ? { background: GOLD, color: '#1a1300', borderColor: GOLD } : { borderColor: 'rgba(255,255,255,0.12)', color: '#94a3b8' }}>
            {f}
          </button>
        ))}
      </div>

      <NamesInput label="🥇 Winners" color={GOLD} names={champions} setNames={setChampions} clubPlayers={clubPlayers} />
      <NamesInput label="🥈 Runners-up" color={SILVER} names={runnersUp} setNames={setRunnersUp} clubPlayers={clubPlayers} />
      <NamesInput label="🥉 3rd place" color={BRONZE} names={third} setNames={setThird} clubPlayers={clubPlayers} />
      <NamesInput label="👥 Everyone who played (1 point each)" color="#94a3b8" names={participants} setNames={setParticipants} clubPlayers={clubPlayers} />
      <div className="mb-3" />

      <button onClick={save} disabled={!canSave}
        className="w-full py-3 rounded-xl text-sm font-bold disabled:opacity-40 mt-1"
        style={{ background: GOLD, color: '#1a1300' }}>
        {saving ? 'Saving…' : start.test ? 'Save test entry' : 'Save'}
      </button>
    </div>
  );
}
