import { CheckCircle, Clock, XCircle, HelpCircle, ChevronRight, CalendarClock, Wallet } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useWaitlist } from '../../hooks/useWaitlist';
import { getCutoffInfo, isVotingClosed, isDayVotingOpen, getPlayDay, getSessionLabel } from '../../lib/cutoff';
import { formatTimeRange, votingOpensDayShort } from '../../lib/schedule';
import { getUpcomingSessionDate, getUpcomingSessionWeekKey } from '../../lib/constants';
import { readPaymentConfig, formatMoney } from '../../lib/payments';
import { lowBalanceRule, isLowBalance } from '../../lib/lowBalance';
import type { Day } from '../../types';

type Tone = 'in' | 'wait' | 'out' | 'todo' | 'muted' | 'bad';

const TONE: Record<Tone, string> = {
  in: 'bg-emerald-400/10 border-emerald-400/30 text-emerald-300',
  wait: 'bg-amber-400/10 border-amber-400/30 text-amber-300',
  out: 'bg-slate-500/15 border-slate-500/30 text-slate-300',
  todo: 'bg-violet-400/15 border-violet-400/40 text-violet-200',
  muted: 'bg-slate-500/10 border-slate-500/25 text-slate-400',
  bad: 'bg-red-500/10 border-red-500/30 text-red-300',
};

// The one card at the top of Home: your next session, whether you're in,
// waiting or haven't answered, when you can cancel by, and your balance.
// Tapping the session part jumps to its RSVP buttons; the balance opens Wallet.
export default function NextUpCard({ day, onOpenSession, onCancel }: { day: Day; onOpenSession: () => void; onCancel?: () => void }) {
  const {
    myName, players, settings, rsvpData, completedSessions, playerTransfers, setActiveTab, isLoggedIn,
  } = useApp();
  const waitlist = useWaitlist(day);

  const playDay = getPlayDay(day);
  const date = getUpcomingSessionDate(day);
  const when = `${getSessionLabel(day)}, ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · ${formatTimeRange(playDay)}`;
  const isToday = date.toDateString() === new Date().toDateString();

  const rsvps = rsvpData[day] ?? {};
  const myStatus = myName ? rsvps[myName] : undefined;
  const goingPlayers = Object.values(rsvps).filter(s => s === 'going').length;
  const { passed: cutoffPassed, deadline } = getCutoffInfo(day);
  const isCancelled = settings[`cancelled_${day}`] === 'true' || (cutoffPassed && goingPlayers < 3);
  const week = getUpcomingSessionWeekKey(day);
  const completed = completedSessions.some(s => s.week === week && s.day === day && !s.is_extra);
  const votingOpen = isDayVotingOpen(day);
  const votingShut = isVotingClosed(day) || settings[`voting_locked_${day}`] === 'true';

  // What to say about *you* for this session.
  let tone: Tone;
  let label: string;
  let hint: string;
  let Icon = HelpCircle;
  if (isCancelled) {
    tone = 'bad'; label = 'Cancelled'; hint = 'No play this time.'; Icon = XCircle;
  } else if (completed) {
    tone = 'muted'; label = 'Wrapped up'; hint = 'See the recap below.'; Icon = CheckCircle;
  } else if (!votingOpen) {
    tone = 'muted'; label = `Voting opens ${votingOpensDayShort(playDay)}`; hint = 'You can answer once it opens.'; Icon = CalendarClock;
  } else if (myStatus === 'going' && waitlist.isWaitlisted(myName!)) {
    const pos = waitlist.waitlisted.findIndex(a => !a.isGuest && a.name === myName) + 1;
    tone = 'wait'; label = `Waitlist #${pos}`; hint = "You'll move in automatically if a spot opens."; Icon = Clock;
  } else if (myStatus === 'going') {
    tone = 'in'; label = isToday ? "You're in today" : "You're in"; Icon = CheckCircle;
    hint = cutoffPassed ? 'Cancel deadline has passed.' : `Cancel by ${deadline}`;
  } else if (myStatus === 'skip') {
    tone = 'out'; label = 'Not coming'; Icon = XCircle;
    hint = votingShut ? 'Voting is closed.' : 'Changed your mind? You can still join.';
  } else if (!isLoggedIn || !myName) {
    tone = 'todo'; label = 'Log in to answer'; hint = 'Tell the club if you are coming.';
  } else if (votingShut) {
    tone = 'muted'; label = 'Voting closed'; hint = "You didn't answer for this one."; Icon = XCircle;
  } else {
    tone = 'todo'; label = 'Are you coming?'; Icon = HelpCircle;
    hint = cutoffPassed ? 'Spots are still open. Answer below.' : `Answer below · cancel by ${deadline}`;
  }

  // Balance chip (hidden when the club doesn't track payments).
  const me = players.find(p => p.name === myName);
  const payCfg = readPaymentConfig(settings);
  const perSession = payCfg.mode === 'per_session';
  const balance = me?.balance ?? 0;
  const owed = Math.max(0, -balance);
  const low = perSession ? owed > 0.005 : (me ? isLowBalance(me, lowBalanceRule(settings)) : false);
  const pending = playerTransfers.some(t => t.player_name === myName && t.status === 'pending');
  const showWallet = !!me && isLoggedIn && payCfg.mode !== 'off';
  const money = (n: number) => formatMoney(n, payCfg.currency);

  return (
    <div className="neon-card !rounded-2xl mb-3 !p-0 !overflow-hidden">
      <button
        type="button"
        onClick={onOpenSession}
        className="w-full text-left px-4 pt-3.5 pb-3 flex items-center gap-3"
        aria-label={`Next session ${when}. ${label}. ${hint}`}
      >
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">Next up</div>
          <div className="text-[15px] font-semibold text-slate-100 truncate mt-0.5">{when}</div>
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            <span className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full border ${TONE[tone]}`}>
              <Icon size={13} aria-hidden="true" /> {label}
            </span>
          </div>
          <div className="text-xs text-slate-400 mt-1.5">{hint}</div>
        </div>
        <ChevronRight size={18} className="text-slate-500 flex-shrink-0" aria-hidden="true" />
      </button>

      {/* Undo a "going" vote right here, until the cancel-by time. */}
      {onCancel && myStatus === 'going' && !isCancelled && !completed && !cutoffPassed && (
        <button
          type="button"
          onClick={onCancel}
          className="w-full flex items-center justify-center gap-1.5 px-4 py-2.5 border-t border-white/10 text-xs font-semibold text-slate-300 hover:text-red-300"
        >
          <XCircle size={14} aria-hidden="true" /> Can't make it? Cancel my spot
        </button>
      )}

      {showWallet && (
        <button
          type="button"
          onClick={() => setActiveTab('fees')}
          className="w-full flex items-center justify-between gap-3 px-4 py-2.5 border-t border-white/10 bg-white/[0.02] text-left"
        >
          <span className="flex items-center gap-2 text-xs text-slate-400">
            <Wallet size={14} aria-hidden="true" />
            {perSession ? (owed > 0.005 ? 'You owe' : 'All paid up') : 'Balance'}
            <span className={`text-sm font-bold ${low ? 'text-red-400' : 'text-emerald-400'}`}>
              {perSession ? money(owed) : money(balance)}
            </span>
          </span>
          {pending ? (
            <span className="flex items-center gap-1 text-xs font-semibold text-amber-400">
              <Clock size={12} aria-hidden="true" /> Payment pending
            </span>
          ) : (
            <span className={`flex items-center gap-0.5 text-xs font-semibold ${low ? 'text-violet-200' : 'text-slate-400'}`}>
              {low ? (perSession ? 'Pay now' : 'Top up') : 'Wallet'} <ChevronRight size={13} aria-hidden="true" />
            </span>
          )}
        </button>
      )}
    </div>
  );
}
