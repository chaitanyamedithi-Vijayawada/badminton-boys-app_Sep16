import { useMemo, useState } from 'react';
import { ArrowRightLeft, History } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { courtPaymentsToSpend, miscChargesToSpend, type TopUpRow } from '../../lib/clubFund';
import {
  HANDOVERS_KEY, readHandovers, holderStart, currentHandover, handoverStatement,
  type FundHandover, type HandoverStatement,
} from '../../lib/fundHandover';
import { formatMoney, readPaymentConfig } from '../../lib/payments';

const input = 'w-full bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none';

// Admin → Money → Fund holder. Shows who holds the club's money and, when they
// step down, works out what they pass on and records the handover. The app
// never moves money: the admin confirms what was actually handed over.
export default function FundHolderCard() {
  const { settings, players, myName, loadSettings, loadWallets, showToast, verifyAdminPin } = useApp();
  const money = (n: number) => formatMoney(n, readPaymentConfig(settings).currency);
  const holderName = settings.fund_manager || '';
  const holder = players.find(p => p.name === holderName);
  const handovers = useMemo(() => readHandovers(settings), [settings]);
  const since = currentHandover(handovers, holderName);

  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [startCashText, setStartCashText] = useState('0');
  const [st, setSt] = useState<HandoverStatement | null>(null);
  const [wallet, setWallet] = useState(0);
  const [handedText, setHandedText] = useState('');
  const [note, setNote] = useState('');
  const [settleWallet, setSettleWallet] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showPast, setShowPast] = useState(false);

  const firstHandover = !since;

  const work = async () => {
    if (!holder?.id) return;
    setBusy(true);
    try {
      const [tu, cp, mc, own] = await Promise.all([
        supabase.from('transactions').select('amount, created_at, note').eq('type', 'top_up'),
        supabase.from('court_payments').select('*'),
        supabase.from('misc_charges').select('*'),
        supabase.from('transactions').select('amount, note').eq('player_id', holder.id),
      ]);
      const err = tu.error || cp.error || mc.error || own.error;
      if (err) { showToast(`Could not load the figures: ${err.message}`); return; }
      const start = firstHandover
        ? { at: null, cash: Number(startCashText) || 0 }
        : holderStart(handovers, holderName);
      const statement = handoverStatement({
        topUps: (tu.data ?? []) as TopUpRow[],
        spend: [...courtPaymentsToSpend(cp.data ?? []), ...miscChargesToSpend(mc.data ?? [])],
        holderId: holder.id,
        start,
        ownTransactions: own.data ?? [],
      });
      setSt(statement);
      // Exact sum (some split charges have more than 2 decimals) so the
      // settling adjustment brings the wallet to exactly zero.
      setWallet((own.data ?? []).reduce((s, t) => s + Number(t.amount), 0));
      setHandedText(Math.abs(statement.toHandOver).toFixed(2));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!st || !to || !holder?.id) return;
    if (!verifyAdminPin()) return;
    const typed = Number(handedText);
    if (!Number.isFinite(typed) || typed < 0) { showToast('Enter the amount'); return; }
    // Negative means the club paid the outgoing holder instead.
    const handedOver = st.toHandOver < 0 ? -typed : typed;
    const lines = [
      `Hand the group fund from ${holderName} to ${to}?`,
      '',
      handedOver >= 0
        ? `${holderName} hands ${money(handedOver)} to ${to}.`
        : `The club owes ${holderName} ${money(-handedOver)}.`,
      settleWallet && wallet !== 0 ? `${holderName}'s wallet (${money(Math.round(wallet * 100) / 100)}) is set to ${money(0)} as settled in this handover.` : '',
      `${to} becomes the fund holder.`,
    ].filter(Boolean);
    if (!window.confirm(lines.join('\n'))) return;

    setBusy(true);
    const record: FundHandover = {
      at: new Date().toISOString(),
      from: holderName,
      to,
      cashHeld: st.cashHeld,
      ownBalance: st.ownBalance,
      handedOver,
      // Everything handed over is club cash now; the holder's own play is
      // settled by the wallet adjustment below, not by a top-up.
      startCash: Math.max(0, handedOver),
      by: myName || 'Admin',
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    try {
      const rows = [
        { key: 'fund_manager', value: to },
        { key: HANDOVERS_KEY, value: JSON.stringify([...handovers, record]) },
        ...(settings.payment_recipient_name === holderName ? [{ key: 'payment_recipient_name', value: to }] : []),
      ];
      const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
      if (error) { showToast(`Save failed: ${error.message}`); return; }
      if (settleWallet && wallet !== 0) {
        const { error } = await supabase.from('transactions').insert({
          player_id: holder.id,
          type: 'adjustment',
          amount: -wallet,
          note: `Settled at fund handover to ${to} · handed over ${money(handedOver)}`,
        });
        if (error) showToast(`Handover saved, but the wallet adjustment failed: ${error.message}. Add it in Wallet.`);
      }
      await Promise.all([loadSettings(), loadWallets()]);
      showToast(`${to} is now the fund holder. Update Payments → Ways to pay with their details.`);
      setOpen(false); setSt(null); setTo(''); setNote('');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { setOpen(false); setSt(null); setTo(''); setNote(''); };
  const candidates = players.filter(p => !p.archived && p.name !== holderName);

  return (
    <div className="neon-card card-rose mb-4">
      <div className="text-sm font-semibold text-slate-200 mb-1">Fund holder</div>
      <p className="text-[11px] text-slate-500 mb-3">
        The player who collects members' payments and pays for courts and birdies. They get no low-balance reminders.
      </p>

      <div className="flex items-center justify-between gap-2 bg-slate-800/40 border border-slate-700/40 rounded-xl px-3 py-2">
        <div className="min-w-0">
          <div className="text-sm text-slate-100">{holderName || 'No fund holder'}</div>
          <div className="text-[11px] text-slate-500">
            {since ? `Since ${new Date(since.at).toLocaleDateString()} · took over ${money(since.startCash)}` : holderName ? 'Since records began' : 'Pick one below'}
          </div>
        </div>
        {!open && (
          <button onClick={() => setOpen(true)} className="shrink-0 flex items-center gap-1.5 text-xs font-semibold text-rose-200 bg-rose-700/40 border border-rose-600/40 rounded-lg px-3 py-1.5">
            <ArrowRightLeft size={13} /> {holderName ? 'Hand over' : 'Choose'}
          </button>
        )}
      </div>

      {open && !holderName && (
        <NoHolderPicker candidates={candidates.map(p => p.name)} onCancel={reset} />
      )}

      {open && holderName && (
        <div className="mt-3 space-y-3">
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">New fund holder</label>
            <select value={to} onChange={e => setTo(e.target.value)} className={input}>
              <option value="">Choose a player</option>
              {candidates.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
            </select>
          </div>

          {firstHandover && (
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Group cash {holderName} held when the app's records began</label>
              <input value={startCashText} onChange={e => setStartCashText(e.target.value)} inputMode="decimal" className={input} />
              <p className="text-[10px] text-slate-500 mt-1">Only needed for the first handover. Leave 0 if you don't know; you can change the final amount below.</p>
            </div>
          )}

          {!st ? (
            <div className="flex gap-2">
              <button onClick={reset} className="flex-1 py-2 rounded-xl bg-slate-800/60 text-slate-300 text-sm border border-slate-700/40">Cancel</button>
              <button onClick={work} disabled={!to || busy} className="flex-1 py-2 rounded-xl bg-rose-700/60 disabled:opacity-40 text-rose-50 text-sm font-semibold border border-rose-600/40">
                {busy ? 'Working it out…' : 'Work out the amount'}
              </button>
            </div>
          ) : (
            <>
              <div className="bg-slate-900/50 border border-slate-700/40 rounded-xl p-3 text-xs space-y-1.5">
                <Row label={st.since ? `Cash taken over (${new Date(st.since).toLocaleDateString()})` : 'Cash at the start'} value={money(st.startCash)} />
                <Row label="+ Members paid in" value={money(st.moneyIn)} />
                <Row label={`− ${holderName} paid for courts and supplies`} value={money(-st.holderSpent)} />
                <Row label="= Group cash they should hold" value={money(st.cashHeld)} strong />
                <Row
                  label={st.ownBalance < 0 ? `+ ${holderName} owes for their own play` : `− Credit on ${holderName}'s own wallet`}
                  value={money(Math.abs(st.ownBalance))}
                />
                <div className="border-t border-slate-700/50 pt-1.5">
                  <Row
                    label={st.toHandOver >= 0 ? `${holderName} hands ${to}` : `The club owes ${holderName}`}
                    value={money(Math.abs(st.toHandOver))}
                    strong
                  />
                </div>
                <p className="text-[10px] text-slate-500 pt-1">
                  Own play leaves out "Opening balance" rows. Top-ups and spending are counted from {st.since ? 'the last handover' : 'the start of the records'}.
                </p>
              </div>

              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  {st.toHandOver >= 0 ? `Amount ${holderName} actually handed over` : `Amount the club actually paid ${holderName}`}
                </label>
                <input value={handedText} onChange={e => setHandedText(e.target.value)} inputMode="decimal" className={input} />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Note (optional)</label>
                <input value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. paid by e-Transfer on Dec 5" className={input} />
              </div>
              {wallet !== 0 && (
                <label className="flex items-start gap-2 text-[11px] text-slate-400">
                  <input type="checkbox" checked={settleWallet} onChange={e => setSettleWallet(e.target.checked)} className="mt-0.5" />
                  <span>Set {holderName}'s wallet ({money(Math.round(wallet * 100) / 100)}) to {money(0)}, settled by this handover. Adds one adjustment row. Opening rows are closed out too.</span>
                </label>
              )}
              <div className="flex gap-2">
                <button onClick={reset} className="flex-1 py-2 rounded-xl bg-slate-800/60 text-slate-300 text-sm border border-slate-700/40">Cancel</button>
                <button onClick={confirm} disabled={busy} className="flex-1 py-2 rounded-xl bg-rose-700/70 disabled:opacity-40 text-rose-50 text-sm font-semibold border border-rose-600/40">
                  {busy ? 'Saving…' : 'Confirm handover'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {handovers.length > 0 && (
        <div className="mt-3">
          <button onClick={() => setShowPast(v => !v)} className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <History size={12} /> Past handovers ({handovers.length})
          </button>
          {showPast && (
            <div className="mt-2 space-y-1.5">
              {[...handovers].reverse().map(h => (
                <div key={h.at} className="text-[11px] text-slate-400 bg-slate-800/30 rounded-lg px-2.5 py-1.5">
                  <span className="text-slate-200">{h.from} → {h.to}</span> · {new Date(h.at).toLocaleDateString()} · handed over {money(h.handedOver)}
                  {h.note ? ` · ${h.note}` : ''}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${strong ? 'text-slate-100 font-semibold' : 'text-slate-400'}`}>
      <span className="min-w-0">{label}</span>
      <span className="tabular-nums shrink-0">{value}</span>
    </div>
  );
}

// No one holds the fund yet: just pick someone, nothing to hand over.
function NoHolderPicker({ candidates, onCancel }: { candidates: string[]; onCancel: () => void }) {
  const { loadSettings, showToast, verifyAdminPin } = useApp();
  const [name, setName] = useState('');
  const save = async () => {
    if (!name || !verifyAdminPin()) return;
    const { error } = await supabase.from('settings').upsert({ key: 'fund_manager', value: name }, { onConflict: 'key' });
    if (error) { showToast(`Save failed: ${error.message}`); return; }
    await loadSettings();
    showToast(`${name} is now the fund holder`);
    onCancel();
  };
  return (
    <div className="mt-3 flex gap-2">
      <select value={name} onChange={e => setName(e.target.value)} className={input}>
        <option value="">Choose a player</option>
        {candidates.map(n => <option key={n} value={n}>{n}</option>)}
      </select>
      <button onClick={save} disabled={!name} className="px-4 rounded-xl bg-slate-800/60 disabled:opacity-40 text-slate-100 text-sm font-semibold border border-slate-700/40">Save</button>
    </div>
  );
}
