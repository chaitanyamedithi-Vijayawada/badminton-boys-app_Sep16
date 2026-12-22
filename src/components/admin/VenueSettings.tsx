import { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { readVenue } from '../../lib/courtRequest';
import { courtsBookedFor, courtsBookedKey } from '../../lib/waitlist';
import { getSessionLabel } from '../../lib/cutoff';

// Admin → Group → Venue: how many courts the group books, and how to reach the
// venue. When more players come than the booked courts hold, admins get an
// alert and a ready-made email or text asking the venue for another court.
export default function VenueSettings() {
  const { settings, loadSettings, showToast, verifyAdminPin, playDays } = useApp();
  const saved = readVenue(settings);
  const [form, setForm] = useState({
    venue_name: saved.name, venue_email: saved.email, venue_phone: saved.phone, venue_from_email: saved.fromEmail,
  });
  // One number per play day the group has; blank = no limit that day.
  const [byDay, setByDay] = useState<Record<string, string>>({});
  useEffect(() => {
    setByDay(Object.fromEntries(playDays.map(pd => {
      const n = courtsBookedFor(settings, pd.id);
      return [pd.id, n ? String(n) : ''];
    })));
  }, [settings, playDays]);
  useEffect(() => {
    const v = readVenue(settings);
    setForm({ venue_name: v.name, venue_email: v.email, venue_phone: v.phone, venue_from_email: v.fromEmail });
  }, [settings]);

  const save = async () => {
    if (!verifyAdminPin()) return;
    const dayRows: { key: string; value: string }[] = [];
    for (const pd of playDays) {
      const raw = (byDay[pd.id] ?? '').trim();
      const d = Math.floor(Number(raw));
      if (raw && (!Number.isFinite(d) || d < 1 || d > 20)) { showToast(`${getSessionLabel(pd.id)}: enter 1 to 20, or leave it blank`); return; }
      dayRows.push({ key: courtsBookedKey(pd.id), value: raw ? String(d) : '0' });
    }
    const email = form.venue_email.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast('That venue email looks wrong'); return; }
    const fromEmail = form.venue_from_email.trim();
    if (fromEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) { showToast('That send-from email looks wrong'); return; }
    const rows = [
      ...dayRows,
      { key: 'venue_name', value: form.venue_name.trim().slice(0, 80) },
      { key: 'venue_email', value: email.slice(0, 120) },
      { key: 'venue_phone', value: form.venue_phone.trim().slice(0, 40) },
      { key: 'venue_from_email', value: fromEmail.slice(0, 120) },
    ];
    const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
    if (error) { showToast(`Could not save: ${error.message}`); return; }
    await loadSettings();
    showToast(dayRows.some(r => r.value !== '0') ? 'Venue saved' : 'Venue saved. Courts open on their own as players join');
  };

  const field = (k: keyof typeof form, label: string, ph: string, type = 'text', mode?: 'numeric' | 'email' | 'tel') => (
    <div key={k}>
      <label className="text-[11px] text-slate-400 block mb-1">{label}</label>
      <input
        type={type} inputMode={mode} value={form[k]} placeholder={ph}
        onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))}
        className="w-full bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none mb-2"
      />
    </div>
  );

  return (
    <div className="neon-card card-cyan mb-4">
      <div className="text-sm font-semibold text-slate-200 mb-1">Venue and extra courts</div>
      <p className="text-[11px] text-slate-500 mb-3">
        The app opens only the courts you book. Extra players wait, and admins get an alert with a ready-made email or text to the venue; you press Send. When the venue says yes, tap Approve Court on Home and the waitlist moves up. Leave a day empty to let its courts open on their own.
      </p>
      {playDays.length > 0 && (
        <div className="mb-2">
          <div className="text-[11px] text-slate-400 mb-1">Courts you book each session</div>
          <div className="grid grid-cols-2 gap-2">
            {playDays.map(pd => (
              <label key={pd.id} className="text-[11px] text-slate-400">
                {getSessionLabel(pd.id)}
                <input
                  type="number" inputMode="numeric" value={byDay[pd.id] ?? ''} placeholder="No limit"
                  onChange={e => setByDay(d => ({ ...d, [pd.id]: e.target.value }))}
                  className="w-full mt-1 bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none"
                />
              </label>
            ))}
          </div>
        </div>
      )}
      {field('venue_name', 'Venue or contact name (optional)', 'e.g. Front desk')}
      {field('venue_email', 'Venue email', 'bookings@venue.com', 'email', 'email')}
      {field('venue_phone', 'Venue phone (for a text)', '+1 604 555 0100', 'tel', 'tel')}
      {field('venue_from_email', 'Send from (Gmail, optional)', 'yourgroup@gmail.com', 'email', 'email')}
      <p className="text-[11px] text-slate-500 mb-2">Open in Gmail uses this account. It must be signed in on the device you send from.</p>
      <button onClick={save} className="w-full mt-1 bg-slate-800/60 hover:bg-slate-700/60 text-slate-100 rounded-xl py-2 text-sm font-semibold transition-colors border border-slate-700/40">Save venue</button>
    </div>
  );
}
