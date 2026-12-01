import { Copy, ExternalLink, Banknote } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { METHOD_LABELS, payAction, type PaymentConfig } from '../lib/payments';

interface Props {
  cfg: PaymentConfig;
  amount: number;
  /** Shown in the payment app's note where it supports one. */
  note: string;
}

// The club's ways to pay, each with one button: open the payment app with the
// amount filled in (UPI, PayPal, Venmo) or copy the details (Interac, Zelle,
// bank). Money goes straight to the organiser; nothing passes through the app.
export default function PayNow({ cfg, amount, note }: Props) {
  const { showToast } = useApp();

  if (cfg.methods.length === 0) {
    return <div className="text-[11px] text-slate-500 mb-2">Ask an admin how to pay.</div>;
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied');
    } catch {
      showToast(text);
    }
  };

  return (
    <div className="space-y-1.5 mb-2">
      {cfg.methods.map((m, i) => {
        const action = payAction(m, amount, cfg.currency, note);
        return (
          <div key={i} className="flex items-center gap-2 bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2">
            <div className="w-6 h-6 rounded-full bg-emerald-900/50 border border-emerald-700/40 flex items-center justify-center flex-shrink-0">
              <Banknote size={12} className="text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] text-slate-500 leading-none mb-0.5">
                {METHOD_LABELS[m.type]}{m.payee ? ` · ${m.payee}` : ''}
              </div>
              <div className="text-xs font-semibold text-slate-200 truncate">{m.handle || 'In person'}</div>
            </div>
            {action.kind === 'link' && (
              <a
                href={action.href}
                target={action.href.startsWith('http') ? '_blank' : undefined}
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-[11px] font-semibold text-violet-200 bg-violet-500/20 border border-violet-400/40 rounded-lg px-2.5 py-1.5 flex-shrink-0"
              >
                <ExternalLink size={11} aria-hidden="true" /> {action.label}
              </a>
            )}
            {action.kind === 'copy' && (
              <button
                onClick={() => copy(action.text)}
                className="flex items-center gap-1 text-[11px] font-semibold text-slate-200 bg-slate-700/60 border border-slate-600/40 rounded-lg px-2.5 py-1.5 flex-shrink-0"
              >
                <Copy size={11} aria-hidden="true" /> {action.label}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
