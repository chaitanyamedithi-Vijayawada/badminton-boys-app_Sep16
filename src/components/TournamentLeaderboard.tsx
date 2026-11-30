import { useMemo, useState } from 'react';
import { Medal, Settings2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useApp } from '../context/AppContext';
import {
  parsePoints, standingsForYear, ranks, hallOfFame, yearsWithResults,
  type FormatFilter, type PointValues, type ResultRow,
} from '../lib/leaderboard';

const GOLD = '#facc15';
const SILVER = '#cbd5e1';
const BRONZE = '#d97706';
const POINTS_KEY = 'tournament_points';

// Yearly leaderboard + text-only Hall of fame, worked out from the Winners
// board rows. Points per finish are the club setting `tournament_points`.
export default function TournamentLeaderboard({ rows, isAdmin }: { rows: ResultRow[]; isAdmin: boolean }) {
  const { settings } = useApp();
  const pts = useMemo(() => parsePoints(settings[POINTS_KEY]), [settings]);
  const thisYear = new Date().getFullYear();
  const years = useMemo(() => {
    const ys = yearsWithResults(rows);
    return ys.includes(thisYear) ? ys : [thisYear, ...ys];
  }, [rows, thisYear]);
  const [year, setYear] = useState(thisYear);
  const [filter, setFilter] = useState<FormatFilter>('all');
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(false);

  const list = useMemo(() => standingsForYear(rows, year, pts, filter), [rows, year, pts, filter]);
  const place = useMemo(() => ranks(list), [list]);
  const fame = useMemo(() => hallOfFame(rows, thisYear, pts), [rows, thisYear, pts]);
  const shown = showAll ? list : list.slice(0, 10);

  const chip = (on: boolean) => on
    ? { background: GOLD, color: '#1a1300', borderColor: GOLD }
    : { background: 'rgba(255,255,255,0.04)', color: '#94a3b8', borderColor: 'rgba(255,255,255,0.12)' };

  return (
    <div className="mb-6">
      <div className="rounded-2xl border p-4" style={{ borderColor: 'rgba(250,204,21,0.35)', background: 'rgba(250,204,21,0.05)' }}>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Medal size={20} style={{ color: GOLD }} />
            <div className="text-base font-bold text-white">{year} Leaderboard</div>
          </div>
          {isAdmin && (
            <button onClick={() => setEditing(e => !e)} aria-label="Edit points"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white">
              {editing ? <X size={16} /> : <Settings2 size={16} />}
            </button>
          )}
        </div>

        {editing && <PointsEditor current={pts} onDone={() => setEditing(false)} />}

        {years.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto mb-2 -mx-1 px-1">
            {years.map(y => (
              <button key={y} onClick={() => { setYear(y); setShowAll(false); }}
                className="px-3 py-1 rounded-full text-xs font-bold border flex-shrink-0" style={chip(y === year)}>{y}</button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-3 gap-1.5 mb-3">
          {(['all', 'singles', 'doubles'] as FormatFilter[]).map(f => (
            <button key={f} onClick={() => { setFilter(f); setShowAll(false); }}
              className="py-1.5 rounded-lg text-xs font-bold border capitalize" style={chip(f === filter)}>{f}</button>
          ))}
        </div>

        {list.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-4">
            {year === thisYear ? `No ${filter === 'all' ? '' : filter + ' '}tournaments yet this year.` : 'No tournaments that year.'}
          </p>
        ) : (
          <ol className="flex flex-col">
            {shown.map((s, i) => {
              const medal = place[i] === 1 ? GOLD : place[i] === 2 ? SILVER : place[i] === 3 ? BRONZE : null;
              return (
                <li key={s.name} className="flex items-center gap-3 py-2 border-t first:border-t-0" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
                  <span className="w-6 text-center text-sm font-bold tabular-nums" style={{ color: medal ?? '#64748b' }}>{place[i]}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{s.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {[s.titles && `${s.titles}× 🥇`, s.runnerUps && `${s.runnerUps}× 🥈`, s.thirds && `${s.thirds}× 🥉`, `${s.played} played`]
                        .filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <span className="text-base font-bold tabular-nums" style={{ color: medal ?? '#e2e8f0' }}>{s.points}</span>
                </li>
              );
            })}
          </ol>
        )}
        {list.length > 10 && (
          <button onClick={() => setShowAll(v => !v)} className="w-full mt-2 py-2 text-xs font-semibold text-slate-300">
            {showAll ? 'Show top 10' : `Show all ${list.length}`}
          </button>
        )}
        <p className="text-[11px] text-slate-500 mt-2">
          Champion {pts.champion} · Runner-up {pts.runnerUp} · 3rd {pts.third} · Played {pts.played}. Starts again every Jan 1.
        </p>
      </div>

      {fame.length > 0 && (
        <div className="mt-4">
          <div className="text-xs font-extrabold uppercase tracking-wider text-slate-400 mb-2">🏛️ Hall of fame</div>
          <div className="flex flex-col gap-2">
            {fame.map(f => (
              <div key={f.year} className="rounded-xl border p-3" style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold text-white">{f.year} · {f.leaders.join(' & ')}</span>
                  <span className="text-xs font-semibold tabular-nums" style={{ color: GOLD }}>{f.points} pts</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  {f.tournaments.map(t => `${t.name}: ${t.champions.join(' & ')}`).join(' · ')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function PointsEditor({ current, onDone }: { current: PointValues; onDone: () => void }) {
  const { showToast, loadSettings } = useApp();
  const [v, setV] = useState(current);
  const [saving, setSaving] = useState(false);
  const fields: [keyof PointValues, string][] = [['champion', 'Champion'], ['runnerUp', 'Runner-up'], ['third', '3rd place'], ['played', 'Played']];
  const save = async () => {
    setSaving(true);
    const { error } = await supabase.from('settings').upsert({ key: POINTS_KEY, value: JSON.stringify(v) }, { onConflict: 'key' });
    setSaving(false);
    if (error) { showToast("Couldn't save the points. Try again."); return; }
    showToast('Points saved');
    loadSettings?.();
    onDone();
  };
  return (
    <div className="rounded-xl p-3 mb-3 border border-white/10 bg-black/20">
      <div className="grid grid-cols-4 gap-2 mb-3">
        {fields.map(([k, label]) => (
          <label key={k} className="text-[11px] text-slate-400">
            {label}
            <input type="number" min={0} max={1000} inputMode="numeric" value={v[k]}
              onChange={e => setV({ ...v, [k]: Math.max(0, Math.min(1000, Math.round(Number(e.target.value) || 0))) })}
              className="w-full mt-1 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white text-sm" />
          </label>
        ))}
      </div>
      <button onClick={save} disabled={saving} className="w-full py-2 rounded-lg text-sm font-bold disabled:opacity-50"
        style={{ background: GOLD, color: '#1a1300' }}>{saving ? 'Saving…' : 'Save points'}</button>
    </div>
  );
}
