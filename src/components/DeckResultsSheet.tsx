import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Plus, Store, Trash2, Trophy, X } from 'lucide-react';
import { getOptcgFallbackImageUrl } from '../services/optcgService';
import {
  createMatchId,
  createSessionId,
  getTodayIsoDate,
  type DeckMatchEntry,
  type DeckTournamentSession,
  type LeaderSuggestion,
  type MatchOutcome,
} from '../utils/deckResultsStore';
import { normalizeCardCode } from '../utils/validators';
import { CardArtwork } from './CardArtwork';

interface DeckResultsSheetProps {
  open: boolean;
  deckName: string;
  existingSession?: DeckTournamentSession | null;
  leaderSuggestions: LeaderSuggestion[];
  ownedLeaderImages: Map<string, string | null>;
  onClose: () => void;
  onSave: (session: DeckTournamentSession, syncToDeckWinRate: boolean) => void;
}

interface MatchDraftRow {
  id: string;
  opponentLeader: string;
  opponentLeaderCode: string | null;
  result: MatchOutcome;
}

function emptyMatchRow(): MatchDraftRow {
  return {
    id: createMatchId(),
    opponentLeader: '',
    opponentLeaderCode: null,
    result: 'win',
  };
}

export function DeckResultsSheet({
  open,
  deckName,
  existingSession,
  leaderSuggestions,
  ownedLeaderImages,
  onClose,
  onSave,
}: DeckResultsSheetProps) {
  const [date, setDate] = useState(getTodayIsoDate());
  const [eventDescription, setEventDescription] = useState('');
  const [matches, setMatches] = useState<MatchDraftRow[]>([emptyMatchRow()]);
  const [syncWinRate, setSyncWinRate] = useState(false);
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorText(null);
    setFocusedRowId(null);
    setSyncWinRate(false);

    if (existingSession) {
      setDate(existingSession.date || getTodayIsoDate());
      setEventDescription(existingSession.eventDescription || '');
      setMatches(
        existingSession.matches.length > 0
          ? existingSession.matches.map((m) => ({
              id: m.id,
              opponentLeader: m.opponentLeader,
              opponentLeaderCode: m.opponentLeaderCode ?? null,
              result: m.result,
            }))
          : [emptyMatchRow()],
      );
    } else {
      setDate(getTodayIsoDate());
      setEventDescription('');
      setMatches([emptyMatchRow()]);
    }
  }, [open, existingSession]);

  const sessionSummary = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let draws = 0;
    for (const m of matches) {
      if (m.result === 'win') wins++;
      else if (m.result === 'loss') losses++;
      else draws++;
    }
    const total = wins + losses + draws;
    const pct = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
    return { wins, losses, draws, total, pct };
  }, [matches]);

  if (!open) return null;

  const updateMatch = (id: string, patch: Partial<MatchDraftRow>) => {
    setMatches((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  };

  const addMatchRow = () => {
    const next = emptyMatchRow();
    setMatches((prev) => [...prev, next]);
  };

  const removeMatchRow = (id: string) => {
    setMatches((prev) => (prev.length <= 1 ? prev : prev.filter((m) => m.id !== id)));
  };

  const getFilteredSuggestions = (query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return leaderSuggestions.slice(0, 8);
    const compact = q.replace(/[^a-z0-9]/g, '');
    return leaderSuggestions
      .filter((s) => {
        const codeCompact = s.code.toLowerCase().replace(/[^a-z0-9]/g, '');
        return (
          s.name.toLowerCase().includes(q) ||
          s.code.toLowerCase().includes(q) ||
          (compact && codeCompact.includes(compact))
        );
      })
      .slice(0, 8);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);

    if (!date.trim()) {
      setErrorText('Please choose a tournament date.');
      return;
    }

    const validMatches: DeckMatchEntry[] = matches
      .map((m) => {
        const trimmedName = m.opponentLeader.trim();
        let code = m.opponentLeaderCode ? normalizeCardCode(m.opponentLeaderCode) : null;
        // If user typed a leader code directly like "OP18-021", capture it cleanly
        if (!code && /^(OP|ST|EB|PRB|P)-?\d{1,2}-?\d{2,3}$/i.test(trimmedName)) {
          code = normalizeCardCode(trimmedName);
        }
        return {
          id: m.id,
          opponentLeader: trimmedName || code || '',
          opponentLeaderCode: code,
          result: m.result,
        };
      })
      .filter((m) => m.opponentLeader.length > 0);

    if (validMatches.length === 0) {
      setErrorText('Enter at least one match with an opponent leader.');
      return;
    }

    const session: DeckTournamentSession = {
      id: existingSession?.id || createSessionId(),
      date: date.trim(),
      eventDescription: eventDescription.trim() || 'Local Tournament / Shop',
      matches: validMatches,
      createdAt: existingSession?.createdAt || new Date().toISOString(),
    };

    onSave(session, syncWinRate);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={existingSession ? 'Edit tournament results' : 'Add tournament results'}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92dvh] flex flex-col bg-white dark:bg-[#131A29] rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Trophy className="w-4 h-4 text-[#C81E2B] shrink-0" />
              <span className="truncate">
                {existingSession ? 'Edit Results' : 'Add Match Results'} — {deckName}
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Log one or multiple rounds for a tournament or local shop event.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close results modal"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
            {errorText && (
              <div
                role="alert"
                className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
              >
                {errorText}
              </div>
            )}

            {/* Date + Tournament/Shop description */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>Date *</span>
                </label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                />
              </div>

              <div className="sm:col-span-7">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <Store className="w-3.5 h-3.5 text-slate-400" />
                  <span>Tournament / Shop</span>
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={eventDescription}
                  onChange={(e) => setEventDescription(e.target.value)}
                  placeholder="e.g. Friday Locals @ Hobby Shop, Store Championship..."
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                />
              </div>
            </div>

            {/* Matches list */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 uppercase tracking-wide">
                    Matches ({matches.length})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Add as many rounds as you played on this date.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={addMatchRow}
                  className="min-h-[38px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Match</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {matches.map((match, idx) => {
                  const suggestions =
                    focusedRowId === match.id
                      ? getFilteredSuggestions(match.opponentLeader)
                      : [];
                  const leaderImg = match.opponentLeaderCode
                    ? ownedLeaderImages.get(match.opponentLeaderCode) ??
                      getOptcgFallbackImageUrl(match.opponentLeaderCode)
                    : null;

                  return (
                    <div
                      key={match.id}
                      className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400">
                          Round {idx + 1}
                        </span>
                        {matches.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeMatchRow(match.id)}
                            aria-label={`Remove Round ${idx + 1}`}
                            className="min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
                        {/* Opponent Leader input with autocomplete */}
                        <div className="sm:col-span-7 relative">
                          <div className="flex items-center gap-2">
                            {leaderImg && match.opponentLeaderCode && (
                              <div className="w-8 shrink-0">
                                <CardArtwork
                                  imageUrl={leaderImg}
                                  cardCode={match.opponentLeaderCode}
                                  cardName={match.opponentLeader}
                                  color="Red"
                                  rarity="L"
                                  className="rounded-md"
                                />
                              </div>
                            )}
                            <input
                              type="text"
                              value={match.opponentLeader}
                              onFocus={() => setFocusedRowId(match.id)}
                              onBlur={() => {
                                window.setTimeout(() => {
                                  setFocusedRowId((cur) => (cur === match.id ? null : cur));
                                }, 150);
                              }}
                              onChange={(e) =>
                                updateMatch(match.id, {
                                  opponentLeader: e.target.value,
                                  opponentLeaderCode: null,
                                })
                              }
                              placeholder="Opponent leader (e.g. GP Franky, Buggy, OP18-021)"
                              className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                            />
                          </div>

                          {focusedRowId === match.id && suggestions.length > 0 && (
                            <div className="absolute left-0 right-0 mt-1 z-30 max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
                              {suggestions.map((s) => (
                                <button
                                  key={s.code}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    updateMatch(match.id, {
                                      opponentLeader: s.name,
                                      opponentLeaderCode: s.code,
                                    });
                                    setFocusedRowId(null);
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                                >
                                  <span className="font-medium text-slate-900 dark:text-white truncate">
                                    {s.name}
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                    {s.code}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Result 3-way segmented control: Win / Loss / Draw */}
                        <div className="sm:col-span-5 grid grid-cols-3 gap-1 p-1 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                          {(
                            [
                              ['win', 'Win', 'bg-emerald-600 text-white'],
                              ['loss', 'Loss', 'bg-rose-600 text-white'],
                              ['draw', 'Draw', 'bg-amber-500 text-white'],
                            ] as const
                          ).map(([outcome, label, activeClasses]) => {
                            const active = match.result === outcome;
                            return (
                              <button
                                key={outcome}
                                type="button"
                                onClick={() => updateMatch(match.id, { result: outcome })}
                                className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                                  active
                                    ? activeClasses
                                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={addMatchRow}
                className="w-full min-h-[42px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-[#C81E2B] hover:text-[#C81E2B] flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Another Match for This Tournament Date</span>
              </button>
            </div>

            {/* Optional sync to Firestore deck Win Rate field */}
            <label className="flex items-center gap-2.5 pt-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={syncWinRate}
                onChange={(e) => setSyncWinRate(e.target.checked)}
                className="w-4 h-4 accent-[#C81E2B]"
              />
              <span>Also update this deck&apos;s saved Firestore Win Rate % with my overall win ratio</span>
            </label>
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 pb-safe border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              Event:{' '}
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                {sessionSummary.wins}W
              </span>
              –
              <span className="font-semibold text-rose-600 dark:text-rose-400">
                {sessionSummary.losses}L
              </span>
              {sessionSummary.draws > 0 && (
                <>
                  –
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {sessionSummary.draws}D
                  </span>
                </>
              )}{' '}
              ({sessionSummary.pct}%)
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold transition-colors"
              >
                {existingSession ? 'Update Results' : 'Save Results'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
