import React, { useState } from 'react';
import { monthKeyOf, monthLabelOf, fmtDateShort, currentMonthKey } from '../../lib/ledgerMonths';
import { LEDGER_FILTERS, matchesFilter, type LedgerFilter, type LedgerKind } from '../../lib/transferStatus';

// The "My Transactions" ledger: a month filter, then Date, Description (with
// a colour dot), Debit (red), Credit (green) and a running total column.
// Used by Wallet → History and Manage → Club spending.

export interface LedgerRow {
  id: string;
  /** Timestamp or bare YYYY-MM-DD. */
  date: string;
  label: string;
  color: string;
  /** Signed: below zero shows in Debit, above zero in Credit. */
  amount: number;
  /** Small grey line under the description (who paid, method, hours…). */
  detail?: React.ReactNode;
  /** Extra control under the description, e.g. an Undo button. */
  action?: React.ReactNode;
  /** Opening-balance row: shown highlighted, amount only in the total. */
  isOpening?: boolean;
  /** Which filter chip shows this row (Top-ups / Charges / Pending). */
  kind?: LedgerKind;
  /** Not in the balance yet (an "I paid" waiting for the organiser). */
  isPending?: boolean;
}

interface LedgerTableProps {
  rows: LedgerRow[];
  /**
   * 'balance': running balance over every row, so each row shows the true
   * balance on that date, with a "brought forward" row when one month is shown.
   * 'spent': running total of money out within the rows shown.
   */
  mode?: 'balance' | 'spent';
  /** Heading of the last column. */
  totalLabel?: string;
  emptyText?: string;
  /** Shown left of the month filter, e.g. an export button. */
  toolbar?: React.ReactNode;
  /** Show the All / Top-ups / Charges / Pending chips. */
  filters?: boolean;
}

const num2 = (n: number) => Math.abs(n).toFixed(2);
const cellBorder = '1px solid rgba(255,255,255,0.05)';
const SELECT_STYLE: React.CSSProperties = {
  background: 'rgba(255,255,255,0.05)', border: '1px solid var(--card-border)',
  color: '#cbd5e1', fontSize: 12, fontWeight: 600, borderRadius: 8, padding: '4px 8px', maxWidth: '100%',
};

export default function LedgerTable({ rows, mode = 'balance', totalLabel = 'Balance', emptyText = 'No transactions yet', toolbar, filters = false }: LedgerTableProps) {
  const [chip, setChip] = useState<LedgerFilter>('all');
  // Opens on this month, or on the latest month with anything in it early in
  // a new month. "All months" is one tap away.
  const [month, setMonth] = useState<string>(() => {
    const now = currentMonthKey();
    if (rows.length === 0 || rows.some(r => monthKeyOf(r.date) === now)) return now;
    return rows.map(r => monthKeyOf(r.date)).sort().reverse()[0];
  });

  // Oldest → newest, so a running balance is right even when one month is shown.
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  let running = 0;
  const allRows = sorted.map(r => {
    if (mode === 'balance' && !r.isPending) running += r.amount;
    return { ...r, mk: monthKeyOf(r.date), running };
  });

  const months = Array.from(new Set([currentMonthKey(), ...allRows.map(r => r.mk)])).sort().reverse();
  const inMonth = month === 'all' ? allRows : allRows.filter(r => r.mk === month);
  const scoped = inMonth.filter(r => matchesFilter(r.kind, chip));
  const chipLabel = LEDGER_FILTERS.find(f => f.id === chip)?.label.toLowerCase() ?? '';

  if (mode === 'spent') {
    let spent = 0;
    scoped.forEach(r => { spent += -r.amount; r.running = spent; });
  }

  // One month shown: carry in the balance from before so it still adds up.
  let broughtForward: number | null = null;
  if (mode === 'balance' && month !== 'all' && chip === 'all') {
    const before = allRows.filter(r => r.mk < month);
    if (before.length > 0) broughtForward = before[before.length - 1].running;
  }

  // Newest first; the brought-forward row sits at the bottom.
  const display = [...scoped].reverse();
  const totalColor = (n: number) => (mode === 'spent' ? '#f1f5f9' : n < 0 ? '#f87171' : '#f1f5f9');
  const totalText = (n: number) => (mode === 'balance' && n < 0 ? '-' : '') + num2(n);

  return (
    <>
      {filters && rows.length > 0 && (
        <div role="tablist" aria-label="Show" style={{ display: 'flex', gap: 6, overflowX: 'auto', marginBottom: 8, paddingBottom: 2 }}>
          {LEDGER_FILTERS.map(f => {
            const on = chip === f.id;
            return (
              <button key={f.id} role="tab" aria-selected={on} onClick={() => setChip(f.id)} style={{
                flex: '0 0 auto', fontSize: 12, fontWeight: 600, borderRadius: 999, padding: '5px 12px', cursor: 'pointer',
                background: on ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
                color: on ? '#fff' : '#cbd5e1',
                border: on ? '1px solid var(--accent)' : '1px solid var(--card-border)',
              }}>{f.label}</button>
            );
          })}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {toolbar}
        <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Filter by month" style={SELECT_STYLE}>
          <option value="all">All months</option>
          {months.map(mk => <option key={mk} value={mk}>{monthLabelOf(mk)}</option>)}
        </select>
      </div>
      {rows.length === 0 ? (
        <p className="text-gray-500 text-sm text-center py-4">{emptyText}</p>
      ) : (
        <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', margin: '0 -4px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', minWidth: 260 }}>
            <colgroup>
              <col style={{ width: 38 }} /><col /><col style={{ width: 46 }} />
              <col style={{ width: 46 }} /><col style={{ width: 56 }} />
            </colgroup>
            <thead>
              <tr>
                {['Date', 'Description', 'Debit', 'Credit', totalLabel].map((h, idx) => (
                  <th key={idx} style={{
                    textAlign: idx >= 2 ? 'right' : 'left', fontSize: 9.5, fontWeight: 700,
                    letterSpacing: '0.02em', textTransform: 'uppercase', color: '#9aa3b2',
                    padding: '7px 3px', borderBottom: '1px solid rgba(255,255,255,0.12)', whiteSpace: 'nowrap',
                  }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {display.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ padding: '12px 3px', textAlign: 'center', fontSize: 12, color: '#64748b', borderBottom: cellBorder }}>
                    {chip === 'all' ? `Nothing in ${monthLabelOf(month)}` : `No ${chipLabel}${month === 'all' ? '' : ` in ${monthLabelOf(month)}`}`}
                  </td>
                </tr>
              )}
              {display.map(r => (
                <tr key={r.id} style={r.isOpening ? { background: 'rgba(163,230,53,0.07)' } : undefined}>
                  <td style={{ padding: '7px 3px', fontSize: 10.5, color: '#8b93a7', borderBottom: cellBorder, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                    {r.isOpening ? 'Opening' : fmtDateShort(r.date)}
                  </td>
                  <td style={{ padding: '7px 3px', borderBottom: cellBorder, verticalAlign: 'top' }}>
                    <span style={{ display: 'flex', gap: 6, alignItems: 'baseline', fontSize: 11.5, lineHeight: 1.25, color: r.color, fontWeight: r.isOpening ? 700 : 500, overflowWrap: 'break-word', hyphens: 'auto' }}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: r.color, flex: '0 0 auto', position: 'relative', top: 1 }} />
                      {r.label}
                    </span>
                    {r.detail && <span style={{ display: 'block', fontSize: 10, lineHeight: 1.3, color: '#64748b', paddingLeft: 13, marginTop: 2, wordBreak: 'break-word' }}>{r.detail}</span>}
                    {r.action && <span style={{ display: 'block', paddingLeft: 13, marginTop: 2 }}>{r.action}</span>}
                  </td>
                  <td style={{ padding: '7px 3px', textAlign: 'right', fontSize: 11, color: '#f87171', borderBottom: cellBorder, fontVariantNumeric: 'tabular-nums', verticalAlign: 'top' }}>
                    {!r.isOpening && r.amount < 0 ? num2(r.amount) : ''}
                  </td>
                  <td style={{ padding: '7px 3px', textAlign: 'right', fontSize: 11, color: '#34d399', borderBottom: cellBorder, fontVariantNumeric: 'tabular-nums', verticalAlign: 'top' }}>
                    {!r.isOpening && r.amount > 0 ? <span style={r.isPending ? { color: '#fbbf24', fontStyle: 'italic' } : undefined}>{num2(r.amount)}</span> : ''}
                  </td>
                  <td style={{ padding: '7px 3px', textAlign: 'right', fontSize: 11, fontWeight: 700, color: totalColor(r.running), borderBottom: cellBorder, fontVariantNumeric: 'tabular-nums', verticalAlign: 'top' }}>
                    {r.isPending ? <span style={{ color: '#64748b', fontWeight: 500 }}>—</span> : totalText(r.running)}
                  </td>
                </tr>
              ))}
              {broughtForward !== null && (
                <tr>
                  <td style={{ padding: '7px 3px', fontSize: 10.5, color: '#64748b', borderBottom: cellBorder, whiteSpace: 'nowrap' }}>—</td>
                  <td style={{ padding: '7px 3px', borderBottom: cellBorder }}>
                    <span style={{ fontSize: 11, lineHeight: 1.25, fontStyle: 'italic', color: '#8b93a7' }}>Balance brought forward</span>
                  </td>
                  <td style={{ borderBottom: cellBorder }} />
                  <td style={{ borderBottom: cellBorder }} />
                  <td style={{ padding: '7px 3px', textAlign: 'right', fontSize: 11, fontWeight: 700, color: broughtForward < 0 ? '#f87171' : '#94a3b8', borderBottom: cellBorder, fontVariantNumeric: 'tabular-nums' }}>
                    {totalText(broughtForward)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
