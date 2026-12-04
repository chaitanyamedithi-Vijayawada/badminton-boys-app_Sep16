import { useMemo, useState } from 'react';
import { Trophy, Plus, Check, X, Medal, Users } from 'lucide-react';
import type { MatchRow, TeamRow, TournamentRow, useTournament } from '../../hooks/useTournament';
import {
  MIN_TEAMS, MAX_TEAMS, planFor, qualifiersPerGroup, groupSchedule, groupStandings, groupScoreProblem, seriesProblem, gamesNeeded, koConfigOf,
  resolveBracket, podium, koTitle, simulateTestScores, type TestFill, type Group, type GTeam, type GMatch, type KoLabel, type KoResult, type KoResolved, type KoPoints, type Game,
} from '../../lib/groupsKnockout';

function bracket0Stage(koSize: number): string {
  return koSize >= 8 ? 'Quarterfinal' : koSize >= 4 ? 'Semifinal' : 'Final';
}

const GROUP_COLOR: Record<Group, string> = { A: '#60a5fa', B: '#f472b6' };
const STAGE_COLOR: Record<string, string> = {
  quarterfinal: '#22d3ee', semifinal: '#fb923c', final: '#facc15', third_place: '#94a3b8',
};

// ── Setup ─────────────────────────────────────────────────────────────────────

/** One-paragraph description of the format the app picked. */
export function formatSummary(groupSizes: number[], koSize: number, courts: number): string {
  const total = groupSizes.reduce((a, b) => a + b, 0);
  const rounds = new Set(groupSchedule(groupSizes, courts).map(f => f.round)).size;
  const where = `${rounds} rounds on ${courts} court${courts === 1 ? '' : 's'}`;
  const two = groupSizes.length === 2;
  const q = qualifiersPerGroup(koSize, groupSizes.length);
  const first = two
    ? `${total} teams in 2 groups (${groupSizes[0]} + ${groupSizes[1]}), round robin in each group · ${where}`
    : `${total} teams, one round robin (everyone plays everyone) · ${where}`;
  const ko = koSize >= 8
    ? `top ${q} of each group play quarterfinals (A1–B3, B1–A3, A2–B4, B2–A4), then semis and a final`
    : koSize >= 4
      ? two ? `top ${q} of each group play semis (A1–B2, B1–A2), then a final` : 'top 4 play semis (1–4, 2–3), then a final'
      : two ? 'the two group winners play the final' : 'top 2 play the final';
  return `${first} · group games to 21, no deuce · ${ko} · knockout games to 21 (win by 2, cap 30) or to 15 (win by 2, cap 21), set per stage below.`;
}

function Stepper({ label, value, min, max, set }: { label: string; value: number; min: number; max: number; set: (n: number) => void }) {
  const btn = 'w-9 h-9 rounded-lg bg-white/[0.06] border border-white/10 text-slate-200 text-lg font-bold disabled:opacity-30';
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm text-slate-300">{label}</span>
      <div className="flex items-center gap-3">
        <button className={btn} disabled={value <= min} onClick={() => set(Math.max(min, value - 1))} aria-label={`Fewer ${label.toLowerCase()}`}>−</button>
        <span className="w-6 text-center text-base font-bold text-slate-100">{value}</span>
        <button className={btn} disabled={value >= max} onClick={() => set(Math.min(max, value + 1))} aria-label={`More ${label.toLowerCase()}`}>+</button>
      </div>
    </div>
  );
}

export function GroupsSetup({ onCreate }: { onCreate: ReturnType<typeof useTournament>['createGroupsTournament'] }) {
  const [name, setName] = useState('Group Tournament');
  const [teamCount, setTeamCount] = useState(12);
  const [courts, setCourts] = useState(5);
  const plan = planFor(teamCount);
  const groupList: Group[] = plan.groupSizes.length === 2 ? ['A', 'B'] : ['A'];
  const sizeOf = (g: Group) => plan.groupSizes[g === 'A' ? 0 : 1] ?? 0;
  // Names typed so far, kept by slot (A1, A2, …) so changing the team count keeps them.
  const [names, setNames] = useState<Record<string, string>>({});
  const slot = (g: Group, i: number) => `${g}${i + 1}`;
  const nameAt = (g: Group, i: number) => names[slot(g, i)] ?? slot(g, i);
  const fillSample = () => setNames(Object.fromEntries(groupList.flatMap(g =>
    Array.from({ length: sizeOf(g) }, (_, i) => [slot(g, i), groupList.length === 1 ? `Team ${i + 1}` : `Team ${g}${i + 1}`]))));
  const [semiBestOf, setSemiBestOf] = useState(1);
  const [finalBestOf, setFinalBestOf] = useState(3);
  const [thirdPlace, setThirdPlace] = useState(false);
  const [thirdBestOf, setThirdBestOf] = useState(1);
  const [points, setPoints] = useState<KoPoints>({ quarter: 21, semi: 21, final: 21, third: 21 });
  const setPts = (k: keyof KoPoints) => (n: number) => setPoints(p => ({ ...p, [k]: n }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const chip = (on: boolean): React.CSSProperties => ({
    padding: '7px 14px', borderRadius: 9, fontSize: 13, fontWeight: 600,
    background: on ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
    color: on ? 'var(--accent-text)' : '#94a3b8',
    border: on ? '1px solid var(--accent)' : '1px solid rgba(255,255,255,0.1)',
  });

  const create = async () => {
    const groups: Record<Group, string[]> = { A: [], B: [] };
    groupList.forEach(g => { groups[g] = Array.from({ length: sizeOf(g) }, (_, i) => nameAt(g, i)); });
    const all = [...groups.A, ...groups.B].map(t => t.trim());
    if (all.some(t => !t)) { setErr('Every team needs a name'); return; }
    if (new Set(all.map(t => t.toLowerCase())).size !== all.length) { setErr('Team names must be different'); return; }
    setBusy(true); setErr(null);
    try {
      await onCreate({
        name: name.trim() || 'Tournament',
        groups: { A: groups.A.map(t => t.trim()), B: groups.B.map(t => t.trim()) },
        courts, koSize: plan.koSize,
        semiBestOf, finalBestOf, thirdPlace, thirdBestOf, points,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to create');
    } finally { setBusy(false); }
  };

  const BestOf = ({ value, set }: { value: number; set: (n: number) => void }) => (
    <div className="flex gap-1.5">
      <button onClick={() => set(1)} style={chip(value === 1)}>1 game</button>
      <button onClick={() => set(3)} style={chip(value === 3)}>Best of 3</button>
    </div>
  );

  const Points = ({ value, set }: { value: number; set: (n: number) => void }) => (
    <div className="flex gap-1.5">
      <button onClick={() => set(21)} style={chip(value === 21)}>To 21</button>
      <button onClick={() => set(15)} style={chip(value === 15)}>To 15</button>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <input value={name} onChange={e => setName(e.target.value)} placeholder="Tournament name"
        className="bg-white/[0.06] border border-violet-400/20 rounded-lg px-3 py-2.5 text-sm text-slate-100 outline-none" />

      <div className="flex flex-col gap-2">
        <Stepper label="Teams" value={teamCount} min={MIN_TEAMS} max={MAX_TEAMS} set={setTeamCount} />
        <Stepper label="Courts" value={courts} min={1} max={8} set={setCourts} />
      </div>

      <div className="text-[11px] text-slate-400 bg-white/[0.03] border border-white/[0.06] rounded-lg p-2.5 leading-relaxed">
        {formatSummary(plan.groupSizes, plan.koSize, courts)}
      </div>

      <button onClick={fillSample}
        className="self-start text-xs font-semibold text-violet-200 bg-violet-900/30 border border-violet-500/30 rounded-lg px-3 py-1.5">
        <Users size={12} className="inline mr-1" aria-hidden="true" />Fill sample team names
      </button>

      {groupList.map(g => (
        <div key={g}>
          <p className="text-xs font-bold mb-2" style={{ color: GROUP_COLOR[g] }}>{groupList.length === 1 ? 'Teams' : `Group ${g}`}</p>
          <div className="flex flex-col gap-1.5">
            {Array.from({ length: sizeOf(g) }, (_, i) => (
              <label key={i} className="flex items-center gap-2">
                <span className="w-7 text-xs font-bold" style={{ color: GROUP_COLOR[g] }}>{groupList.length === 1 ? i + 1 : `${g}${i + 1}`}</span>
                <input value={nameAt(g, i)}
                  onChange={e => setNames(prev => ({ ...prev, [slot(g, i)]: e.target.value }))}
                  className="flex-1 bg-white/[0.06] border border-slate-700/60 rounded-lg px-3 py-2 text-sm text-slate-100 outline-none" />
              </label>
            ))}
          </div>
        </div>
      ))}

      <div className="flex flex-col gap-2.5">
        {plan.koSize >= 8 && (
          <div><p className="text-xs text-slate-400 mb-1.5">Quarterfinals (1 game)</p><Points value={points.quarter} set={setPts('quarter')} /></div>
        )}
        {plan.koSize >= 4 && (
          <div>
            <p className="text-xs text-slate-400 mb-1.5">Semifinals</p>
            <div className="flex gap-1.5 flex-wrap"><BestOf value={semiBestOf} set={setSemiBestOf} /><Points value={points.semi} set={setPts('semi')} /></div>
          </div>
        )}
        <div>
          <p className="text-xs text-slate-400 mb-1.5">Final</p>
          <div className="flex gap-1.5 flex-wrap"><BestOf value={finalBestOf} set={setFinalBestOf} /><Points value={points.final} set={setPts('final')} /></div>
        </div>
        <div>
          <p className="text-xs text-slate-400 mb-1.5">3rd-place match</p>
          <div className="flex gap-1.5 flex-wrap">
            <button onClick={() => setThirdPlace(false)} style={chip(!thirdPlace)}>Skip</button>
            <button onClick={() => setThirdPlace(true)} style={chip(thirdPlace)}>Add</button>
            {thirdPlace && <BestOf value={thirdBestOf} set={setThirdBestOf} />}
            {thirdPlace && <Points value={points.third} set={setPts('third')} />}
          </div>
        </div>
      </div>

      {err && <p className="text-xs text-orange-400">{err}</p>}

      <button onClick={create} disabled={busy}
        className="btn-gradient rounded-xl py-3 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
        <Plus size={16} />{busy ? 'Creating…' : 'Create Tournament'}
      </button>
    </div>
  );
}

// ── Live view ─────────────────────────────────────────────────────────────────

export function GroupsLive({
  tournament, teams, matches: savedMatches, isAdmin: isAdminUser, onEnterScore, onSaveKnockout, onClearKnockout, onArchive, onReset, onDiscard,
}: {
  tournament: TournamentRow;
  teams: TeamRow[];
  matches: MatchRow[];
  isAdmin: boolean;
  onEnterScore: (id: string, a: number, b: number) => Promise<void>;
  onSaveKnockout: (id: string, teamA: string, teamB: string, games: Game[], bestOf: number) => Promise<void>;
  onClearKnockout: (id: string) => Promise<void>;
  onArchive: () => Promise<void>;
  onReset: () => Promise<void>;
  /** Delete this tournament (names and scores) and go back to the setup screen. */
  onDiscard: () => Promise<void>;
}) {
  const [tab, setTab] = useState<'groups' | 'schedule' | 'knockout'>('groups');
  const [confirming, setConfirming] = useState<null | 'reset' | 'fill' | 'archive' | 'exit'>(null);
  // Test fill lives only on this screen: it is never written to the database,
  // so it can't reach the leaderboard, Winners board or history.
  const [testFill, setTestFill] = useState<TestFill | null>(null);
  const matches = useMemo(() => {
    if (!testFill) return savedMatches;
    const group = new Map(testFill.group.map(g => [g.id, g]));
    const ko = new Map(testFill.knockout.map(k => [k.label, k]));
    return savedMatches.map(m => {
      const g = group.get(m.id);
      if (g) return { ...m, score_a: g.scoreA, score_b: g.scoreB };
      const k = m.label ? ko.get(m.label as KoLabel) : undefined;
      if (k) return { ...m, team_a: k.teamA, team_b: k.teamB, games: k.games };
      return m;
    });
  }, [savedMatches, testFill]);
  // No real score entry while test scores are showing.
  const isAdmin = isAdminUser && !testFill;
  const [busy, setBusy] = useState(false);
  const [adminMsg, setAdminMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const scoredCount = matches.filter(m => m.score_a != null || m.score_b != null || (m.games?.length ?? 0) > 0).length;

  const gTeams: GTeam[] = useMemo(() => teams
    .filter(t => t.group_name === 'A' || t.group_name === 'B')
    .map(t => ({ id: t.id, name: t.name, group: t.group_name as Group, seed: t.seed ?? 0 })), [teams]);
  const nameOf = useMemo(() => {
    const m = new Map(gTeams.map(t => [t.id, t]));
    return (id: string | null) => (id ? m.get(id)?.name ?? '—' : 'TBD');
  }, [gTeams]);
  const tagOf = useMemo(() => {
    const m = new Map(gTeams.map(t => [t.id, `${t.group}${t.seed}`]));
    return (id: string | null) => (id ? m.get(id) ?? '' : '');
  }, [gTeams]);

  const groupMatches = matches.filter(m => m.stage === 'group');
  const groupList: Group[] = gTeams.some(t => t.group === 'B') ? ['A', 'B'] : ['A'];
  const qualifiers = qualifiersPerGroup(koConfigOf(tournament).koSize ?? 8, groupList.length);
  const groupRounds = [...new Set(groupMatches.map(m => m.round))].sort((a, b) => a - b);
  const firstKo = bracket0Stage(koConfigOf(tournament).koSize ?? 8);
  const koRows = matches.filter(m => m.label);

  const { standings, complete, remaining } = useMemo(() => {
    const standings = {} as Record<Group, ReturnType<typeof groupStandings>>;
    const complete = {} as Record<Group, boolean>;
    let remaining = 0;
    for (const g of ['A', 'B'] as Group[]) {
      const ms = groupMatches.filter(m => m.group_name === g);
      const gm: GMatch[] = ms.map(m => ({ teamA: m.team_a, teamB: m.team_b, scoreA: m.score_a, scoreB: m.score_b }));
      standings[g] = groupStandings(gTeams.filter(t => t.group === g), gm);
      const left = ms.filter(m => m.score_a == null || m.score_b == null).length;
      complete[g] = ms.length > 0 && left === 0;
      remaining += left;
    }
    return { standings, complete, remaining };
  }, [groupMatches, gTeams]);

  const bracket = useMemo(() => {
    const results: Partial<Record<KoLabel, KoResult>> = {};
    koRows.forEach(m => {
      if (m.games?.length) results[m.label as KoLabel] = { games: m.games, teamA: m.team_a ?? null, teamB: m.team_b ?? null };
    });
    return resolveBracket(standings, complete, results, koConfigOf(tournament), tournament.third_place);
  }, [koRows, standings, complete, tournament]);

  const top = podium(bracket);
  // 3rd place: the 3rd-place match winner, or both semifinal losers (joint
  // bronze) when there is no 3rd-place match.
  const thirds = top.third
    ? [top.third]
    : bracket.filter(k => k.stage === 'semifinal' && k.loser).map(k => k.loser as string);
  // Admin actions confirmed in-app (no browser pop-ups: installed apps can block them).
  const runAdmin = async (action: 'reset' | 'fill' | 'archive' | 'exit' | 'discard') => {
    setBusy(true);
    try {
      if (action === 'exit') {
        setTestFill(null);
        setAdminMsg({ ok: true, text: 'Test scores cleared.' });
      } else if (action === 'discard') {
        setTestFill(null);
        await onDiscard();
        return; // back to the setup screen; this view unmounts
      } else if (action === 'reset') {
        setTestFill(null);
        await onReset();
        setAdminMsg({ ok: true, text: 'All scores cleared. Names kept.' });
      } else if (action === 'fill') {
        const existing: Partial<Record<KoLabel, KoResult>> = {};
        koRows.forEach(m => { if (m.games?.length) existing[m.label as KoLabel] = { games: m.games, teamA: m.team_a ?? null, teamB: m.team_b ?? null }; });
        const fill = simulateTestScores(
          gTeams,
          groupMatches.map(m => ({ id: m.id, group: m.group_name as Group, teamA: m.team_a, teamB: m.team_b, scoreA: m.score_a, scoreB: m.score_b })),
          existing,
          koConfigOf(tournament),
          tournament.third_place,
        );
        setTestFill(fill);
        setAdminMsg(null);
        setTab('knockout');
      } else {
        await onArchive();
      }
      setConfirming(null);
    } catch (e) {
      setAdminMsg({ ok: false, text: `Didn't work: ${(e as { message?: string })?.message ?? String(e)}` });
      setConfirming(null);
    } finally {
      setBusy(false);
    }
  };
  const rowFor = (label: KoLabel) => koRows.find(m => m.label === label);

  const tabBtn = (on: boolean) =>
    `flex-1 py-2 rounded-lg text-sm font-semibold ${on ? 'btn-gradient text-white' : 'text-slate-400 bg-white/[0.04]'}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <Trophy size={20} style={{ color: 'var(--accent)' }} />
          <h2 className="text-lg font-bold text-slate-100 truncate">{tournament.name}</h2>
        </div>
        <span className="text-xs text-slate-400 flex-shrink-0">
          {remaining > 0 ? `${remaining} group games left` : top.first ? 'Finished' : 'Knockout'}
        </span>
      </div>

      {testFill && (
        <div className="rounded-xl p-3 border border-amber-400/50 bg-amber-500/10 flex items-center gap-3">
          <p className="flex-1 text-xs text-amber-200">
            <span className="font-bold">Test mode.</span> These scores are only on your screen and are never saved.
          </p>
          <button onClick={() => { setAdminMsg(null); setTab('knockout'); setConfirming('exit'); }}
            className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-900 text-xs font-bold flex-shrink-0">
            Exit test
          </button>
        </div>
      )}

      {top.first && (
        <div className="rounded-xl p-4" style={{ background: 'color-mix(in srgb, var(--accent) 12%, transparent)', border: '1px solid var(--accent)' }}>
          <p className="text-xs uppercase tracking-widest text-slate-400 text-center mb-3">Winners</p>
          <div className="flex items-end justify-center gap-2">
            <PodiumSpot place={2} names={[nameOf(top.second)]} />
            <PodiumSpot place={1} names={[nameOf(top.first)]} />
            <PodiumSpot place={3} names={thirds.map(nameOf)} />
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <button onClick={() => setTab('groups')} className={tabBtn(tab === 'groups')}>Groups</button>
        <button onClick={() => setTab('schedule')} className={tabBtn(tab === 'schedule')}>Schedule</button>
        <button onClick={() => setTab('knockout')} className={tabBtn(tab === 'knockout')}>Knockout</button>
      </div>

      {tab === 'groups' && groupList.map(g => (
        <div key={g} className="rounded-xl overflow-hidden border border-white/10">
          <div className="px-3 py-2 text-xs font-bold flex justify-between" style={{ color: GROUP_COLOR[g], background: 'rgba(255,255,255,0.03)' }}>
            <span>{groupList.length === 1 ? 'Table' : `Group ${g}`}</span>
            <span className="text-slate-500 font-normal">{complete[g] ? 'Complete' : `Top ${qualifiers} go through`}</span>
          </div>
          <div className="grid grid-cols-[22px_1fr_22px_22px_22px_38px] gap-1 px-3 py-1.5 text-[10px] uppercase tracking-wider text-slate-500">
            <span>#</span><span>Team</span><span className="text-center">P</span><span className="text-center">W</span><span className="text-center">L</span><span className="text-right">+/−</span>
          </div>
          {standings[g].map(s => {
            const through = s.rank <= qualifiers;
            return (
              <div key={s.teamId}
                className="grid grid-cols-[22px_1fr_22px_22px_22px_38px] gap-1 px-3 py-2 text-sm border-t border-white/[0.04] items-center"
                style={{ borderLeft: `3px solid ${through ? GROUP_COLOR[g] : 'transparent'}` }}>
                <span className="font-bold" style={{ color: through ? GROUP_COLOR[g] : '#64748b' }}>{s.rank}</span>
                <span className="truncate text-slate-100">
                  <span className="text-[10px] text-slate-500 mr-1">{g}{s.seed}</span>{s.name}
                </span>
                <span className="text-center text-slate-400">{s.played}</span>
                <span className="text-center font-semibold text-slate-100">{s.wins}</span>
                <span className="text-center text-slate-400">{s.losses}</span>
                <span className={`text-right font-medium ${s.diff > 0 ? 'text-emerald-400' : s.diff < 0 ? 'text-red-400' : 'text-slate-400'}`}>
                  {s.diff > 0 ? '+' : ''}{s.diff}
                </span>
              </div>
            );
          })}
          <div className="px-3 py-1.5 text-[10px] text-slate-500 border-t border-white/[0.04]">
            Ranked by wins, then head-to-head (two-way ties), then point difference.
          </div>
        </div>
      ))}

      {tab === 'schedule' && groupRounds.map(r => {
        const ms = groupMatches.filter(m => m.round === r).sort((a, b) => a.court - b.court);
        const resting = groupList.flatMap(g => {
          const playing = new Set(ms.filter(m => m.group_name === g).flatMap(m => [m.team_a, m.team_b]));
          return gTeams.filter(t => t.group === g && !playing.has(t.id)).map(t => `${g}${t.seed}`);
        });
        return (
          <div key={r}>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2">
              Round {r}{resting.length > 0 && <span className="normal-case tracking-normal font-normal text-slate-500"> · resting {resting.join(', ')}</span>}
            </p>
            <div className="flex flex-col gap-2">
              {ms.map(m => (
                <GroupMatchCard key={m.id} match={m} isAdmin={isAdmin}
                  nameA={nameOf(m.team_a)} nameB={nameOf(m.team_b)}
                  tagA={tagOf(m.team_a)} tagB={tagOf(m.team_b)}
                  onSave={onEnterScore} />
              ))}
            </div>
          </div>
        );
      })}

      {tab === 'knockout' && (
        <div className="flex flex-col gap-4">
          {remaining > 0 && (
            <p className="text-xs text-slate-400 bg-white/[0.03] border border-white/[0.06] rounded-lg p-2.5">
              {firstKo} teams fill in automatically when {groupList.length === 1 ? 'every game is' : "each group's games are all"} scored.
            </p>
          )}
          {(['quarterfinal', 'semifinal', 'final'] as const).map(stage => {
            const ms = bracket.filter(m => stage === 'final' ? (m.stage === 'final' || m.stage === 'third_place') : m.stage === stage);
            if (!ms.length) return null;
            const title = stage === 'quarterfinal' ? 'Quarterfinals' : stage === 'semifinal' ? 'Semifinals' : 'Final & 3rd place';
            return (
              <div key={stage}>
                <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: STAGE_COLOR[stage] }}>{title}</p>
                <div className="flex flex-col gap-2">
                  {ms.map(k => {
                    const row = rowFor(k.label);
                    return (
                      <KnockoutCard key={k.label} ko={k} rowId={row?.id ?? null} isAdmin={isAdmin}
                        nameOf={nameOf} tagOf={tagOf} onSave={onSaveKnockout} onClear={onClearKnockout} />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Admin tools live only on the last tab (Knockout), not under every stage. */}
      {isAdminUser && tab === 'knockout' && (
        <div className="mt-2 flex flex-col gap-2">
          {adminMsg && (
            <p className={`text-xs text-center ${adminMsg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{adminMsg.text}</p>
          )}

          {confirming === 'reset' || confirming === 'exit' ? (
            <div className="rounded-xl p-3 border text-sm"
              style={{ borderColor: confirming === 'reset' ? 'rgb(239 68 68 / 0.6)' : 'rgb(251 191 36 / 0.6)' }}>
              <p className="text-slate-200 mb-3">
                {confirming === 'exit'
                  ? 'Leave test mode. Clear just the test scores, or the team names too and go back to setup?'
                  : 'What should be cleared? Clearing names deletes this tournament and goes back to setup. This can\'t be undone.'}
              </p>
              <div className="flex flex-col gap-2">
                <button disabled={busy} onClick={() => void runAdmin(confirming === 'exit' ? 'exit' : 'reset')}
                  className="py-2 rounded-lg font-semibold text-white bg-amber-600 disabled:opacity-50">
                  {busy ? 'Working…' : confirming === 'exit' ? 'Clear test scores' : `Clear scores only${scoredCount > 0 && !testFill ? ` (${scoredCount})` : ''}`}
                </button>
                <button disabled={busy} onClick={() => void runAdmin('discard')}
                  className="py-2 rounded-lg font-semibold text-white bg-red-600 disabled:opacity-50">
                  {busy ? 'Working…' : 'Clear names and scores'}
                </button>
                <button disabled={busy} onClick={() => setConfirming(null)}
                  className="py-2 rounded-lg bg-white/[0.06] text-slate-300 font-semibold disabled:opacity-50">Cancel</button>
              </div>
            </div>
          ) : confirming ? (
            <div className="rounded-xl p-3 border text-sm"
              style={{ borderColor: confirming === 'fill' ? 'rgb(251 191 36 / 0.6)' : 'rgb(100 116 139)' }}>
              <p className="text-slate-200 mb-3">
                {confirming === 'fill' && 'Try the format with random scores? They show only on your screen and are never saved.'}
                {confirming === 'archive' && 'Finish the tournament? The winners are saved to the Winners board and a new tournament can be set up.'}
              </p>
              <div className="flex gap-2">
                <button disabled={busy} onClick={() => setConfirming(null)}
                  className="flex-1 py-2 rounded-lg bg-white/[0.06] text-slate-300 font-semibold disabled:opacity-50">Cancel</button>
                <button disabled={busy} onClick={() => void runAdmin(confirming)}
                  className={`flex-1 py-2 rounded-lg font-semibold text-white disabled:opacity-50 ${confirming === 'fill' ? 'bg-amber-600' : 'bg-slate-600'}`}>
                  {busy ? 'Working…' : confirming === 'fill' ? 'Yes, fill' : 'Yes, finish'}
                </button>
              </div>
            </div>
          ) : testFill ? (
            <button onClick={() => { setAdminMsg(null); setConfirming('exit'); }}
              className="py-2.5 rounded-xl bg-amber-500 text-slate-900 text-sm font-bold">
              Exit test
            </button>
          ) : (
            <>
              {!top.first && (
                <button onClick={() => { setAdminMsg(null); setConfirming('fill'); }}
                  className="py-2.5 rounded-xl border border-amber-400/50 text-amber-300 text-sm font-semibold">
                  Fill test scores (try the format)
                </button>
              )}
              <button onClick={() => { setAdminMsg(null); setConfirming('reset'); }}
                className="py-2.5 rounded-xl border border-red-500/50 text-red-300 text-sm font-semibold">
                Reset
              </button>
              {top.first && (
                <button onClick={() => { setAdminMsg(null); setConfirming('archive'); }}
                  className="py-2.5 rounded-xl btn-gradient text-white text-sm font-bold">
                  Finish tournament
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const MEDAL: Record<1 | 2 | 3, { fill: string; rim: string; label: string; height: string }> = {
  1: { fill: '#facc15', rim: '#a16207', label: 'Champions', height: 'pt-0' },
  2: { fill: '#e2e8f0', rim: '#64748b', label: 'Runners-up', height: 'pt-5' },
  3: { fill: '#f59e0b', rim: '#9a3412', label: '3rd place', height: 'pt-8' },
};

function MedalIcon({ place, size = 44 }: { place: 1 | 2 | 3; size?: number }) {
  const m = MEDAL[place];
  return (
    <svg width={size} height={size * 1.25} viewBox="0 0 40 50" aria-hidden="true">
      <path d="M10 0h8l6 16h-8z" fill="#3b82f6" />
      <path d="M30 0h-8l-6 16h8z" fill="#ef4444" />
      <circle cx="20" cy="32" r="15" fill={m.rim} />
      <circle cx="20" cy="32" r="12" fill={m.fill} />
      <text x="20" y="37.5" textAnchor="middle" fontSize="15" fontWeight="800" fill={m.rim}>{place}</text>
    </svg>
  );
}

function PodiumSpot({ place, names }: { place: 1 | 2 | 3; names: string[] }) {
  const m = MEDAL[place];
  if (names.length === 0) return null;
  return (
    <div className={`flex-1 min-w-0 flex flex-col items-center text-center ${m.height}`}>
      <MedalIcon place={place} size={place === 1 ? 52 : 40} />
      <p className="text-[10px] uppercase tracking-wider text-slate-400 mt-1">{m.label}</p>
      {names.map(n => (
        <p key={n} className={`font-bold leading-tight ${place === 1 ? 'text-base' : 'text-xs'}`}
          style={{ color: place === 1 ? 'var(--accent)' : '#e2e8f0' }}>{n}</p>
      ))}
    </div>
  );
}

function ScoreInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <input value={value} onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, 2))}
      inputMode="numeric" aria-label={label}
      className="w-11 text-center bg-white/[0.08] border border-violet-400/30 rounded px-1 py-1 text-sm text-slate-100 outline-none" />
  );
}

function GroupMatchCard({ match, nameA, nameB, tagA, tagB, isAdmin, onSave }: {
  match: MatchRow; nameA: string; nameB: string; tagA: string; tagB: string; isAdmin: boolean;
  onSave: (id: string, a: number, b: number) => Promise<void>;
}) {
  const done = match.score_a != null && match.score_b != null;
  const [editing, setEditing] = useState(false);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [saving, setSaving] = useState(false);
  // In-app messages (installed PWAs can block window.confirm/alert).
  const [warn, setWarn] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const g = (match.group_name ?? 'A') as Group;
  const winA = done && (match.score_a as number) > (match.score_b as number);
  const winB = done && (match.score_b as number) > (match.score_a as number);

  // Always start from the current saved score, so a reset never brings old numbers back.
  const startEdit = () => {
    setA(match.score_a?.toString() ?? '');
    setB(match.score_b?.toString() ?? '');
    setWarn(null); setErr(null);
    setEditing(true);
  };
  const cancel = () => { setEditing(false); setWarn(null); setErr(null); };

  const save = async () => {
    const na = Number(a), nb = Number(b);
    if (a === '' || b === '') return;
    const problem = groupScoreProblem(na, nb);
    const msg = problem ? `${problem}. Tap Save again to keep ${na}–${nb}.` : null;
    if (msg && warn !== msg) { setWarn(msg); return; }
    setSaving(true); setErr(null);
    try { await onSave(match.id, na, nb); setEditing(false); setWarn(null); }
    catch { setErr('Could not save the score. Check your connection and try again.'); }
    finally { setSaving(false); }
  };

  return (
    <div className="rounded-xl px-3 py-2.5 bg-white/[0.04]" style={{ border: `1px solid ${GROUP_COLOR[g]}33` }}>
      <div className="flex items-center gap-2">
        <span className="text-[10px] w-11 flex-shrink-0 font-semibold" style={{ color: GROUP_COLOR[g] }}>Ct {match.court}</span>
        <span className={`flex-1 min-w-0 truncate text-sm font-semibold ${winA ? 'text-slate-50' : done ? 'text-slate-500' : 'text-slate-200'}`}>
          <span className="text-[10px] text-slate-500 mr-1">{tagA}</span>{nameA}
        </span>
        {editing ? (
          <div className="flex items-center gap-1 flex-shrink-0">
            <ScoreInput value={a} onChange={v => { setA(v); setWarn(null); }} label={`${nameA} score`} />
            <span className="text-slate-500">–</span>
            <ScoreInput value={b} onChange={v => { setB(v); setWarn(null); }} label={`${nameB} score`} />
          </div>
        ) : (
          <span className="text-sm font-bold text-slate-100 flex-shrink-0 tabular-nums">{done ? `${match.score_a} – ${match.score_b}` : 'vs'}</span>
        )}
        <span className={`flex-1 min-w-0 truncate text-right text-sm font-semibold ${winB ? 'text-slate-50' : done ? 'text-slate-500' : 'text-slate-200'}`}>
          {nameB}<span className="text-[10px] text-slate-500 ml-1">{tagB}</span>
        </span>
      </div>
      {editing && warn && <p className="text-[11px] text-amber-300 mt-1.5 text-right">{warn}</p>}
      {editing && err && <p className="text-[11px] text-rose-300 mt-1.5 text-right">{err}</p>}
      {isAdmin && (
        <div className="mt-1.5 flex justify-end gap-3">
          {editing ? (
            <>
              <button onClick={cancel}
                className="text-[11px] text-slate-400 flex items-center gap-1"><X size={12} />Cancel</button>
              <button onClick={save} disabled={saving} className="text-[11px] text-emerald-400 font-semibold flex items-center gap-1">
                <Check size={12} />{saving ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : (
            <button onClick={startEdit} className="text-[11px] text-violet-300 opacity-80 hover:opacity-100">
              {done ? 'Edit score' : '+ Enter score'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function KnockoutCard({ ko, rowId, isAdmin, nameOf, tagOf, onSave, onClear }: {
  ko: KoResolved; rowId: string | null; isAdmin: boolean;
  nameOf: (id: string | null) => string; tagOf: (id: string | null) => string;
  onSave: (id: string, teamA: string, teamB: string, games: Game[], bestOf: number) => Promise<void>;
  onClear: (id: string) => Promise<void>;
}) {
  const ready = !!ko.teamA && !!ko.teamB;
  const played = ko.games.length > 0;
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<[string, string][]>([]);
  const [saving, setSaving] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const color = STAGE_COLOR[ko.stage];

  const startEdit = () => {
    const base: [string, string][] = ko.games.map(([a, b]) => [String(a), String(b)]);
    while (base.length < ko.bestOf) base.push(['', '']);
    setRows(base);
    setWarn(null); setErr(null); setConfirmClear(false);
    setEditing(true);
  };

  // Games entered so far (null = not filled in), and how many the match needs:
  // once a team has won enough games (e.g. 2–0 in a best of 3) the rest are hidden.
  const entered: (Game | null)[] = rows.map(([a, b]) => (a !== '' && b !== '' ? [Number(a), Number(b)] : null));
  const needed = gamesNeeded(entered, ko.bestOf);
  const decidedEarly = needed < ko.bestOf;
  const earlyWins = entered.slice(0, needed).reduce<[number, number]>(
    (w, g) => (g && g[0] > g[1] ? [w[0] + 1, w[1]] : [w[0], w[1] + 1]), [0, 0]);

  const save = async () => {
    if (!rowId || !ko.teamA || !ko.teamB) return;
    // Scores typed into games that weren't needed are ignored.
    const games: Game[] = entered.slice(0, needed).filter((g): g is Game => !!g);
    if (!games.length) return;
    const problem = seriesProblem(games, ko.bestOf, ko.points);
    const msg = problem ? `${problem}. Tap Save again to keep it.` : null;
    if (msg && warn !== msg) { setWarn(msg); return; }
    setSaving(true); setErr(null);
    try { await onSave(rowId, ko.teamA, ko.teamB, games, ko.bestOf); setEditing(false); setWarn(null); }
    catch { setErr('Could not save the result. Check your connection and try again.'); }
    finally { setSaving(false); }
  };

  const clear = async () => {
    if (!rowId) return;
    setSaving(true); setErr(null);
    try { await onClear(rowId); setConfirmClear(false); }
    catch { setErr('Could not clear the result. Check your connection and try again.'); }
    finally { setSaving(false); }
  };

  const side = (id: string | null, source: string, won: boolean) => (
    <div className={`text-sm font-semibold truncate ${won ? 'text-slate-50' : played ? 'text-slate-500' : 'text-slate-200'}`}>
      {ready ? <><span className="text-[10px] text-slate-500 mr-1">{tagOf(id)}</span>{nameOf(id)}</> : <span className="text-slate-500">{id ? nameOf(id) : source}</span>}
      {won && <Medal size={12} className="inline ml-1 text-amber-300" aria-label="winner" />}
    </div>
  );

  return (
    <div className="rounded-xl px-3 py-2.5 bg-white/[0.04]" style={{ border: `1px solid ${color}44` }}>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-bold" style={{ color }}>{koTitle(ko.label)}</span>
        <span className="text-[10px] text-slate-500">Court {ko.court} · {ko.bestOf === 1 ? '1 game' : `best of ${ko.bestOf}`} · to {ko.points}</span>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        {side(ko.teamA, ko.sourceA, !!ko.winner && ko.winner === ko.teamA)}
        <span className="text-sm font-bold text-slate-100 tabular-nums text-center">
          {played ? (ko.bestOf === 1 ? `${ko.games[0][0]} – ${ko.games[0][1]}` : `${ko.winsA} – ${ko.winsB}`) : 'vs'}
        </span>
        <div className="text-right">{side(ko.teamB, ko.sourceB, !!ko.winner && ko.winner === ko.teamB)}</div>
      </div>
      {played && ko.bestOf > 1 && (
        <p className="text-[11px] text-slate-400 text-center mt-1">{ko.games.map(([a, b]) => `${a}–${b}`).join(', ')}</p>
      )}
      {!ready && <p className="text-[10px] text-slate-500 mt-1">{ko.sourceA} vs {ko.sourceB}</p>}
      {ko.stale && (
        <p className="text-[11px] text-amber-300 mt-1">
          An earlier score changed, so different teams now meet here. {ready ? 'Please re-enter this result.' : ''}
        </p>
      )}

      {editing && (
        <div className="mt-2 flex flex-col gap-1.5">
          {rows.slice(0, needed).map(([a, b], i) => (
            <div key={i} className="flex items-center justify-center gap-1.5">
              <span className="text-[10px] text-slate-500 w-12">Game {i + 1}</span>
              <ScoreInput value={a} onChange={v => { setWarn(null); setRows(r => r.map((x, j) => j === i ? [v, x[1]] : x)); }} label={`Game ${i + 1} ${nameOf(ko.teamA)}`} />
              <span className="text-slate-500">–</span>
              <ScoreInput value={b} onChange={v => { setWarn(null); setRows(r => r.map((x, j) => j === i ? [x[0], v] : x)); }} label={`Game ${i + 1} ${nameOf(ko.teamB)}`} />
            </div>
          ))}
          {ko.bestOf > 1 && (decidedEarly
            ? <p className="text-[10px] text-emerald-300 text-center">Decided {Math.max(...earlyWins)}–{Math.min(...earlyWins)}, no more games needed.</p>
            : <p className="text-[10px] text-slate-500 text-center">Games to {ko.points}. Games that aren't needed disappear once a team has won.</p>)}
        </div>
      )}

      {editing && warn && <p className="text-[11px] text-amber-300 mt-1.5 text-right">{warn}</p>}
      {err && <p className="text-[11px] text-rose-300 mt-1.5 text-right">{err}</p>}
      {isAdmin && ready && rowId && (
        <div className="mt-1.5 flex justify-end gap-3">
          {confirmClear ? (
            <>
              <span className="text-[11px] text-slate-300 mr-auto">Clear the {koTitle(ko.label)} result?</span>
              <button onClick={() => setConfirmClear(false)} className="text-[11px] text-slate-400">Cancel</button>
              <button onClick={clear} disabled={saving} className="text-[11px] text-rose-300 font-semibold">{saving ? 'Clearing…' : 'Yes, clear'}</button>
            </>
          ) : editing ? (
            <>
              <button onClick={() => { setEditing(false); setWarn(null); setErr(null); }} className="text-[11px] text-slate-400 flex items-center gap-1"><X size={12} />Cancel</button>
              <button onClick={save} disabled={saving} className="text-[11px] text-emerald-400 font-semibold flex items-center gap-1">
                <Check size={12} />{saving ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : (
            <>
              {played && (
                <button onClick={() => { setErr(null); setConfirmClear(true); }}
                  className="text-[11px] text-rose-300 opacity-80 hover:opacity-100">Clear</button>
              )}
              <button onClick={startEdit} className="text-[11px] text-violet-300 opacity-80 hover:opacity-100">
                {played ? 'Edit result' : '+ Enter result'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
