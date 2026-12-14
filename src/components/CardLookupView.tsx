import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, PenLine, Plus, Search, X, ZoomIn } from 'lucide-react';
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
  const [previewCard, setPreviewCard] = useState<OptcgLookupCard | null>(null);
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

  useEffect(() => {
    if (!previewCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewCard(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewCard]);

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
                <button
                  type="button"
                  onClick={() => setPreviewCard(card)}
                  aria-label={`View full card for ${card.cardName} (${card.cardCode})`}
                  title="Click to inspect full card"
                  className="group relative w-24 sm:w-28 shrink-0 self-start rounded-xl focus:outline-none focus:ring-2 focus:ring-[#C81E2B] cursor-zoom-in"
                >
                  <CardArtwork
                    imageUrl={card.imageUrl}
                    cardCode={card.cardCode}
                    cardName={card.cardName}
                    color={card.color}
                    rarity={card.rarity}
                    parallelArt={card.parallelArt}
                    className="transition-transform duration-150 group-hover:scale-[1.02]"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-1.5 right-1.5 w-6 h-6 rounded-md bg-slate-950/75 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </span>
                </button>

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

      {/* Full Card Preview Lightbox */}
      {previewCard && (() => {
        const ownedQty = ownedByCode.get(normalizeCardCode(previewCard.cardCode)) ?? 0;
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label={`${previewCard.cardName} (${previewCard.cardCode})`}
            onClick={() => setPreviewCard(null)}
          >
            <div
              className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {previewCard.cardCode}
                    </span>
                    <span>·</span>
                    <span>
                      {previewCard.rarity} · {previewCard.cardType}
                    </span>
                    {previewCard.parallelArt && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                        ALT ART
                      </span>
                    )}
                  </div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug mt-0.5">
                    {previewCard.cardName}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewCard(null)}
                  aria-label="Close card preview"
                  className="min-h-[40px] min-w-[40px] -mr-1 -mt-1 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 sm:gap-5 items-start">
                <div className="sm:col-span-6 max-w-[280px] w-full mx-auto">
                  <CardArtwork
                    imageUrl={previewCard.imageUrl}
                    cardCode={previewCard.cardCode}
                    cardName={previewCard.cardName}
                    color={previewCard.color}
                    rarity={previewCard.rarity}
                    parallelArt={previewCard.parallelArt}
                    className="rounded-xl shadow-md"
                  />
                </div>

                <div className="sm:col-span-6 space-y-3 text-xs">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Color</span>
                      <span className="font-medium text-slate-900 dark:text-white">
                        {previewCard.color}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Set</span>
                      <span className="font-medium text-slate-900 dark:text-white text-right">
                        {previewCard.setCode}
                        {previewCard.setName ? ` — ${previewCard.setName}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                      <span className="font-sans text-slate-500 dark:text-slate-400">
                        {previewCard.cardType === 'Leader' ? 'Life' : 'Cost'}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {previewCard.costOrLife}
                      </span>
                    </div>
                    {previewCard.power > 0 && (
                      <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                        <span className="font-sans text-slate-500 dark:text-slate-400">Power</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {previewCard.power.toLocaleString()}
                        </span>
                      </div>
                    )}
                    {previewCard.counter > 0 && (
                      <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                        <span className="font-sans text-slate-500 dark:text-slate-400">Counter</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          +{previewCard.counter.toLocaleString()}
                        </span>
                      </div>
                    )}
                    {previewCard.subTypes && (
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">Traits</span>
                        <span className="font-medium text-slate-900 dark:text-white text-right">
                          {previewCard.subTypes}
                        </span>
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 font-mono tabular-nums">
                      <span className="font-sans text-slate-500 dark:text-slate-400">
                        {previewCard.marketPriceUsd !== null ? 'Market Price' : 'Price'}
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        ${previewCard.unitPriceUsd.toFixed(2)}
                      </span>
                    </div>
                    {ownedQty > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400">In Your Binder</span>
                        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {ownedQty}x owned
                        </span>
                      </div>
                    )}
                  </div>

                  {previewCard.cardText && (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Card Text
                      </div>
                      <p className="text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-line">
                        {previewCard.cardText}
                      </p>
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const chosen = previewCard;
                        setPreviewCard(null);
                        onPickCardToAdd(chosen);
                      }}
                      className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add to Collection</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewCard(null)}
                      className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
