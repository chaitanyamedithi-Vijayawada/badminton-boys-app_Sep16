import { useEffect, useRef, useState } from 'react';
import { CheckCircle, Clock, Info } from 'lucide-react';
import { CONFIRM_EVENT, CONFIRM_DURATION, type ConfirmDetail } from '../lib/confirm';

// Bottom sheet that confirms an action for a few seconds (see lib/confirm).
// Sits above the bottom tabs, closes on tap, and is announced to screen readers.
export default function ConfirmSheet() {
  const [detail, setDetail] = useState<ConfirmDetail | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<number>();

  useEffect(() => {
    const onShow = (e: Event) => {
      setDetail((e as CustomEvent<ConfirmDetail>).detail);
      setVisible(true);
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => setVisible(false), CONFIRM_DURATION);
    };
    window.addEventListener(CONFIRM_EVENT, onShow);
    return () => {
      window.removeEventListener(CONFIRM_EVENT, onShow);
      window.clearTimeout(hideTimer.current);
    };
  }, []);

  const tone = detail?.tone ?? 'success';
  const Icon = tone === 'success' ? CheckCircle : tone === 'waiting' ? Clock : Info;
  const iconClass = tone === 'success' ? 'text-emerald-400 bg-emerald-400/15'
    : tone === 'waiting' ? 'text-amber-400 bg-amber-400/15'
    : 'text-violet-300 bg-violet-400/15';

  return (
    <div
      role="status"
      aria-live="polite"
      onClick={() => setVisible(false)}
      style={{ bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))' }}
      className={`fixed left-1/2 -translate-x-1/2 w-[calc(100%-32px)] max-w-[448px] z-[998] transition-all duration-300 ${
        visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'
      }`}
    >
      {detail && (
        <div className="flex items-start gap-3 rounded-2xl px-4 py-3 bg-slate-900/95 backdrop-blur-xl border border-white/10 shadow-[0_10px_30px_rgba(0,0,0,0.45)]">
          <span className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${iconClass}`}>
            <Icon size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-slate-100">{detail.title}</div>
            {detail.lines?.map((l, i) => (
              <div key={i} className="text-xs text-slate-400 mt-0.5">{l}</div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
