import React, { useMemo, useState } from 'react';
import { AlertCircle, Download, Lock } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getClubTimeZone } from '../lib/cutoff';
import { useFunds } from '../hooks/useFunds';
import { readPaymentConfig, formatMoney, METHOD_LABELS, type MethodType } from '../lib/payments';
import {
  summarizeClubFund, courtPaymentsToSpend, miscChargesToSpend, categoryOfMisc, myMonthSummary, clubFundMonth, isRealTopUp,
  paymentPeriods, purchaseRecovery,
  type ClubFundSummary, type SpendCategory, type TopUpRow, type SpendRow,
} from '../lib/clubFund';
import PayCard from '../components/wallet/PayCard';
import { lowBalanceRule } from '../lib/lowBalance';
import LedgerExport, { downloadCsv } from '../components/LedgerExport';
import { buildLedgerCsv } from '../lib/ledgerCsv';

// ── Types ────────────────────────────────────────────────────────────────────

interface PlayerBalance {
  id: string;
  name: string;
  balance: number;
  receivables?: number;
  payables?: number;
  archived?: boolean | null;
}

interface CourtHours {
  purchased: number;
  used: number;
  remaining: number;
}

interface PendingSession {
  id: string;
  session_date: string;
  players_count: number;
  per_person: number;
  total_cost: number;
}

interface MiscCharge {
  id: string;
  note?: string;
  created_at: string;
  per_player_amount: number;
  total_amount: number;
  category?: string | null;
  paid_by?: string | null;
}

interface CourtPaymentEntry {
  id: string;
  note?: string;
  paid_at: string;
  hours_purchased: number;
  amount: number;
  paid_by?: string | null;
}

interface Transaction {
  id: string;
  type: string;
  amount: number;
  created_at: string;
  note?: string;
  session_id?: string;
  approved_by?: string | null;
  method?: string | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const fmtDate = (d: string): string => {
  // Date-only strings (YYYY-MM-DD) get parsed as UTC midnight by `new Date()`,
  // which shifts back a day in Pacific time. Parse the components directly
  // for date-only strings to avoid this; full timestamps still parse normally.
  const dateOnlyMatch = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, y, m, day] = dateOnlyMatch;
    return new Date(Number(y), Number(m) - 1, Number(day)).toLocaleDateString('en-CA', {
      year: 'numeric', month: 'short', day: 'numeric',
    });
  }
  return new Date(d).toLocaleDateString('en-CA', {
    year: 'numeric', month: 'short', day: 'numeric',
  });
};

const LABELS: Record<string, string> = {
  top_up:       'Top-Up',
  match_charge: 'Match Charge',
  misc_charge:  'Misc Charge',
  adjustment:   'Charge Adjustment',
};

const balColor  = (n: number): string => (n >= 0 ? 'text-violet-400' : 'text-red-400');
const fmtAmt    = (n: number): string => (n >= 0 ? `$${Number(n).toFixed(2)}` : `-$${Math.abs(Number(n)).toFixed(2)}`);
const fmtSigned = (n: number): string => (n >= 0 ? `+$${Number(n).toFixed(2)}` : `-$${Math.abs(Number(n)).toFixed(2)}`);
const fmtHrs    = (n: number): string => `${Number(n).toFixed(1)} hrs`;

// ── Primitive UI components ───────────────────────────────────────────────────

interface CardProps { children: React.ReactNode; className?: string; }
function Card({ children, className = '' }: CardProps) {
  return (
    <div
      className={`backdrop-blur-sm border border-violet-400/15 rounded-xl p-4 ${className}`}
      style={{ background: 'var(--card-bg)' }}
    >
      {children}
    </div>
  );
}

interface SectionTitleProps { title: string; }
function SectionTitle({ title }: SectionTitleProps) {
  return (
    <h3 className="text-violet-400 font-semibold text-xs uppercase tracking-widest mb-3">
      {title}
    </h3>
  );
}

interface FieldProps {
  label?: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}
function Field({ label, type = 'text', value, onChange, placeholder }: FieldProps) {
  return (
    <div className="flex flex-col gap-1">
      {label && <label className="text-xs text-gray-400">{label}</label>}
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="bg-white/5 border border-violet-400/20 rounded-lg px-3 py-2 text-white
                   text-sm focus:outline-none focus:border-violet-400 transition-colors"
      />
    </div>
  );
}

type BtnVariant = 'primary' | 'ghost' | 'danger';
type BtnSize = 'sm' | 'md';
interface BtnProps {
  onClick?: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  variant?: BtnVariant;
  size?: BtnSize;
}
function Btn({ onClick, children, disabled, variant = 'primary', size = 'md' }: BtnProps) {
  const base = 'rounded-lg font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed';
  const sizes: Record<BtnSize, string> = { sm: 'px-3 py-1.5 text-xs', md: 'px-4 py-2 text-sm' };
  const vars: Record<BtnVariant, string> = {
    primary: 'bg-violet-500 text-black hover:bg-violet-400',
    ghost:   'border border-gray-600 text-gray-300 hover:border-violet-400 hover:text-violet-400',
    danger:  'bg-red-600 text-white hover:bg-red-500',
  };
  return (
    <button onClick={onClick} disabled={disabled}
      className={`${base} ${sizes[size]} ${vars[variant]}`}>
      {children}
    </button>
  );
}

function Divider() {
  return <div className="border-b border-gray-800" />;
}

// ── Feature components ────────────────────────────────────────────────────────

interface CourtHoursCardProps {
  courtHours: CourtHours;
  threshold: number;
  showAlert: boolean;
}
function CourtHoursCard({ courtHours, threshold, showAlert }: CourtHoursCardProps) {
  const { remaining } = courtHours;
  const isLow = remaining < threshold;
  return (
    <Card className={showAlert && isLow ? 'border-orange-700' : ''}>
      <SectionTitle title="Court Hours" />
      {showAlert && isLow && (
        <div className="flex items-center gap-2 bg-orange-950 border border-orange-700
                        rounded-lg px-3 py-2 mb-3">
          <AlertCircle size={15} className="text-orange-400 flex-shrink-0" />
          <p className="text-orange-400 text-xs font-medium">
            Court hours low: {fmtHrs(remaining)} remaining (threshold: {threshold} hrs)
          </p>
        </div>
      )}
      <div className="bg-white/[0.05] border border-violet-400/10 rounded-lg p-3 text-center">
        <p className="text-gray-500 text-xs mb-1">Balance</p>
        <p className={`text-2xl font-bold ${balColor(remaining)}`}>{fmtHrs(remaining)}</p>
      </div>
    </Card>
  );
}

interface TopUpModalProps {
  player: PlayerBalance;
  approverName: string;
  onConfirm: (id: string, amount: number, note: string, method: MethodType) => Promise<void>;
  onClose: () => void;
}
const TOP_UP_METHODS: MethodType[] = ['cash', 'interac', 'zelle', 'upi', 'paypal', 'venmo', 'bank', 'other'];
function TopUpModal({ player, approverName, onConfirm, onClose }: TopUpModalProps) {
  const [amount, setAmount] = useState('');
  const [note, setNote]     = useState('');
  const [method, setMethod] = useState<MethodType>('cash');
  const [busy, setBusy]     = useState(false);
  const [err, setErr]       = useState('');

  const handleSubmit = async () => {
    const val = parseFloat(amount);
    if (!val || val <= 0) return setErr('Enter a valid positive amount');
    if (Math.round(val * 100) !== Math.round(val * 1000) / 10) return setErr('Use dollars and cents only (e.g. 50 or 50.25)');
    setBusy(true); setErr('');
    try {
      await onConfirm(player.id, val, note.trim(), method);
      onClose();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
      <div className="backdrop-blur-sm border border-violet-400/20 rounded-xl p-6 w-full max-w-sm flex flex-col gap-4" style={{background:"linear-gradient(155deg,var(--card-border),rgba(255,255,255,0.03) 45%,rgba(196,77,219,0.07))"}}>
        <div>
          <h2 className="text-white font-semibold text-lg">Top Up</h2>
          <p className="text-gray-400 text-sm">From {player.name} · approved by {approverName || 'you'}</p>
        </div>
        <Field label="Amount ($)" type="number" value={amount}
               onChange={setAmount} placeholder="0.00" />
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-400">Paid by</span>
          <select value={method} onChange={e => setMethod(e.target.value as MethodType)}
                  className="bg-white/[0.06] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none">
            {TOP_UP_METHODS.map(m => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
          </select>
        </label>
        <Field label="Note (optional)" value={note}
               onChange={setNote} placeholder="e.g. Cash received" />
        {err && <p className="text-red-400 text-xs">{err}</p>}
        <div className="flex gap-2 justify-end">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn onClick={handleSubmit} disabled={busy}>
            {busy ? 'Saving…' : 'Confirm Top Up'}
          </Btn>
        </div>
      </div>
    </div>
  );
}

interface PlayerBalancesListProps {
  playerBalances: PlayerBalance[];
  onTopUp: (p: PlayerBalance) => void;
}
function PlayerBalancesList({ playerBalances, onTopUp }: PlayerBalancesListProps) {
  const [collapsed, setCollapsed] = useState(true);

  return (
    <Card>
      <div className="flex items-center justify-between mb-3">
        <SectionTitle title="TOPUP Balances" />
        <button
          onClick={() => setCollapsed(v => !v)}
          className="text-xs text-gray-400 hover:text-violet-400 transition-colors border border-gray-700 hover:border-violet-700 px-2 py-1 rounded-lg"
        >
          {collapsed ? '▼ Show' : '▲ Hide'}
        </button>
      </div>
      {collapsed && (
        <p className="text-gray-500 text-xs text-center py-1">
          {playerBalances.length} players · tap Show to expand
        </p>
      )}
      {!collapsed && (
        <div className="flex flex-col">
          {playerBalances.map((p, i) => (
            <div key={p.id}>
            <div className="flex items-center justify-between py-3">
              <div>
                <p className="text-white text-sm font-medium">{p.name}</p>
                <p className={`text-xs font-semibold ${balColor(p.balance)}`}>
                  {fmtAmt(p.balance)}
                </p>
              </div>
              <Btn size="sm" variant="ghost" onClick={() => onTopUp(p)}>+ Top Up</Btn>
            </div>
            {i < playerBalances.length - 1 && <Divider />}
          </div>
        ))}
{playerBalances.length === 0 && (
          <p className="text-gray-500 text-sm text-center py-4">No players found</p>
        )}
        </div>
      )}
    </Card>
  );
}

interface PendingSessionsSectionProps {
  pendingSessions: PendingSession[];
  onApply: (id: string) => Promise<void>;
}
function PendingSessionsSection({ pendingSessions, onApply }: PendingSessionsSectionProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr]   = useState('');

  const handleApply = async (sessionId: string) => {
    setBusy(sessionId); setErr('');
    try { await onApply(sessionId); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  if (pendingSessions.length === 0) return null;

  return (
    <Card className="border-orange-900">
      <SectionTitle title="Pending match charges" />
      <p className="text-gray-400 text-xs mb-3">
        These sessions have not had match charges applied yet.
      </p>
      {err && <p className="text-red-400 text-xs mb-2">{err}</p>}
      <div className="flex flex-col">
        {pendingSessions.map((s, i) => (
          <div key={s.id}>
            <div className="flex items-center justify-between py-3">
              <div>
                <p className="text-white text-sm font-medium">{fmtDate(s.session_date)}</p>
                <p className="text-gray-500 text-xs mt-0.5">
                  {s.players_count} players · ${Number(s.per_person).toFixed(2)}/each
                  · Total ${Number(s.total_cost).toFixed(2)}
                </p>
              </div>
              <Btn size="sm" variant="danger"
                   disabled={busy === s.id}
                   onClick={() => handleApply(s.id)}>
                {busy === s.id ? 'Applying…' : 'Apply Charges'}
              </Btn>
            </div>
            {i < pendingSessions.length - 1 && <Divider />}
          </div>
        ))}
      </div>
    </Card>
  );
}

interface AddCourtPaymentArgs {
  amount: number;
  hoursPurchased: number;
  note: string;
  paidAt: string;
  paidBy?: string | null;
}
interface AdjustmentEntry {
  id: string;
  player_id: string;
  player_name?: string;
  type: string;
  amount: number;
  created_at: string;
  note?: string;
  session_id?: string;
}

interface AdjustmentsSectionProps {
  adjustments: AdjustmentEntry[];
}
function AdjustmentsSection({ adjustments }: AdjustmentsSectionProps) {
  const [collapsed, setCollapsed] = useState(true);
  const [month, setMonth] = useState('all');
  const monthOpts = monthOptionsOf(adjustments.map(a => a.created_at));
  const filtered = month === 'all' ? adjustments : adjustments.filter(a => monthKeyOf(a.created_at) === month);

  return (
    <Card>
      <div className="flex items-center justify-between mb-3">
        <SectionTitle title="Charge Adjustments" />
        <div className="flex items-center gap-2">
          {!collapsed && <MonthSelect value={month} onChange={setMonth} options={monthOpts} />}
          <button
            onClick={() => setCollapsed(v => !v)}
            className="text-xs text-gray-400 hover:text-violet-400 transition-colors border border-gray-700 hover:border-violet-700 px-2 py-1 rounded-lg"
          >
            {collapsed ? '▼ Show' : '▲ Hide'}
          </button>
        </div>
      </div>
      {collapsed && (
        <p className="text-gray-500 text-xs text-center py-1">
          {adjustments.length} adjustment{adjustments.length !== 1 ? 's' : ''} · tap Show to expand
        </p>
      )}
      {!collapsed && (
        adjustments.length === 0 ? (
          <p className="text-gray-500 text-sm text-center py-4">No adjustments yet</p>
        ) : filtered.length === 0 ? (
          <p className="text-gray-500 text-sm text-center py-2">No adjustments in {monthLabelOf(month)}</p>
        ) : (
          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', margin: '0 -4px' }}>
            <table style={ADMIN_TABLE}>
              <colgroup><col style={{ width: 46 }} /><col /><col style={{ width: 66 }} /></colgroup>
              <thead>
                <tr>
                  {['Date', 'Player / note', 'Amount'].map((h, idx) => (
                    <th key={h} style={{ ...ADMIN_TH, textAlign: idx >= 2 ? 'right' : 'left' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(a => (
                  <tr key={a.id}>
                    <td style={ADMIN_TD_DATE}>{fmtDateShort(a.created_at)}</td>
                    <td style={ADMIN_TD}>
                      <span style={{ ...ADMIN_DESC, color: SUBJECT_COLOR.adj }}>
                        <span style={{ ...ADMIN_DOT, background: SUBJECT_COLOR.adj }} />
                        {a.player_name ?? 'Unknown'}
                      </span>
                      {a.note && <div style={{ fontSize: 10, color: '#64748b', marginTop: 2, marginLeft: 13, wordBreak: 'break-word' }}>{a.note}</div>}
                    </td>
                    <td style={{ ...ADMIN_TD_NUM, color: Number(a.amount) >= 0 ? '#a78bfa' : '#f87171', fontWeight: 600 }}>
                      {fmtSigned(Number(a.amount))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </Card>
  );
}

// ── Transaction ledger (standard debit / credit / running-balance view) ───────
// Constant colour per subject so the ledger is scannable at a glance.
const SUBJECT_COLOR = {
  open:  '#a3e635',  // opening balance — lime
  sat:   '#7dd3fc',  // Saturday — sky
  mid:   '#a78bfa',  // Tuesday / Wednesday — violet
  dep:   '#34d399',  // deposit / top-up — green
  extra: '#fbbf24',  // extra session — amber
  guest: '#f0abfc',  // guest charge — pink
  misc:  '#5eead4',  // birdie / misc — teal
  adj:   '#94a3b8',  // adjustment — slate
} as const;

// Club spending colours: courts, birdies, other.
const SUBJECT_COLOR_SPEND: Record<SpendCategory, string> = {
  courts:  '#7dd3fc',
  birdies: '#5eead4',
  other:   '#c4b5fd',
};

// Shared ledger-style table styles, reused by the admin Misc Charges / Court
// Payments sections so they match the My Transactions ledger.
const ADMIN_TABLE: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', minWidth: 300 };
const ADMIN_CELL_BORDER = '1px solid rgba(255,255,255,0.05)';
const ADMIN_TH: React.CSSProperties = { fontSize: 9.5, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: '#9aa3b2', padding: '7px 5px', borderBottom: '1px solid rgba(255,255,255,0.12)', whiteSpace: 'nowrap' };
const ADMIN_TD: React.CSSProperties = { padding: '7px 5px', borderBottom: ADMIN_CELL_BORDER, verticalAlign: 'top' };
const ADMIN_TD_DATE: React.CSSProperties = { ...ADMIN_TD, fontSize: 10.5, color: '#8b93a7', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const ADMIN_TD_NUM: React.CSSProperties = { ...ADMIN_TD, textAlign: 'right', fontSize: 11, fontVariantNumeric: 'tabular-nums' };
const ADMIN_DESC: React.CSSProperties = { display: 'flex', gap: 6, alignItems: 'baseline', fontSize: 11.5, lineHeight: 1.25, wordBreak: 'break-word' };
const ADMIN_DOT: React.CSSProperties = { width: 7, height: 7, borderRadius: '50%', flex: '0 0 auto', position: 'relative', top: 1 };

const MONTH_SELECT_STYLE: React.CSSProperties = {
  background: 'rgba(255,255,255,0.05)', border: '1px solid var(--card-border)',
  color: '#cbd5e1', fontSize: 11, fontWeight: 600, borderRadius: 8, padding: '4px 8px',
};

// Distinct "YYYY-MM" month keys present in a set of dates, newest first.
const monthOptionsOf = (dates: string[]): string[] =>
  Array.from(new Set(dates.map(monthKeyOf))).sort().reverse();

// Month + year dropdown (each option is a specific month of a specific year).
// Hidden when the data spans one month or less, so short lists stay clean.
function MonthSelect({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
  if (options.length <= 1) return null;
  return (
    <select value={value} onChange={e => onChange(e.target.value)} aria-label="Filter by month" style={MONTH_SELECT_STYLE}>
      <option value="all">All months</option>
      {options.map(mk => <option key={mk} value={mk}>{monthLabelOf(mk)}</option>)}
    </select>
  );
}

function classifySubject(t: Transaction): { label: string; color: string } {
  const note = t.note ?? '';
  if (t.type === 'top_up') {
    if (/opening balance/i.test(note)) return { label: 'Opening balance', color: SUBJECT_COLOR.open };
    return { label: 'Deposit', color: SUBJECT_COLOR.dep };
  }
  if (/guest charge/i.test(note)) {
    const m = note.match(/Guest Charge\s*—\s*(.+?)\s+hosted by/i);
    return { label: m ? `Guest: ${m[1].trim()}` : 'Guest', color: SUBJECT_COLOR.guest };
  }
  if (/extra session/i.test(note)) {
    const m = note.match(/Extra Session\s*—\s*([^·]+)/i);
    return { label: m ? `Extra: ${m[1].trim()}` : 'Extra session', color: SUBJECT_COLOR.extra };
  }
  if (/adjustment/i.test(note)) return { label: 'Adjustment', color: SUBJECT_COLOR.adj };
  if (t.type === 'misc_charge') return { label: note || 'Misc charge', color: SUBJECT_COLOR.misc };
  // Regular session charges name their play day ("… · saturday", "… · monday-2").
  const wd = note.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (wd) {
    const day = wd[1].toLowerCase();
    return {
      label: `${day.charAt(0).toUpperCase()}${day.slice(1)} badminton`,
      color: day === 'saturday' || day === 'sunday' ? SUBJECT_COLOR.sat : SUBJECT_COLOR.mid,
    };
  }
  return { label: LABELS[t.type] ?? t.type, color: SUBJECT_COLOR.misc };
}

// Compact "Oct 3" date (Pacific), handling both full timestamps and date-only notes.
const fmtDateShort = (d: string): string => {
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(d);
  return date.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(m ? {} : { timeZone: getClubTimeZone() }),
  });
};

// Pacific "YYYY-MM" bucket for a timestamp, so months group by the club's TZ.
const monthKeyOf = (iso: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: getClubTimeZone(), year: 'numeric', month: '2-digit',
  }).formatToParts(new Date(iso));
  const y = parts.find(p => p.type === 'year')?.value ?? '';
  const m = parts.find(p => p.type === 'month')?.value ?? '';
  return `${y}-${m}`;
};
const monthLabelOf = (mk: string): string => {
  const [y, m] = mk.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

// ── Club spending: courts, birdies, other ─────────────────────────────────────
// One form for everything the club buys. Each purchase says who paid, so the
// Club Fund can show whether the fund holder is being paid back. A member who
// pays instead of the fund holder gets the amount back as wallet credit.

interface RecordSpendingSectionProps {
  courtPayments: CourtPaymentEntry[];
  miscCharges: MiscCharge[];
  players: PlayerBalance[];
  holderName: string;
  /** How many accounts share a birdie/other cost. */
  splitCount: number;
  onAddCourts: (data: AddCourtPaymentArgs) => Promise<void>;
  onAddOther: (category: 'birdies' | 'other', amount: number, note: string, paidBy: string | null) => Promise<void>;
  onReset: (id: string) => Promise<void>;
}
type SpendKind = 'courts' | 'birdies' | 'other';
const SPEND_LABEL: Record<SpendKind, string> = { courts: 'Courts', birdies: 'Birdies', other: 'Other' };
const SPEND_COLOR: Record<SpendKind, string> = { courts: SUBJECT_COLOR_SPEND.courts, birdies: SUBJECT_COLOR_SPEND.birdies, other: SUBJECT_COLOR_SPEND.other };

function RecordSpendingSection({ courtPayments, miscCharges, players, holderName, splitCount, onAddCourts, onAddOther, onReset }: RecordSpendingSectionProps) {
  const [open, setOpen]     = useState(false);
  const [kind, setKind]     = useState<SpendKind>('courts');
  const [amount, setAmount] = useState('');
  const [hours, setHours]   = useState('');
  const [note, setNote]     = useState('');
  const [paidAt, setPaidAt] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [paidBy, setPaidBy] = useState('');
  const [busy, setBusy]     = useState(false);
  const [err, setErr]       = useState('');
  const [month, setMonth]   = useState('all');
  const nameOf = (id?: string | null) => (id ? players.find(p => p.id === id)?.name ?? 'A member' : (holderName || 'Fund holder'));

  type Row = { id: string; kind: SpendKind; date: string; what: string; amount: number; hours?: number; paidBy?: string | null; miscId?: string };
  const rows: Row[] = [
    ...courtPayments.map(cp => ({
      id: `c-${cp.id}`, kind: 'courts' as const, date: cp.paid_at, what: cp.note || 'Court booking',
      amount: Number(cp.amount), hours: Number(cp.hours_purchased), paidBy: cp.paid_by,
    })),
    ...miscCharges.map(mc => ({
      id: `m-${mc.id}`, kind: categoryOfMisc(mc.category, mc.note), date: mc.created_at, what: mc.note || 'Misc',
      amount: Number(mc.total_amount), paidBy: mc.paid_by, miscId: mc.id,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const monthOpts = monthOptionsOf(rows.map(r => r.date));
  const filtered = month === 'all' ? rows : rows.filter(r => monthKeyOf(r.date) === month);

  const handleSubmit = async () => {
    const val = parseFloat(amount);
    if (!val || val <= 0) return setErr('Enter a valid amount');
    if (kind !== 'courts' && !note.trim()) return setErr('Say what was bought');
    if (kind === 'courts' && !paidAt) return setErr('Date is required');
    setBusy(true); setErr('');
    try {
      if (kind === 'courts') {
        await onAddCourts({ amount: val, hoursPurchased: parseFloat(hours) || 0, note: note.trim(), paidAt, paidBy: paidBy || null });
      } else {
        await onAddOther(kind, val, note.trim(), paidBy || null);
      }
      setAmount(''); setHours(''); setNote(''); setPaidBy(''); setOpen(false);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <Card>
      <div className="flex items-center justify-between mb-3">
        <SectionTitle title="Club spending" />
        <div className="flex items-center gap-2">
          <MonthSelect value={month} onChange={setMonth} options={monthOpts} />
          <Btn size="sm" variant="ghost" onClick={() => setOpen(v => !v)}>
            {open ? 'Cancel' : '+ Record'}
          </Btn>
        </div>
      </div>
      {open && (
        <div className="flex flex-col gap-3 mb-4 p-3 bg-white/[0.05] border border-violet-400/10 rounded-lg">
          <div className="fl-seg" role="tablist" aria-label="What was bought">
            {(['courts', 'birdies', 'other'] as SpendKind[]).map(k => (
              <button key={k} role="tab" aria-pressed={kind === k} aria-selected={kind === k} onClick={() => setKind(k)}>
                {SPEND_LABEL[k]}
              </button>
            ))}
          </div>
          <Field label="Amount ($)" type="number" value={amount} onChange={setAmount} placeholder="0.00" />
          {kind === 'courts' && (
            <>
              <Field label="Hours bought" type="number" value={hours} onChange={setHours} placeholder="e.g. 37" />
              <Field label="Date paid" type="date" value={paidAt} onChange={setPaidAt} />
            </>
          )}
          <Field
            label={kind === 'courts' ? 'Note (optional)' : 'What was bought'}
            value={note} onChange={setNote}
            placeholder={kind === 'birdies' ? 'e.g. 10 tubes of birdies' : kind === 'courts' ? 'e.g. 37 hours bulk booking' : 'e.g. New net'}
          />
          <div className="flex flex-col gap-1">
            <label className="text-gray-400 text-xs font-medium" htmlFor="spend-paid-by">Paid by</label>
            <select
              id="spend-paid-by" value={paidBy} onChange={e => setPaidBy(e.target.value)}
              className="bg-white/[0.05] border border-violet-400/15 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-500"
            >
              <option value="">{holderName ? `${holderName} (fund holder)` : 'Fund holder'}</option>
              {players.filter(p => p.name !== holderName && !p.archived).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {paidBy && <p className="text-[11px] text-emerald-400/90">{nameOf(paidBy)} gets this amount back as wallet credit.</p>}
          </div>
          {kind !== 'courts' && (
            <p className="text-[11px] text-gray-400">Split across {splitCount} members: {fmtAmt(splitCount ? (parseFloat(amount) || 0) / splitCount : 0)} each.</p>
          )}
          {err && <p className="text-red-400 text-xs">{err}</p>}
          <Btn onClick={handleSubmit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Btn>
        </div>
      )}
      {rows.length === 0 && !open ? (
        <p className="text-gray-500 text-sm text-center py-2">Nothing recorded yet</p>
      ) : (
        <div className="flex flex-col">
          {filtered.map(r => (
            <div key={r.id} className="flex items-start justify-between gap-3 py-2 border-b border-white/5 last:border-none">
              <div className="min-w-0">
                <div className="text-sm text-slate-100 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: SPEND_COLOR[r.kind] }} />
                  <span className="truncate">{SPEND_LABEL[r.kind]}{r.what && r.what !== SPEND_LABEL[r.kind] ? ` · ${r.what}` : ''}</span>
                </div>
                <div className="text-[11px] text-slate-500">
                  {fmtDateShort(r.date)} · {r.amount > 0 ? `paid by ${nameOf(r.paidBy)}` : 'hours correction'}
                  {r.kind === 'courts' && r.hours ? ` · ${r.hours > 0 ? '+' : ''}${r.hours} hrs` : ''}
                </div>
              </div>
              <div className="text-right flex-shrink-0">
                <div className="text-sm font-semibold text-slate-100 tabular-nums">{r.amount > 0 ? fmtAmt(r.amount) : '—'}</div>
                {r.miscId && (
                  <button
                    onClick={() => {
                      if (!window.confirm(`Undo "${r.what}"? Everyone's share is given back.`)) return;
                      onReset(r.miscId!);
                    }}
                    className="text-[10px] text-red-400 bg-transparent border-none p-0 cursor-pointer"
                  >
                    ↩ Undo
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

// ── Club Fund: money in, money out, fund holder ───────────────────────────────

// One plain list: each thing the club paid for, and how much has come back
// from players so far. Courts come back as sessions are played; birdies are
// split across players when they're recorded.
interface RecoveryItem { key: string; title: string; date: string; paid: number; recovered: number; left: number; detail: string; current: boolean }

function PaymentsRecoveredCard({ items, money }: { items: RecoveryItem[]; money: (n: number) => string }) {
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0) return null;
  const list = showAll ? items : items.slice(0, 4);
  return (
    <Card>
      <SectionTitle title="Payments and what's come back" />
      {list.map(it => {
        const pct = it.paid > 0 ? Math.min(100, (it.recovered / it.paid) * 100) : 0;
        return (
          <div key={it.key} className="py-2.5 border-b border-white/5 last:border-none">
            <div className="flex justify-between gap-3 text-sm">
              <span className="text-slate-100 min-w-0 truncate">{it.title}{it.current && <span className="ml-1.5 text-[10px] text-amber-300 font-semibold">NOW</span>}</span>
              <span className="tabular-nums text-slate-100 flex-shrink-0">{money(it.paid)}</span>
            </div>
            <div className="flex h-1.5 rounded overflow-hidden bg-white/5 my-1.5" aria-hidden="true">
              <span style={{ width: `${pct}%`, background: 'var(--accent, #8b5cf6)' }} />
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-[11px]">
              <span className="text-slate-500">{fmtDateShort(it.date)} · {it.detail}</span>
              <span className="tabular-nums">
                <span className="text-emerald-400">{money(it.recovered)} back</span>
                <span className="text-slate-500"> · </span>
                <span className={it.left > 0.005 ? 'text-amber-300' : 'text-slate-400'}>{money(it.left)} left</span>
              </span>
            </div>
          </div>
        );
      })}
      {items.length > 4 && (
        <button onClick={() => setShowAll(v => !v)} className="mt-2 text-xs text-violet-300 bg-transparent border-none cursor-pointer p-0">
          {showAll ? 'Show less' : `Show all ${items.length}`}
        </button>
      )}
    </Card>
  );
}

// Month key for a date: a bare yyyy-mm-dd is already the club's day; a
// timestamp is read in the club's time zone.
const fundMonthOf = (d: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(0, 7) : monthKeyOf(d));

function ClubFundView({ s, topUps, spend, holderId, holderName, hoursLeft, money, nameOf, recovery }: {
  s: ClubFundSummary; topUps: TopUpRow[]; spend: SpendRow[]; holderId: string | null;
  holderName: string; hoursLeft: number; money: (n: number) => string; nameOf: (id?: string | null) => string;
  recovery: RecoveryItem[];
}) {
  const holder = holderName || 'The fund holder';
  // Months with any money in or out, newest first; this month is always there.
  const months = useMemo(() => {
    const set = new Set<string>([monthKeyOf(new Date().toISOString())]);
    topUps.filter(isRealTopUp).forEach(t => set.add(fundMonthOf(t.created_at)));
    spend.forEach(r => set.add(fundMonthOf(r.date)));
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [topUps, spend]);
  // Open on this month, or last month early on before anything is recorded.
  const hasActivity = (mk: string) =>
    topUps.some(t => isRealTopUp(t) && fundMonthOf(t.created_at) === mk) || spend.some(r => fundMonthOf(r.date) === mk);
  const [month, setMonth] = useState(() => (months.length > 1 && !hasActivity(months[0]) ? months[1] : months[0]));
  const idx = Math.max(0, months.indexOf(month));
  const m = useMemo(() => clubFundMonth({ topUps, spend, holderId, month, keyOf: fundMonthOf }), [topUps, spend, holderId, month]);
  const isLatest = idx === 0;
  const owed = m.carriedOut < -0.005;
  const position = (n: number) => (n < -0.005 ? `owed ${money(-n)}` : `holding ${money(n)}`);
  const spentParts: { k: SpendCategory; label: string }[] = [
    { k: 'courts', label: 'Courts' },
    { k: 'birdies', label: 'Birdies' },
    { k: 'other', label: 'Other' },
  ];
  const navBtn = 'w-8 h-8 rounded-lg bg-white/[0.05] border border-white/10 text-slate-200 cursor-pointer disabled:opacity-30 disabled:cursor-default';
  return (
    <div className="flex flex-col gap-4">
      <PaymentsRecoveredCard items={recovery} money={money} />

      <Card>
        <div className="flex items-center justify-between gap-2 mb-3">
          <button className={navBtn} onClick={() => setMonth(months[idx + 1])} disabled={idx >= months.length - 1} aria-label="Previous month">‹</button>
          <span className="text-sm font-bold text-slate-100">{monthLabelOf(month)}</span>
          <button className={navBtn} onClick={() => setMonth(months[idx - 1])} disabled={isLatest} aria-label="Next month">›</button>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-1 text-center mb-3">
          <div className="rounded-lg bg-white/[0.04] border border-white/5 px-1 py-2">
            <div className="text-[10px] text-slate-400">Members paid in</div>
            <div className="text-base font-bold text-emerald-400 tabular-nums">{money(m.moneyIn)}</div>
          </div>
          <span className="text-slate-500" aria-hidden="true">→</span>
          <div className="rounded-lg bg-white/[0.04] border border-white/5 px-1 py-2 min-w-0">
            <div className="text-[10px] text-slate-400">Fund holder</div>
            <div className="text-sm font-bold text-amber-300 truncate">{holderName || '—'}</div>
          </div>
          <span className="text-slate-500" aria-hidden="true">→</span>
          <div className="rounded-lg bg-white/[0.04] border border-white/5 px-1 py-2">
            <div className="text-[10px] text-slate-400">Spent</div>
            <div className="text-base font-bold text-red-400 tabular-nums">{money(m.totalSpent)}</div>
          </div>
        </div>
        {m.totalSpent > 0 && (
          <div className="flex h-2 rounded overflow-hidden bg-white/5 mb-2" aria-hidden="true">
            {spentParts.map(p => m.spent[p.k] > 0 && (
              <span key={p.k} style={{ width: `${(m.spent[p.k] / m.totalSpent) * 100}%`, background: SUBJECT_COLOR_SPEND[p.k] }} />
            ))}
          </div>
        )}
        {spentParts.filter(p => m.spent[p.k] > 0.005).map(p => (
          <div key={p.k} className="flex justify-between py-0.5 text-sm">
            <span className="flex items-center gap-2 text-slate-300">
              <span className="w-2 h-2 rounded-full" style={{ background: SUBJECT_COLOR_SPEND[p.k] }} />{p.label}
            </span>
            <span className="tabular-nums text-slate-100">{money(m.spent[p.k])}</span>
          </div>
        ))}
        {m.membersSpent > 0.005 && (
          <p className="text-[11px] text-slate-500 mt-1">Members paid {money(m.membersSpent)} of this themselves and got it back as wallet credit.</p>
        )}
        <div className="border-t border-white/5 mt-3 pt-3 flex items-baseline justify-between gap-3">
          <span className="text-sm text-slate-200">{owed ? `${holder} is owed` : `${holder} is holding`}{isLatest ? '' : ` at end of ${monthLabelOf(month)}`}</span>
          <span className={`text-xl font-bold tabular-nums ${owed ? 'text-amber-300' : 'text-emerald-400'}`}>{money(Math.abs(m.carriedOut))}</span>
        </div>
        <p className="text-[11px] text-slate-500 mt-1">
          Running total, carried from month to month. At the start of {monthLabelOf(month)}: {position(m.carriedIn)}.
        </p>
      </Card>

      {(m.approvals.length > 0 || m.unapprovedIn > 0.005) && (
        <Card>
          <SectionTitle title={`Who approved the money in · ${monthLabelOf(month)}`} />
          {m.approvals.map(a => (
            <div key={a.id} className="flex justify-between gap-3 py-1.5 text-sm border-b border-white/5 last:border-none">
              <span className="text-slate-300 min-w-0">
                <span className="truncate block">{nameOf(a.id)}</span>
                <span className="block text-[11px] text-slate-500">
                  {a.count} {a.count === 1 ? 'top-up' : 'top-ups'}{a.cash > 0.005 ? ` · ${money(a.cash)} in cash` : ''}
                </span>
              </span>
              <span className="tabular-nums text-emerald-400 flex-shrink-0">{money(a.total)}</span>
            </div>
          ))}
          {m.unapprovedIn > 0.005 && (
            <p className="text-[11px] text-slate-500 mt-2">{money(m.unapprovedIn)} of top-ups has no approver recorded.</p>
          )}
        </Card>
      )}

      <Card>
        <SectionTitle title="Still to be used" />
        <div className="flex justify-between py-1 text-sm gap-3">
          <span className="text-slate-300">Courts paid, not played yet<span className="block text-[11px] text-slate-500">{fmtHrs(hoursLeft)} left</span></span>
          <span className="tabular-nums text-slate-100">{money(s.unplayedCourtValue)}</span>
        </div>
        <div className="flex justify-between py-1 text-sm gap-3">
          <span className="text-slate-300">Members' prepaid credit<span className="block text-[11px] text-slate-500">{s.membersCount} members{s.lowCount ? ` · ${s.lowCount} running low` : ''}</span></span>
          <span className="tabular-nums text-slate-100">{money(s.membersCredit)}</span>
        </div>
      </Card>
    </div>
  );
}

// ── My Wallet: balance, pay, this month, history ──────────────────────────────

function topUpDetail(t: Transaction, nameOf: (id?: string | null) => string): string {
  if (t.type !== 'top_up' || Number(t.amount) <= 0) return '';
  const parts: string[] = [];
  if (t.method) parts.push(METHOD_LABELS[t.method as MethodType] ?? t.method);
  if (t.approved_by) parts.push(`approved by ${nameOf(t.approved_by)}`);
  return parts.join(' · ');
}

function MyWalletView({ transactions, money, myName, nameOf }: {
  transactions: Transaction[]; money: (n: number) => string; myName: string; nameOf: (id?: string | null) => string;
}) {
  const [showAll, setShowAll] = useState(false);
  // Your own history as a spreadsheet, with a running balance column.
  const exportMine = () => {
    const csv = buildLedgerCsv(transactions.map(t => ({
      created_at: t.created_at, player_name: myName, type: t.type, amount: Number(t.amount), note: t.note ?? '',
      method: t.method ? (METHOD_LABELS[t.method as MethodType] ?? t.method) : '',
      approved_by: t.approved_by ? nameOf(t.approved_by) : '',
    })));
    const slug = myName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'my';
    downloadCsv(`${slug}-wallet_${new Date().toLocaleDateString('en-CA')}.csv`, csv);
  };
  // This month, or the latest month with activity early in a new month.
  const nowMonth = monthKeyOf(new Date().toISOString());
  const thisMonth = transactions.some(t => monthKeyOf(t.created_at) === nowMonth) || transactions.length === 0
    ? nowMonth : monthKeyOf(transactions[0].created_at);
  const m = myMonthSummary(transactions, thisMonth, monthKeyOf);
  const list = showAll ? transactions : transactions.slice(0, 8);
  return (
    <div className="flex flex-col gap-4">
      <PayCard />
      <Card>
        <SectionTitle title={monthLabelOf(thisMonth)} />
        <div className="flex justify-between py-1 text-sm"><span className="text-slate-300">Topped up</span><span className="tabular-nums text-emerald-400">{fmtSigned(m.toppedUp)}</span></div>
        <div className="flex justify-between py-1 text-sm"><span className="text-slate-300">{m.sessionCount} {m.sessionCount === 1 ? 'session' : 'sessions'} played</span><span className="tabular-nums text-red-400">{fmtSigned(m.sessions)}</span></div>
        {Math.abs(m.other) > 0.005 && (
          <div className="flex justify-between py-1 text-sm"><span className="text-slate-300">Birdies and other</span><span className={`tabular-nums ${m.other < 0 ? 'text-red-400' : 'text-emerald-400'}`}>{fmtSigned(m.other)}</span></div>
        )}
      </Card>
      <Card>
        <div className="flex items-start justify-between gap-2">
          <SectionTitle title="History" />
          {transactions.length > 0 && (
            <button onClick={exportMine} className="flex items-center gap-1 text-[11px] font-semibold text-slate-300 border border-white/10 rounded-lg px-2 py-1 bg-transparent cursor-pointer">
              <Download size={12} /> CSV
            </button>
          )}
        </div>
        {transactions.length === 0 && <p className="text-gray-500 text-sm text-center py-2">Nothing yet</p>}
        {list.map(t => {
          const { label, color } = classifySubject(t);
          const amt = Number(t.amount);
          return (
            <div key={t.id} className="flex justify-between gap-3 py-2 border-b border-white/5 last:border-none">
              <span className="min-w-0">
                <span className="text-sm text-slate-100 flex items-center gap-1.5"><span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: color }} /><span className="truncate">{label}</span></span>
                <span className="text-[11px] text-slate-500">{fmtDateShort(t.created_at)}{topUpDetail(t, nameOf) && ` · ${topUpDetail(t, nameOf)}`}</span>
              </span>
              <span className={`text-sm font-semibold tabular-nums flex-shrink-0 ${amt >= 0 ? 'text-emerald-400' : 'text-slate-200'}`}>{amt >= 0 ? '+' : '−'}{money(Math.abs(amt))}</span>
            </div>
          );
        })}
        {transactions.length > 8 && (
          <button onClick={() => setShowAll(v => !v)} className="mt-2 text-xs text-violet-300 bg-transparent border-none cursor-pointer p-0">
            {showAll ? 'Show less' : `Show all ${transactions.length}`}
          </button>
        )}
      </Card>
    </div>
  );
}


type WalletView = 'mine' | 'club' | 'manage';

export default function FeesTab() {
  const { currentUser, isLoggedIn, setShowNamePicker, verifyAdminPin, settings } = useApp();
  const canManageFunds = currentUser?.role === 'admin' || currentUser?.role === 'treasurer';
  const [view, setView] = useState<WalletView>('mine');

  const funds = useFunds(currentUser);
  const {
    playerBalances, myTransactions,
    courtPayments, miscCharges, pendingSessions, allAdjustments,
    courtHours, courtRate, courtHoursAlertThreshold, topUps, sessionCosts, miscLinked,
    loading, error,
  } = funds;

  // Money changes need admin mode unlocked (the database checks this too), so
  // ask for the admin PIN first instead of failing part-way.
  const adminOnly = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      if (!verifyAdminPin()) throw new Error('Unlock admin mode first, then try again.');
      return fn(...args);
    };
  const addTopUp = adminOnly(funds.addTopUp);
  const addSpending = adminOnly(funds.addSpending);
  const applyMatchCharges = adminOnly(funds.applyMatchCharges);
  const addCourtPayment = adminOnly(funds.addCourtPayment);
  const deleteMiscCharge = adminOnly(funds.deleteMiscCharge);

  const [topUpTarget, setTopUpTarget] = useState<PlayerBalance | null>(null);

  // The fund holder and the treasurer account are settings, never names in code.
  const holderName = settings.fund_manager || '';
  const treasurerName = settings.treasurer || '';
  const holderId = playerBalances.find(p => p.name === holderName)?.id ?? null;
  const nameOf = (id?: string | null) => (id ? playerBalances.find(p => p.id === id)?.name ?? 'An admin' : '');
  const payCfg = readPaymentConfig(settings);
  const money = (n: number) => formatMoney(n, payCfg.currency);
  const splitCount = playerBalances.filter(p =>
    !p.archived && (!treasurerName || p.name.trim().toLowerCase() !== treasurerName.trim().toLowerCase())).length;

  const fundSpend = useMemo(() => [...courtPaymentsToSpend(courtPayments), ...miscChargesToSpend(miscCharges)], [courtPayments, miscCharges]);
  const summary = useMemo(() => summarizeClubFund({
    topUps,
    spend: fundSpend,
    balances: playerBalances,
    holderId,
    excludeNames: [holderName, treasurerName],
    lowThreshold: lowBalanceRule(settings).threshold,
    courtHoursRemaining: courtHours.remaining,
    courtRate,
  }), [topUps, fundSpend, playerBalances, holderId, holderName, treasurerName, settings.low_balance_threshold, courtHours.remaining, courtRate]);

  const recovery = useMemo<RecoveryItem[]>(() => {
    const payer = (id: string | null) => (id && id !== holderId ? `paid by ${nameOf(id)}` : '');
    const courts = paymentPeriods({ payments: courtPayments, sessions: sessionCosts, topUps: [] }).map((p, i) => ({
      key: `c-${p.paidOn}-${i}`,
      title: `Courts · ${p.hours} hrs`,
      date: p.paidOn,
      paid: p.amount,
      recovered: Math.min(p.amount, p.sessionsCost),
      left: p.stillToRecover,
      detail: [`${p.sessions} ${p.sessions === 1 ? 'session' : 'sessions'} played`, payer(p.paid_by)].filter(Boolean).join(' · '),
      current: p.until === null,
    }));
    const supplies = purchaseRecovery(miscCharges, miscLinked).map(r => ({
      key: `m-${r.id}`,
      title: r.category === 'birdies' ? 'Birdies' : (r.note || 'Other'),
      date: r.date,
      paid: r.amount,
      recovered: Math.min(r.amount, r.charged),
      left: r.stillToRecover,
      detail: [`split across ${r.players} players`, payer(r.paid_by)].filter(Boolean).join(' · '),
      current: false,
    }));
    return [...courts, ...supplies].sort((a, b) => b.date.slice(0, 10).localeCompare(a.date.slice(0, 10)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courtPayments, sessionCosts, miscCharges, miscLinked, holderId, playerBalances]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-violet-400 text-sm animate-pulse">Loading wallet…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-red-400 text-sm">Error: {error}</p>
      </div>
    );
  }

  if (!canManageFunds && !isLoggedIn) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-4 px-6">
        <Lock size={36} className="mx-auto text-slate-500" />
        <p className="text-slate-300 text-sm font-semibold text-center">Log in to see your wallet and the club fund</p>
        <button
          onClick={() => setShowNamePicker(true)}
          className="px-6 py-2.5 bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold rounded-xl transition-colors"
        >
          Login
        </button>
      </div>
    );
  }

  const views: { id: WalletView; label: string }[] = [
    { id: 'mine', label: 'My Wallet' },
    { id: 'club', label: 'Club Fund' },
    ...(canManageFunds ? [{ id: 'manage' as const, label: 'Manage' }] : []),
  ];

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      <div className="fl-seg" role="tablist" aria-label="Wallet views">
        {views.map(v => (
          <button key={v.id} role="tab" aria-selected={view === v.id} aria-pressed={view === v.id} onClick={() => setView(v.id)}>
            {v.label}
          </button>
        ))}
      </div>

      {view === 'mine' && <MyWalletView transactions={myTransactions} money={money} myName={currentUser?.name || 'my'} nameOf={nameOf} />}

      {view === 'club' && (
        <ClubFundView s={summary} topUps={topUps} spend={fundSpend} holderId={holderId} holderName={holderName} hoursLeft={courtHours.remaining} money={money} nameOf={nameOf} recovery={recovery} />
      )}

      {view === 'manage' && canManageFunds && (
        <>
          <PendingSessionsSection
            pendingSessions={pendingSessions}
            onApply={applyMatchCharges}
          />
          <RecordSpendingSection
            courtPayments={courtPayments}
            miscCharges={miscCharges}
            players={playerBalances}
            holderName={holderName}
            splitCount={splitCount}
            onAddCourts={addCourtPayment}
            onAddOther={(category, totalAmount, note, paidBy) =>
              addSpending({ category, totalAmount, note, paidBy, excludeNames: [treasurerName] })}
            onReset={deleteMiscCharge}
          />
          <CourtHoursCard
            courtHours={courtHours}
            threshold={courtHoursAlertThreshold}
            showAlert={true}
          />
          <PlayerBalancesList
            playerBalances={playerBalances}
            onTopUp={setTopUpTarget}
          />
          <AdjustmentsSection adjustments={allAdjustments} />
          <LedgerExport playerBalances={playerBalances} />
        </>
      )}
      {topUpTarget && (
        <TopUpModal
          player={topUpTarget}
          approverName={currentUser?.name || ''}
          onConfirm={addTopUp}
          onClose={() => setTopUpTarget(null)}
        />
      )}
    </div>
  );
}
