import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, PenLine, Plus, Search, X } from 'lucide-react';
import type { OptcgLookupCard, VaultCard } from '../types';
import { searchOptcgApi } from '../services/optcgService';
import { normalizeCardCode } from '../utils/validators';
import { CardArtwork } from './CardArtwork';

interface CardLookupViewProps {
  ownedCards: VaultCard[];
  initialQuery?: string | null;
  onConsumeInitialQuery?: () => void;
  onPickCardToAdd: (lookupCard: OptcgLookupCard) => void;
  onOpenManualAdd: () => void;
}

const QUICK_LOOKUPS = ['OP09-093', 'OP13-004', 'Sabo', 'Shanks', 'OP-09'] as const;

export function CardLookupView({
  ownedCards,
  initialQuery,
  onConsumeInitialQuery,
  onPickCardToAdd,
  onOpenManualAdd,
}: CardLookupViewProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [lastMode, setLastMode] = useState<'code' | 'name' | null>(null);
  const [normalizedHint, setNormalizedHint] = useState<string | null>(null);
  const [results, setResults] = useState<OptcgLookupCard[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const ownedByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of ownedCards) {
      const code = normalizeCardCode(c.cardCode);
      map.set(code, (map.get(code) ?? 0) + c.quantity);
    }
    return map;
  }, [ownedCards]);

  // Show live normalized code preview while typing codes like "op09 093"
  const liveNormalizedPreview = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return null;
    const candidate = normalizeCardCode(trimmed);
    if (/^(OP|ST|EB|PRB)\d{2}-\d{3}$|^P-\d{3}$/.test(candidate) && candidate !== trimmed) {
      return candidate;
    }
    return null;
  }, [query]);

  const runSearch = async (searchTerm: string) => {
    const trimmed = searchTerm.trim();
    if (!trimmed) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorText(null);
    setHasSearched(true);

    try {
      const data = await searchOptcgApi(trimmed, controller.signal);
      setResults(data.results);
      setLastMode(data.mode);
      setNormalizedHint(data.normalizedCode);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setResults([]);
      setErrorText(
        err instanceof Error ? err.message : 'Unable to fetch cards from OPTCG API right now.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  useEffect(() => {
    if (initialQuery && initialQuery.trim()) {
      const code = initialQuery.trim();
      setQuery(code);
      runSearch(code);
      onConsumeInitialQuery?.();
    }
  }, [initialQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            OPTCG Card Lookup
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Search by card code (<span className="font-mono">op09 093</span>), set (
            <span className="font-mono">OP-09</span>), number (<span className="font-mono">004</span>
            ), or name (<span className="font-mono">Sabo</span>).
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenManualAdd}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
        >
          <PenLine className="w-4 h-4" />
          <span>Manual Entry</span>
        </button>
      </div>

      {/* Search bar */}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Enter card code (OP09-093, st01 001) or card name (Luffy)..."
              className="w-full min-h-[48px] pl-10 pr-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults([]);
                  setHasSearched(false);
                  setErrorText(null);
                }}
                aria-label="Clear lookup"
                className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="min-h-[48px] px-6 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>{loading ? 'Searching...' : 'Search OPTCG'}</span>
          </button>
        </div>

        {liveNormalizedPreview && (
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Will normalize code to{' '}
            <span className="font-mono font-semibold text-slate-900 dark:text-white">
              {liveNormalizedPreview}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Quick search:</span>
          {QUICK_LOOKUPS.map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setQuery(term);
                runSearch(term);
              }}
              className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800/80 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-xs transition-colors whitespace-nowrap"
            >
              {term}
            </button>
          ))}
        </div>
      </form>

      {errorText && (
        <div
          role="alert"
          className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-sm text-rose-800 dark:text-rose-200"
        >
          {errorText}
        </div>
      )}

      {/* Results header */}
      {hasSearched && !loading && !errorText && (
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {results.length > 0 ? (
            <>
              Found{' '}
              <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                {results.length}
              </span>{' '}
              printing{results.length === 1 ? '' : 's'}
              {lastMode === 'code' && normalizedHint ? (
                <>
                  {' '}
                  for code <span className="font-mono font-semibold">{normalizedHint}</span>
                </>
              ) : null}
            </>
          ) : (
            'No matching cards returned from OPTCG API. Try a different spelling or use Manual Entry.'
          )}
        </div>
      )}

      {/* Results grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="flex gap-4 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4"
            >
              <div className="w-24 aspect-[63/88] rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse shrink-0" />
              <div className="flex-1 space-y-2.5 py-1">
                <div className="h-4 w-1/3 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-5 w-4/5 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-3 w-2/3 rounded bg-slate-100 dark:bg-slate-800/70 animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : results.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {results.map((card, index) => {
            const ownedQty = ownedByCode.get(normalizeCardCode(card.cardCode)) ?? 0;
            return (
              <article
                key={`${card.cardCode}-${card.cardImageId}-${index}`}
                className="flex gap-4 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4"
              >
                <div className="w-24 sm:w-28 shrink-0">
                  <CardArtwork
                    imageUrl={card.imageUrl}
                    cardCode={card.cardCode}
                    cardName={card.cardName}
                    color={card.color}
                    rarity={card.rarity}
                    parallelArt={card.parallelArt}
                  />
                </div>

                <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {card.cardCode}
                      </span>
                      <span className="font-mono">
                        {card.rarity} · {card.cardType}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2">
                      {card.cardName}
                    </h3>

                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {card.color} · {card.setCode}
                      {card.setName ? ` — ${card.setName}` : ''}
                    </div>

                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-0.5">
                      {card.cardType === 'Leader' ? `Life ${card.costOrLife}` : `Cost ${card.costOrLife}`}
                      {card.power > 0 ? ` · ${card.power.toLocaleString()} PWR` : ''}
                      {card.counter > 0 ? ` · +${card.counter.toLocaleString()} CTR` : ''}
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <div className="font-mono tabular-nums">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          ${card.unitPriceUsd.toFixed(2)}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 ml-1">
                          {card.marketPriceUsd !== null ? 'market' : 'inv.'}
                        </span>
                      </div>
                      {ownedQty > 0 && (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium font-mono tabular-nums">
                          Owned: {ownedQty}x
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onPickCardToAdd(card)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add to Collection</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : !hasSearched ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Live OPTCG Catalog Ready
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            Type any booster set code, starter deck code, promo code, or character name above to
            pull official artwork, stats, alternate arts, and current USD pricing.
          </p>
        </div>
      ) : null}
    </div>
  );
}
