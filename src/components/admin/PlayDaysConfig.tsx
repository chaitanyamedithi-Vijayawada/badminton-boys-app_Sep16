// Admin card: the club's weekly play days (any weekdays, up to 3 sessions on
// the same weekday) and the club's time zone. Saved to `settings` as
// play_days (JSON) and club_timezone. See lib/schedule.ts.
import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import {
  WEEKDAYS, MAX_PLAY_DAYS, MAX_SESSIONS_PER_DAY, DEFAULT_TIME_ZONE,
  cleanPlayDays, cutoffLabel, dayLabel, formatTimeRange, isValidTimeZone,
  readPlayDays, readTimeZone, sessionHours, sessionLabel, weekdaysMondayFirst,
  type PlayDay, type Weekday,
} from '../../lib/schedule';

const COMMON_ZONES = [
  'America/Vancouver', 'America/Edmonton', 'America/Winnipeg', 'America/Toronto',
  'America/Halifax', 'America/St_Johns', 'America/Los_Angeles', 'America/Denver',
  'America/Chicago', 'America/New_York', 'Europe/London', 'Asia/Kolkata',
  'Asia/Singapore', 'Australia/Sydney', 'Pacific/Auckland',
];

function allZones(current: string): string[] {
  let zones: string[] = [];
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
    zones = intl.supportedValuesOf ? intl.supportedValuesOf('timeZone') : [];
  } catch { /* older browsers */ }
  if (zones.length === 0) zones = COMMON_ZONES;
  return zones.includes(current) ? zones : [current, ...zones];
}

type Row = PlayDay & { key: number };

const inputCls = 'w-full bg-slate-800/60 border border-slate-700/60 rounded-lg px-2 py-1.5 text-sm text-slate-100';

function deviceZone(): string {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return z && isValidTimeZone(z) ? z : DEFAULT_TIME_ZONE;
  } catch { return DEFAULT_TIME_ZONE; }
}

// A first suggestion for a new group; the admin changes it before saving.
const SETUP_SUGGESTION: PlayDay = { id: '', day: 'saturday', start: '09:00', end: '11:00', cutoffDaysBefore: 1, cutoffTime: '18:00' };

/**
 * `setup`: the first-run version on Home for a new group. It starts from one
 * suggested session (not the built-in Sat + Wed), also asks the court price
 * per hour, and saves without a confirm step.
 */
export default function PlayDaysConfig({ setup = false }: { setup?: boolean } = {}) {
  const { settings, loadSettings, showToast, verifyAdminPin } = useApp();
  const saved = useMemo(() => (setup ? [SETUP_SUGGESTION] : readPlayDays(settings)), [settings, setup]);
  const savedTz = setup && !settings.club_timezone ? deviceZone() : readTimeZone(settings);
  const [rate, setRate] = useState(settings.court_rate ?? '');

  const [rows, setRows] = useState<Row[]>([]);
  const [tz, setTz] = useState(savedTz);
  const [saving, setSaving] = useState(false);
  const [nextKey, setNextKey] = useState(1000);

  useEffect(() => {
    setRows(saved.map((d, i) => ({ ...d, key: i })));
    setTz(savedTz);
  }, [saved, savedTz]);

  const zones = useMemo(() => allZones(tz), [tz]);

  const update = (key: number, patch: Partial<PlayDay>) =>
    setRows(rs => rs.map(r => {
      if (r.key !== key) return r;
      const next = { ...r, ...patch };
      // A session moved to another weekday gets a fresh id on save.
      if (patch.day && patch.day !== r.day) next.id = '';
      return next;
    }));

  const add = () => {
    if (rows.length >= MAX_PLAY_DAYS) { showToast(`At most ${MAX_PLAY_DAYS} sessions a week`); return; }
    // Suggest the first weekday the club doesn't play yet.
    const free = weekdaysMondayFirst().find(w => !rows.some(r => r.day === w)) ?? 'saturday';
    setRows(rs => [...rs, {
      key: nextKey, id: '', day: free, start: '18:00', end: '20:00', cutoffDaysBefore: 1, cutoffTime: '17:00',
    }]);
    setNextKey(k => k + 1);
  };

  const remove = (key: number) => setRows(rs => rs.filter(r => r.key !== key));

  const problems: string[] = [];
  if (rows.length === 0) problems.push('Add at least one session.');
  WEEKDAYS.forEach(w => {
    if (rows.filter(r => r.day === w).length > MAX_SESSIONS_PER_DAY) {
      problems.push(`At most ${MAX_SESSIONS_PER_DAY} sessions on ${dayLabel(w)}.`);
    }
  });
  rows.forEach(r => {
    if (!r.start || !r.end) problems.push(`${dayLabel(r.day)}: set a start and end time.`);
    else if (sessionHours(r) > 8) problems.push(`${dayLabel(r.day)}: a session can be at most 8 hours.`);
  });
  if (!isValidTimeZone(tz)) problems.push('Pick a valid time zone.');
  const rateNum = Number(rate);
  if (setup && !(rate.trim() !== '' && Number.isFinite(rateNum) && rateNum >= 0 && rateNum <= 1000)) {
    problems.push('Enter the court price per hour (0 if it is free).');
  }

  const handleSave = async () => {
    if (!verifyAdminPin()) return;
    if (problems.length) { showToast(problems[0]); return; }
    const cleaned = cleanPlayDays(rows.map(({ key: _key, ...pd }) => ({ ...pd, id: pd.id || undefined })));
    const removed = saved.filter(s => !cleaned.some(c => c.id === s.id));
    const summary = cleaned.map(d => `• ${sessionLabel(d, cleaned)}: ${formatTimeRange(d)}, cutoff ${cutoffLabel(d)}`).join('\n');
    const warn = removed.length
      ? `\n\nNo longer played: ${removed.map(r => sessionLabel(r, saved)).join(', ')}. Past sessions stay in History; RSVPs already made for their next session will be hidden.`
      : '';
    if (!setup && !window.confirm(`Save these weekly sessions?\n\n${summary}\n\nTime zone: ${tz}${warn}`)) return;

    setSaving(true);
    const entries: { key: string; value: string }[] = [
      { key: 'play_days', value: JSON.stringify(cleaned) },
      { key: 'club_timezone', value: tz },
    ];
    if (setup) entries.push({ key: 'court_rate', value: String(Math.round(rateNum * 100) / 100) });
    const { error } = await supabase.from('settings').upsert(entries, { onConflict: 'key' });
    setSaving(false);
    if (error) { showToast(`Save failed: ${error.message}`); return; }
    await loadSettings();
    showToast(setup ? 'Sessions set up. Players can now say if they are coming.' : 'Play days saved');
  };

  return (
    <div className="neon-card card-lime mb-4">
      <div className="text-sm font-semibold text-slate-200 mb-1 flex items-center gap-2">
        <CalendarDays size={14} /> {setup ? 'Set up your sessions' : 'Play days'}
      </div>
      <p className="text-[11px] text-slate-500 mb-3">
        {setup
          ? 'When does your group play each week? Add each session, then the court price. You can change all of this later in Admin → Play days.'
          : `The group's weekly sessions. Players RSVP from 4 AM the day after a session; RSVP closes 24 hours before it starts, and Going players can drop out until the Cancel by time. Up to ${MAX_SESSIONS_PER_DAY} sessions on the same day.`}
      </p>

      <div className="flex flex-col gap-2 mb-3">
        {rows.map(r => (
          <div key={r.key} className="bg-slate-800/40 border border-slate-700/40 rounded-xl p-2.5">
            <div className="flex items-center gap-2 mb-2">
              <select
                value={r.day}
                onChange={e => update(r.key, { day: e.target.value as Weekday })}
                className={inputCls}
                aria-label="Weekday"
              >
                {weekdaysMondayFirst().map(w => <option key={w} value={w}>{dayLabel(w)}</option>)}
              </select>
              <button
                onClick={() => remove(r.key)}
                className="p-2 rounded-lg text-rose-300 hover:bg-rose-500/10 flex-shrink-0"
                aria-label={`Remove ${dayLabel(r.day)} session`}
              ><Trash2 size={14} /></button>
            </div>
            <div className="grid grid-cols-2 gap-2 mb-2">
              <label className="text-[11px] text-slate-400">Starts
                <input type="time" value={r.start} onChange={e => update(r.key, { start: e.target.value })} className={`${inputCls} mt-0.5`} />
              </label>
              <label className="text-[11px] text-slate-400">Ends
                <input type="time" value={r.end} onChange={e => update(r.key, { end: e.target.value })} className={`${inputCls} mt-0.5`} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-slate-400">Cancel by
                <select
                  value={r.cutoffDaysBefore}
                  onChange={e => update(r.key, { cutoffDaysBefore: Number(e.target.value) })}
                  className={`${inputCls} mt-0.5`}
                >
                  {[0, 1, 2, 3, 4, 5, 6].map(n => (
                    <option key={n} value={n}>{n === 0 ? 'Same day' : `${n} day${n > 1 ? 's' : ''} before`}</option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] text-slate-400">at
                <input type="time" value={r.cutoffTime} onChange={e => update(r.key, { cutoffTime: e.target.value })} className={`${inputCls} mt-0.5`} />
              </label>
            </div>
            {r.start && r.end && r.cutoffTime && (
              <div className="text-[11px] text-slate-500 mt-2">
                {formatTimeRange(r)} · withdraw by {cutoffLabel(r)}
              </div>
            )}
          </div>
        ))}
      </div>

      <button
        onClick={add}
        disabled={rows.length >= MAX_PLAY_DAYS}
        className="w-full mb-3 py-2 rounded-xl border border-dashed border-slate-600 text-slate-300 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
      ><Plus size={14} /> Add a session</button>

      <label className="text-[11px] text-slate-400 block mb-1">Group time zone</label>
      <select value={tz} onChange={e => setTz(e.target.value)} className={`${inputCls} mb-1`}>
        {zones.map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
      </select>
      <p className="text-[10px] text-slate-500 mb-3">
        All session times, RSVP and cancel-by times, and reminders use this zone. Default {DEFAULT_TIME_ZONE.replace(/_/g, ' ')}.
      </p>

      {setup && (
        <>
          <label className="text-[11px] text-slate-400 block mb-1">Court price per hour (one court)</label>
          <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="e.g. 22.70" value={rate}
            onChange={e => setRate(e.target.value)} className={`${inputCls} mb-1`} />
          <p className="text-[10px] text-slate-500 mb-3">Used to work out each player's share after a session.</p>
        </>
      )}

      {problems.length > 0 && <div className="text-[11px] text-amber-400 mb-2">{problems[0]}</div>}
      <button
        onClick={handleSave}
        disabled={saving || problems.length > 0}
        className={setup
          ? 'w-full btn-gradient text-white rounded-xl py-2.5 text-sm font-bold disabled:opacity-50'
          : 'w-full bg-slate-800/60 hover:bg-slate-700/60 text-slate-100 rounded-xl py-2 text-sm font-semibold transition-colors border border-slate-700/40 disabled:opacity-50'}
      >{saving ? 'Saving…' : setup ? 'Save and open sessions' : 'Save play days'}</button>
    </div>
  );
}
