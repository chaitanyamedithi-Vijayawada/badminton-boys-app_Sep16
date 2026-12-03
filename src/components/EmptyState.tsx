import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

// Friendly "nothing here yet" panel: an icon, one line on what this screen is
// for, and (when there is one) the next step as a button.
export default function EmptyState({
  icon: Icon, title, text, actionLabel, onAction, children, className = '',
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  actionLabel?: string;
  onAction?: () => void;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center text-center gap-2 py-10 px-6 ${className}`}>
      <span className="w-14 h-14 rounded-full flex items-center justify-center bg-violet-400/10 border border-violet-400/20 mb-1">
        <Icon size={26} className="text-violet-300" aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-slate-200">{title}</p>
      {text && <p className="text-xs text-slate-400 max-w-[280px]">{text}</p>}
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-2 btn-gradient text-white text-sm font-semibold px-5 py-2.5 rounded-xl active:scale-95 transition-transform"
        >
          {actionLabel}
        </button>
      )}
      {children}
    </div>
  );
}
