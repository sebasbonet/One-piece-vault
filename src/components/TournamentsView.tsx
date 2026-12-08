import { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  Trophy,
} from 'lucide-react';
import type {
  GroundedSource,
  MetaRegionFilter,
  SavedDeckInput,
  TournamentMetaDeck,
  VaultCard,
} from '../types';
import { fetchTournamentMetaDecks } from '../services/aiService';
import { getOptcgFallbackImageUrl } from '../services/optcgService';
import { normalizeCardCode } from '../utils/validators';
import { CardArtwork } from './CardArtwork';

interface TournamentsViewProps {
  ownedCards: VaultCard[];
  onSaveMetaDeck: (input: SavedDeckInput) => Promise<void>;
  onCoachMetaDeck: (deck: TournamentMetaDeck) => void;
  onQuickLookupCode: (cardCode: string) => void;
}

const REGION_OPTIONS: Array<{ key: MetaRegionFilter; label: string }> = [
  { key: 'global', label: 'Global / EN Meta' },
  { key: 'jp', label: 'Japan (JP) Meta' },
  { key: 'regionals', label: 'Regionals & Treasure Cups' },
  { key: 'rogue', label: 'Rogue Top Cuts' },
];

const CACHE_PREFIX = 'glv_meta_cache_v1_';

interface CachedMetaPayload {
  fetchedAt: string;
  decks: TournamentMetaDeck[];
  sources: GroundedSource[];
}

export function TournamentsView({
  ownedCards,
  onSaveMetaDeck,
  onCoachMetaDeck,
  onQuickLookupCode,
}: TournamentsViewProps) {
  const [region, setRegion] = useState<MetaRegionFilter>('global');
  const [decks, setDecks] = useState<TournamentMetaDeck[]>([]);
  const [sources, setSources] = useState<GroundedSource[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKeys, setSavedKeys] = useState<Record<string, boolean>>({});

  // Owned lookup index for live binder comparison
  const ownedIndex = useMemo(() => {
    const qtyMap = new Map<string, number>();
    const imageMap = new Map<string, string | null>();
    for (const c of ownedCards) {
      const code = normalizeCardCode(c.cardCode);
      qtyMap.set(code, (qtyMap.get(code) ?? 0) + c.quantity);
      if (c.imageUrl && !imageMap.has(code)) {
        imageMap.set(code, c.imageUrl);
      }
    }
    return { qtyMap, imageMap };
  }, [ownedCards]);

  const loadRegion = async (targetRegion: MetaRegionFilter, forceRefresh = false) => {
    setErrorText(null);
    const cacheKey = `${CACHE_PREFIX}${targetRegion}`;

    if (!forceRefresh) {
      try {
        const raw = window.localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw) as CachedMetaPayload;
          if (Array.isArray(parsed?.decks) && parsed.decks.length > 0) {
            setDecks(parsed.decks);
            setSources(Array.isArray(parsed.sources) ? parsed.sources : []);
            setFetchedAt(parsed.fetchedAt || null);
            setSelectedIndex(0);
            return;
          }
        }
      } catch {
        // Ignore stale cache parse error
      }
    }

    setLoading(true);
    try {
      const data = await fetchTournamentMetaDecks(targetRegion);
      setDecks(data.decks);
      setSources(data.sources);
      setFetchedAt(data.fetchedAt);
      setSelectedIndex(0);
      try {
        window.localStorage.setItem(
          cacheKey,
          JSON.stringify({
            fetchedAt: data.fetchedAt,
            decks: data.decks,
            sources: data.sources,
          }),
        );
      } catch {
        // Ignore storage quota issues
      }
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Unable to fetch latest tournament decks right now.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRegion(region, false);
  }, [region]);

  const computeDeckOwnership = (deck: TournamentMetaDeck) => {
    let required = 0;
    let owned = 0;
    for (const c of deck.cards) {
      const code = normalizeCardCode(c.cardCode);
      const have = ownedIndex.qtyMap.get(code) ?? 0;
      required += c.quantity;
      owned += Math.min(c.quantity, have);
    }
    const missing = Math.max(0, required - owned);
    const pct = required > 0 ? Math.round((owned / required) * 100) : 0;
    return { required, owned, missing, pct };
  };

  const activeDeck = decks[selectedIndex] ?? decks[0] ?? null;

  const handleSave = async (deck: TournamentMetaDeck) => {
    const key = `${deck.leaderCode}-${deck.deckName}`;
    if (savingKey === key) return;
    setSavingKey(key);
    try {
      await onSaveMetaDeck({
        deckName: deck.deckName,
        leaderCode: deck.leaderCode,
        leaderName: deck.leaderName,
        colors: deck.colors,
        tier: deck.tier,
        tournament: deck.tournament,
        placement: deck.placement,
        formatTag: deck.formatTag,
        winRatePercent: deck.winRatePercent,
        metaSharePercent: deck.metaSharePercent,
        strategy: deck.strategy,
        cards: deck.cards,
      });
      setSavedKeys((prev) => ({ ...prev, [key]: true }));
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Tournament Meta Tracker
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Live Google-grounded top-cut decks from recent major One Piece TCG tournaments, matched
            against your binder.
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => loadRegion(region, true)}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Scanning Meta...' : 'Refresh Results'}</span>
        </button>
      </div>

      {/* Region / format filter buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {REGION_OPTIONS.map((opt) => {
            const active = region === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                disabled={loading}
                onClick={() => setRegion(opt.key)}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {fetchedAt && !loading && (
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            Updated {new Date(fetchedAt).toLocaleString()}
          </div>
        )}
      </div>

      {errorText && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <p className="text-xs sm:text-sm text-rose-800 dark:text-rose-200">{errorText}</p>
          <button
            type="button"
            onClick={() => loadRegion(region, true)}
            className="min-h-[40px] px-4 rounded-xl bg-rose-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Try Again
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <Loader2 className="w-7 h-7 text-[#C81E2B] animate-spin mx-auto" />
          <div className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Searching recent major OPTCG tournament results...
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Pulling top-cut leaders, core card lists, and tournament placements with Google Search
            grounding.
          </p>
        </div>
      ) : decks.length === 0 ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <Trophy className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No tournament results loaded yet. Click Refresh Results to pull the latest meta snapshot.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left list of tournament decks */}
          <div className="lg:col-span-5 space-y-3">
            {decks.map((deck, idx) => {
              const own = computeDeckOwnership(deck);
              const isSelected = idx === selectedIndex;
              const leaderImg =
                ownedIndex.imageMap.get(normalizeCardCode(deck.leaderCode)) ??
                getOptcgFallbackImageUrl(deck.leaderCode);

              return (
                <button
                  key={`${deck.leaderCode}-${idx}`}
                  type="button"
                  onClick={() => setSelectedIndex(idx)}
                  className={`w-full text-left flex gap-3.5 p-3.5 rounded-2xl border transition-colors ${
                    isSelected
                      ? 'bg-white dark:bg-[#131A29] border-[#C81E2B] ring-1 ring-[#C81E2B]/25'
                      : 'bg-white dark:bg-[#131A29] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="w-16 shrink-0">
                    <CardArtwork
                      imageUrl={leaderImg}
                      cardCode={deck.leaderCode}
                      cardName={deck.leaderName}
                      color={deck.colors}
                      rarity="L"
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        Tier {deck.tier} · {deck.formatTag}
                      </span>
                      <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {deck.metaSharePercent.toFixed(1)}% meta
                      </span>
                    </div>

                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                      {deck.deckName}
                    </h3>

                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {deck.tournament} · {deck.placement}
                    </div>

                    <div className="pt-1 space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            own.missing === 0 ? 'bg-emerald-600' : 'bg-[#C81E2B]'
                          }`}
                          style={{ width: `${own.pct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>
                          Binder match: {own.owned}/{own.required}
                        </span>
                        <span>{own.pct}%</span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right active tournament deck breakdown */}
          {activeDeck && (
            <section className="lg:col-span-7 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      Tier {activeDeck.tier} · {activeDeck.formatTag} · {activeDeck.placement}
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                      {activeDeck.deckName}
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {activeDeck.tournament}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCoachMetaDeck(activeDeck)}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <MessageSquareText className="w-3.5 h-3.5" />
                      <span>Ask Coach</span>
                    </button>

                    {(() => {
                      const saveKey = `${activeDeck.leaderCode}-${activeDeck.deckName}`;
                      const alreadySaved = Boolean(savedKeys[saveKey]);
                      const isSaving = savingKey === saveKey;
                      return (
                        <button
                          type="button"
                          disabled={isSaving || alreadySaved}
                          onClick={() => handleSave(activeDeck)}
                          className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                            alreadySaved
                              ? 'bg-emerald-600 text-white'
                              : 'bg-[#C81E2B] hover:bg-[#A81622] text-white'
                          }`}
                        >
                          {alreadySaved ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <BookmarkPlus className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isSaving
                              ? 'Saving...'
                              : alreadySaved
                                ? 'Saved to My Decks'
                                : 'Save to My Decks'}
                          </span>
                        </button>
                      );
                    })()}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Leader</div>
                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                      {activeDeck.leaderCode}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Est. Win Rate</div>
                    <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                      {activeDeck.winRatePercent.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Meta Share</div>
                    <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                      {activeDeck.metaSharePercent.toFixed(1)}%
                    </div>
                  </div>
                </div>

                {activeDeck.strategy && (
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800">
                    {activeDeck.strategy}
                  </p>
                )}

                {activeDeck.keyTechs.length > 0 && (
                  <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Notable Techs & Matchup Notes
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {activeDeck.keyTechs.map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Core tournament decklist with small card thumbnails & live binder comparison */}
              <div className="px-5 py-3 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
                <span>Core Tournament List ({activeDeck.cards.length} cards)</span>
                <span className="font-mono tabular-nums">Matched vs Your Binder</span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {activeDeck.cards.map((entry, idx) => {
                  const code = normalizeCardCode(entry.cardCode);
                  const ownedQty = ownedIndex.qtyMap.get(code) ?? 0;
                  const missing = Math.max(0, entry.quantity - ownedQty);
                  const img =
                    ownedIndex.imageMap.get(code) ??
                    entry.imageUrl ??
                    getOptcgFallbackImageUrl(code);

                  return (
                    <div
                      key={`${code}-${idx}`}
                      className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-10 shrink-0">
                          <CardArtwork
                            imageUrl={img}
                            cardCode={code}
                            cardName={entry.cardName}
                            color={entry.color || activeDeck.colors}
                            className="rounded-lg"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs">
                            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {entry.quantity}x
                            </span>
                            <span className="font-mono text-slate-600 dark:text-slate-300">
                              {code}
                            </span>
                            {entry.cardType && (
                              <span className="text-slate-400">· {entry.cardType}</span>
                            )}
                          </div>
                          <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                            {entry.cardName}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {missing === 0 ? (
                          <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Own {ownedQty}</span>
                          </span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                              <CircleAlert className="w-4 h-4" />
                              <span>Need {missing}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => onQuickLookupCode(code)}
                              aria-label={`Look up ${code}`}
                              className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Search className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Grounded Google Search sources */}
      {sources.length > 0 && (
        <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Tournament Sources (Google Search Grounding)
          </h3>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {sources.map((src, i) => (
              <a
                key={`${src.uri}-${i}`}
                href={src.uri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-[#C81E2B] hover:underline max-w-xs truncate"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{src.title}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
