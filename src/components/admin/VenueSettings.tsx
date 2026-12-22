import { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { readVenue } from '../../lib/courtRequest';

// Admin → Group → Venue: how many courts the group books, and how to reach the
// venue. When more players come than the booked courts hold, admins get an
// alert and a ready-made email or text asking the venue for another court.
export default function VenueSettings() {
  const { settings, loadSettings, showToast, verifyAdminPin } = useApp();
  const saved = readVenue(settings);
  const [form, setForm] = useState({
    courts_booked: saved.courtsBooked ? String(saved.courtsBooked) : '',
    venue_name: saved.name, venue_email: saved.email, venue_phone: saved.phone,
  });
  useEffect(() => {
    const v = readVenue(settings);
    setForm({ courts_booked: v.courtsBooked ? String(v.courtsBooked) : '', venue_name: v.name, venue_email: v.email, venue_phone: v.phone });
  }, [settings]);

  const save = async () => {
    if (!verifyAdminPin()) return;
    const n = form.courts_booked.trim() === '' ? 0 : Math.floor(Number(form.courts_booked));
    if (!Number.isFinite(n) || n < 0 || n > 20) { showToast('Courts booked: enter 0 to 20'); return; }
    const email = form.venue_email.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast('That venue email looks wrong'); return; }
    const rows = [
      { key: 'courts_booked', value: String(n) },
      { key: 'venue_name', value: form.venue_name.trim().slice(0, 80) },
      { key: 'venue_email', value: email.slice(0, 120) },
      { key: 'venue_phone', value: form.venue_phone.trim().slice(0, 40) },
    ];
    const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
    if (error) { showToast(`Could not save: ${error.message}`); return; }
    await loadSettings();
    showToast(n > 0 ? 'Venue saved' : 'Venue saved. Courts open on their own as players join');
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
        The app opens only the courts you book. Extra players wait, and admins get an alert with a ready-made email or text to the venue; you press Send. When the venue says yes, tap Court confirmed on Home and the waitlist moves up. Leave courts booked empty to let courts open on their own.
      </p>
      {field('courts_booked', 'Courts you book each session', 'e.g. 2', 'number', 'numeric')}
      {field('venue_name', 'Venue or contact name (optional)', 'e.g. Front desk')}
      {field('venue_email', 'Venue email', 'bookings@venue.com', 'email', 'email')}
      {field('venue_phone', 'Venue phone (for a text)', '+1 604 555 0100', 'tel', 'tel')}
      <button onClick={save} className="w-full mt-1 bg-slate-800/60 hover:bg-slate-700/60 text-slate-100 rounded-xl py-2 text-sm font-semibold transition-colors border border-slate-700/40">Save venue</button>
    </div>
  );
}
