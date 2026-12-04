import { useEffect, useState } from 'react';
import { Wallet, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import {
  METHOD_LABELS, readPaymentConfig,
  type GuestRule, type MethodType, type PayMethod, type PaymentMode, type PriceMode,
} from '../../lib/payments';

const MODES: { id: PaymentMode; label: string; hint: string }[] = [
  { id: 'wallet', label: 'Prepaid wallet', hint: 'Members top up in advance; each session is taken from their balance.' },
  { id: 'per_session', label: 'Pay per session', hint: 'Each session is charged after it ends; members pay what they owe.' },
  { id: 'off', label: 'No payments', hint: 'Players pay the venue themselves. The app only tracks RSVPs.' },
];

const HANDLE_HINT: Record<MethodType, string> = {
  interac: 'Email or phone',
  upi: 'UPI ID, e.g. name@bank',
  paypal: 'PayPal.me username',
  venmo: 'Venmo username',
  zelle: 'Email or phone',
  bank: 'Account details',
  cash: 'Where to pay (optional)',
  other: 'How to pay',
};

const CURRENCIES = ['CAD', 'USD', 'INR', 'GBP', 'EUR', 'AUD', 'NZD', 'SGD', 'AED', 'MYR'];

const input = 'w-full bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none';
const chip = (on: boolean) =>
  `flex-1 px-2 py-2 rounded-xl text-xs font-semibold border transition-colors ${
    on ? 'bg-violet-500/20 border-violet-400/60 text-violet-200' : 'bg-slate-800/50 border-slate-700/40 text-slate-400'
  }`;

// The first way to pay sets the old payment_recipient_* keys that the email
// and reminder functions read.
function recipientRows(methods: PayMethod[]): { key: string; value: string }[] {
  const rows: { key: string; value: string }[] = [];
  const payee = methods.find(m => m.payee)?.payee;
  if (payee) rows.push({ key: 'payment_recipient_name', value: payee });
  const interac = methods.find(m => m.type === 'interac' && m.handle.includes('@'));
  if (interac) rows.push({ key: 'payment_recipient_email', value: interac.handle });
  return rows;
}

// Admin → Payments: how this club collects money. Nothing here moves money;
// it sets how charges are worked out and how players are told to pay.
export default function PaymentSettings() {
  const { settings, loadSettings, showToast, verifyAdminPin } = useApp();
  const cfg = readPaymentConfig(settings);

  const [mode, setMode] = useState<PaymentMode>(cfg.mode);
  const [priceMode, setPriceMode] = useState<PriceMode>(cfg.priceMode);
  const [fixedPrice, setFixedPrice] = useState(String(cfg.fixedPrice || ''));
  const [guestRule, setGuestRule] = useState<GuestRule>(cfg.guestRule);
  const [currency, setCurrency] = useState(cfg.currency);
  const [maxOwed, setMaxOwed] = useState(String(cfg.maxOwed));
  const [methods, setMethods] = useState<PayMethod[]>(cfg.methods);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const c = readPaymentConfig(settings);
    setMode(c.mode); setPriceMode(c.priceMode); setFixedPrice(String(c.fixedPrice || ''));
    setGuestRule(c.guestRule); setCurrency(c.currency); setMaxOwed(String(c.maxOwed));
    setMethods(c.methods);
  }, [settings]);

  const updateMethod = (i: number, patch: Partial<PayMethod>) =>
    setMethods(ms => ms.map((m, j) => (j === i ? { ...m, ...patch } : m)));

  const save = async () => {
    if (!verifyAdminPin()) return;
    const price = Number(fixedPrice);
    if (mode !== 'off' && priceMode === 'fixed' && (!Number.isFinite(price) || price <= 0 || price > 10000)) {
      showToast('Enter a fixed price per player'); return;
    }
    const owed = Number(maxOwed);
    if (!Number.isFinite(owed) || owed < 0) { showToast('Enter a valid amount owed (0 to turn off)'); return; }
    const clean = methods
      .map(m => ({ ...m, handle: m.handle.trim(), payee: m.payee?.trim() || undefined }))
      .filter(m => m.handle || m.type === 'cash');
    if (mode !== 'off' && clean.length === 0) {
      showToast('Add at least one way to pay'); return;
    }
    const modeChanged = mode !== cfg.mode;
    if (modeChanged && !window.confirm(
      `Switch to "${MODES.find(m => m.id === mode)?.label}"?\n\nThis changes how the next sessions are charged. Past charges and balances stay as they are.`,
    )) return;

    setSaving(true);
    const rows = [
      { key: 'payment_mode', value: mode },
      { key: 'price_mode', value: priceMode },
      { key: 'fixed_price', value: priceMode === 'fixed' ? String(price) : '' },
      { key: 'guest_rule', value: guestRule },
      { key: 'club_currency', value: currency },
      { key: 'max_owed', value: String(owed) },
      { key: 'payment_methods', value: JSON.stringify(clean) },
      // Emails and reminders still read the old recipient keys: keep them in step.
      ...recipientRows(clean),
    ];
    const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
    setSaving(false);
    if (error) { showToast(`Save failed: ${error.message}`); return; }
    await loadSettings();
    showToast('Payment settings saved');
  };

  return (
    <div className="neon-card card-cyan mb-4">
      <div className="flex items-center gap-2 mb-1">
        <Wallet size={16} className="text-violet-400" aria-hidden="true" />
        <span className="text-sm font-semibold text-slate-200">Payments</span>
      </div>
      <p className="text-[11px] text-slate-500 mb-3">
        How your club collects money. CourtCrew never takes or holds money: players pay the organiser directly and admins confirm it here.
      </p>

      <div className="text-[11px] text-slate-400 mb-1">How members pay</div>
      <div className="flex gap-1.5 mb-1">
        {MODES.map(m => (
          <button key={m.id} onClick={() => setMode(m.id)} className={chip(mode === m.id)}>{m.label}</button>
        ))}
      </div>
      <p className="text-[11px] text-slate-500 mb-3">{MODES.find(m => m.id === mode)?.hint}</p>

      {mode !== 'off' && (
        <>
          <div className="text-[11px] text-slate-400 mb-1">Session price</div>
          <div className="flex gap-1.5 mb-2">
            <button onClick={() => setPriceMode('split')} className={chip(priceMode === 'split')}>Split court cost</button>
            <button onClick={() => setPriceMode('fixed')} className={chip(priceMode === 'fixed')}>Fixed price</button>
          </div>
          {priceMode === 'fixed' && (
            <div className="flex items-center gap-2 mb-2">
              <input
                type="number" min="0" step="0.5" value={fixedPrice}
                onChange={e => setFixedPrice(e.target.value)}
                placeholder="10" className={`${input} w-28`} aria-label="Price per player"
              />
              <span className="text-[11px] text-slate-500">{currency} per player, per session</span>
            </div>
          )}

          <div className="text-[11px] text-slate-400 mb-1 mt-2">Guests</div>
          <div className="flex gap-1.5 mb-3">
            <button onClick={() => setGuestRule('host')} className={chip(guestRule === 'host')}>Charged to the host</button>
            <button onClick={() => setGuestRule('in_person')} className={chip(guestRule === 'in_person')}>Pay in person</button>
          </div>

          <div className="flex gap-3 mb-3">
            <label className="flex-1">
              <span className="text-[11px] text-slate-400 block mb-1">Currency</span>
              <select value={currency} onChange={e => setCurrency(e.target.value)} className={input}>
                {(CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES]).map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            {mode === 'per_session' && (
              <label className="flex-1">
                <span className="text-[11px] text-slate-400 block mb-1">Block RSVP if owing over</span>
                <input type="number" min="0" step="1" value={maxOwed} onChange={e => setMaxOwed(e.target.value)} className={input} />
              </label>
            )}
          </div>
          {mode === 'wallet' && (
            <p className="text-[11px] text-slate-500 -mt-1 mb-3">The minimum balance to vote is under Balance rules.</p>
          )}

          <div className="text-[11px] text-slate-400 mb-1">Ways to pay</div>
          {methods.length === 0 && (
            <p className="text-[11px] text-slate-500 mb-2">
              None added yet.
            </p>
          )}
          <div className="space-y-2 mb-2">
            {methods.map((m, i) => (
              <div key={i} className="bg-slate-900/50 border border-slate-700/40 rounded-xl p-2 space-y-1.5">
                <div className="flex gap-1.5">
                  <select
                    value={m.type}
                    onChange={e => updateMethod(i, { type: e.target.value as MethodType })}
                    className={`${input} flex-1`} aria-label="Payment method"
                  >
                    {(Object.keys(METHOD_LABELS) as MethodType[]).map(t => <option key={t} value={t}>{METHOD_LABELS[t]}</option>)}
                  </select>
                  <button
                    onClick={() => setMethods(ms => ms.filter((_, j) => j !== i))}
                    className="px-3 rounded-xl bg-slate-800/60 border border-slate-700/40 text-slate-400 hover:text-rose-300"
                    aria-label="Remove this method"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <input value={m.handle} onChange={e => updateMethod(i, { handle: e.target.value })} placeholder={HANDLE_HINT[m.type]} className={input} />
                <input value={m.payee ?? ''} onChange={e => updateMethod(i, { payee: e.target.value })} placeholder="Paid to (name, optional)" className={input} />
              </div>
            ))}
          </div>
          {methods.length < 8 && (
            <button
              onClick={() => setMethods(ms => [...ms, { type: 'interac', handle: '' }])}
              className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-violet-300 bg-slate-800/50 border border-dashed border-slate-600/60 rounded-xl py-2 mb-3"
            >
              <Plus size={13} /> Add a way to pay
            </button>
          )}
        </>
      )}

      <button
        onClick={save} disabled={saving}
        className="w-full bg-slate-800/60 hover:bg-slate-700/60 disabled:opacity-50 text-slate-100 rounded-xl py-2 text-sm font-semibold transition-colors border border-slate-700/40"
      >
        {saving ? 'Saving…' : 'Save payment settings'}
      </button>
    </div>
  );
}
