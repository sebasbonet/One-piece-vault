import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookmarkPlus,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  ExternalLink,
  FileJson,
  Layers,
  Loader2,
  MessageSquareText,
  RotateCcw,
  Search,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import type { SavedDeckInput, TournamentMetaDeck, VaultCard } from '../types';
import { getOptcgFallbackImageUrl } from '../services/optcgService';
import { normalizeCardCode } from '../utils/validators';
import {
  aggregateTournamentDecks,
  buildOwnedCardMetaLookup,
  DEFAULT_TOURNAMENT_FILE_NAME,
  DEFAULT_TOURNAMENT_JSON_URL,
  parseTournamentJsonPayload,
  toTournamentMetaDeck,
  TOURNAMENT_STORAGE_KEY,
  type LeaderArchetypeGroup,
  type StoredTournamentDataset,
  type UploadedTournamentDeck,
} from '../utils/tournamentJsonParser';
import { CardArtwork } from './CardArtwork';

interface TournamentsViewProps {
  ownedCards: VaultCard[];
  onSaveMetaDeck: (input: SavedDeckInput) => Promise<void>;
  onCoachMetaDeck: (deck: TournamentMetaDeck) => void;
  onQuickLookupCode: (cardCode: string) => void;
}

type ArchetypeSortKey = 'metaShare' | 'binderMatch' | 'nameAsc';

interface PreviewCardState {
  cardCode: string;
  cardName: string;
  imageUrl: string | null;
  color: string;
  subtitle?: string;
}

export function TournamentsView({
  ownedCards,
  onSaveMetaDeck,
  onCoachMetaDeck,
  onQuickLookupCode,
}: TournamentsViewProps) {
  const [dataset, setDataset] = useState<StoredTournamentDataset | null>(null);
  const [loadingDefault, setLoadingDefault] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [uploadSuccessMsg, setUploadSuccessMsg] = useState<string | null>(null);

  // Paste JSON drawer & drag-drop state
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Filtering, sorting & selection
  const [searchQuery, setSearchQuery] = useState('');
  const [regionFilter, setRegionFilter] = useState<string>('All');
  const [formatFilter, setFormatFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<ArchetypeSortKey>('metaShare');

  const [selectedLeaderCode, setSelectedLeaderCode] = useState<string | null>(null);
  const [selectedListIndex, setSelectedListIndex] = useState(0);
  const [detailTab, setDetailTab] = useState<'lists' | 'consensus'>('lists');
  const [cardFilter, setCardFilter] = useState<'all' | 'missing' | 'owned'>('all');

  // Action feedback states
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKeys, setSavedKeys] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewCard, setPreviewCard] = useState<PreviewCardState | null>(null);

  // Live binder ownership + metadata lookup
  const { qtyMap, metaMap } = useMemo(
    () => buildOwnedCardMetaLookup(ownedCards),
    [ownedCards],
  );

  // Load saved uploaded JSON from localStorage or fall back to attached sample JSON
  const loadBundledDefault = async () => {
    setLoadingDefault(true);
    setErrorText(null);
    try {
      const res = await fetch(DEFAULT_TOURNAMENT_JSON_URL, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error('Could not load initial tournament JSON file.');
      }
      const raw = await res.json();
      const parsed = parseTournamentJsonPayload(raw);
      if (parsed.error || parsed.decks.length === 0) {
        throw new Error(parsed.error || 'Initial tournament JSON is empty.');
      }
      const next: StoredTournamentDataset = {
        fileName: DEFAULT_TOURNAMENT_FILE_NAME,
        uploadedAt: new Date().toISOString(),
        isDefaultSample: true,
        decks: parsed.decks,
      };
      setDataset(next);
      setRegionFilter('All');
      setFormatFilter('All');
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Upload a tournament JSON file to view meta decks.',
      );
    } finally {
      setLoadingDefault(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    try {
      const raw = window.localStorage.getItem(TOURNAMENT_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as StoredTournamentDataset;
        if (saved && Array.isArray(saved.decks) && saved.decks.length > 0) {
          if (mounted) {
            setDataset(saved);
            setLoadingDefault(false);
          }
          return;
        }
      }
    } catch {
      // Ignore corrupt local cache
    }

    loadBundledDefault();
    return () => {
      mounted = false;
    };
  }, []);

  const persistDataset = (next: StoredTournamentDataset) => {
    setDataset(next);
    setErrorText(null);
    setRegionFilter('All');
    setFormatFilter('All');
    setSearchQuery('');
    setSelectedLeaderCode(null);
    setSelectedListIndex(0);
    setUploadSuccessMsg(
      `Loaded ${next.decks.length} tournament lists from ${next.fileName}.`,
    );
    window.setTimeout(() => {
      setUploadSuccessMsg((prev) =>
        prev?.includes(next.fileName) ? null : prev,
      );
    }, 4000);
    try {
      window.localStorage.setItem(TOURNAMENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // If JSON is huge, keep it in memory for this session
    }
  };

  const ingestJsonText = (rawText: string, fileName: string) => {
    setErrorText(null);
    try {
      const parsedJson = JSON.parse(rawText);
      const { decks, error } = parseTournamentJsonPayload(parsedJson);
      if (error) {
        setErrorText(error);
        return false;
      }
      persistDataset({
        fileName,
        uploadedAt: new Date().toISOString(),
        isDefaultSample: false,
        decks,
      });
      return true;
    } catch {
      setErrorText(
        'Invalid JSON format. Please upload a valid .json file exported from GumGum (array of decklist objects).',
      );
      return false;
    }
  };

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      ingestJsonText(text, file.name);
    } catch {
      setErrorText('Unable to read the selected file.');
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handlePasteSubmit = () => {
    const trimmed = pasteText.trim();
    if (!trimmed) return;
    const ok = ingestJsonText(trimmed, 'pasted_tournament_decks.json');
    if (ok) {
      setPasteText('');
      setPasteOpen(false);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await handleFilePicked(file);
    }
  };

  const handleResetToBundled = () => {
    try {
      window.localStorage.removeItem(TOURNAMENT_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
    loadBundledDefault();
  };

  // Distinct regions & formats in loaded dataset
  const availableRegions = useMemo(() => {
    const set = new Set<string>();
    for (const d of dataset?.decks ?? []) {
      if (d.region && d.region !== 'Unknown') set.add(d.region);
    }
    return ['All', ...Array.from(set).sort()];
  }, [dataset]);

  const availableFormats = useMemo(() => {
    const set = new Set<string>();
    for (const d of dataset?.decks ?? []) {
      if (d.formatTag) set.add(d.formatTag);
    }
    return ['All', ...Array.from(set).sort()];
  }, [dataset]);

  // Filter decks by region & format first so meta share reflects the active slice
  const scopedDecks = useMemo(() => {
    const all = dataset?.decks ?? [];
    return all.filter((d) => {
      if (regionFilter !== 'All' && d.region !== regionFilter) return false;
      if (formatFilter !== 'All' && d.formatTag !== formatFilter) return false;
      return true;
    });
  }, [dataset, regionFilter, formatFilter]);

  const computeDeckOwnership = (deck: UploadedTournamentDeck) => {
    let required = 0;
    let owned = 0;
    for (const c of deck.cards) {
      const code = normalizeCardCode(c.cardCode);
      const have = qtyMap.get(code) ?? 0;
      required += c.quantity;
      owned += Math.min(c.quantity, have);
    }
    const missing = Math.max(0, required - owned);
    const pct = required > 0 ? Math.round((owned / required) * 100) : 0;
    return { required, owned, missing, pct };
  };

  // Aggregate into Leader Archetypes with consensus & binder match
  const allGroups = useMemo(
    () => aggregateTournamentDecks(scopedDecks, metaMap),
    [scopedDecks, metaMap],
  );

  const groupsWithMatch = useMemo(() => {
    return allGroups.map((group) => {
      let bestMatchPct = 0;
      let bestOwned = 0;
      let bestRequired = 0;
      let bestListIdx = 0;

      group.decks.forEach((d, idx) => {
        const own = computeDeckOwnership(d);
        if (own.pct > bestMatchPct || (own.pct === bestMatchPct && own.owned > bestOwned)) {
          bestMatchPct = own.pct;
          bestOwned = own.owned;
          bestRequired = own.required;
          bestListIdx = idx;
        }
      });

      return {
        group,
        bestMatchPct,
        bestOwned,
        bestRequired,
        bestListIdx,
      };
    });
  }, [allGroups, qtyMap]);

  // Apply search filter (matches leader name, leader code, color, or ANY card code inside its lists)
  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const compactQ = q.replace(/[^a-z0-9]/g, '');

    const matched = groupsWithMatch.filter(({ group }) => {
      if (!q) return true;
      const leaderCodeCompact = group.leaderCode.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (
        group.leaderName.toLowerCase().includes(q) ||
        group.leaderCode.toLowerCase().includes(q) ||
        (compactQ && leaderCodeCompact.includes(compactQ)) ||
        group.colors.toLowerCase().includes(q)
      ) {
        return true;
      }
      return group.consensusCards.some((c) => {
        const codeCompact = c.cardCode.toLowerCase().replace(/[^a-z0-9]/g, '');
        return (
          c.cardCode.toLowerCase().includes(q) ||
          (compactQ && codeCompact.includes(compactQ)) ||
          c.cardName.toLowerCase().includes(q)
        );
      });
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'binderMatch') {
        return (
          b.bestMatchPct - a.bestMatchPct ||
          b.group.count - a.group.count
        );
      }
      if (sortBy === 'nameAsc') {
        return a.group.leaderName.localeCompare(b.group.leaderName);
      }
      return b.group.count - a.group.count || b.bestMatchPct - a.bestMatchPct;
    });
  }, [groupsWithMatch, searchQuery, sortBy]);

  // Keep selected leader valid
  useEffect(() => {
    if (filteredGroups.length === 0) {
      setSelectedLeaderCode(null);
      return;
    }
    const stillExists = filteredGroups.some(
      (item) => item.group.leaderCode === selectedLeaderCode,
    );
    if (!stillExists) {
      setSelectedLeaderCode(filteredGroups[0].group.leaderCode);
      setSelectedListIndex(0);
    }
  }, [filteredGroups, selectedLeaderCode]);

  const activeItem =
    filteredGroups.find((item) => item.group.leaderCode === selectedLeaderCode) ??
    filteredGroups[0] ??
    null;
  const activeGroup: LeaderArchetypeGroup | null = activeItem?.group ?? null;

  const safeListIndex =
    activeGroup && selectedListIndex < activeGroup.decks.length ? selectedListIndex : 0;
  const activeDeck: UploadedTournamentDeck | null = activeGroup
    ? activeGroup.decks[safeListIndex] ?? activeGroup.decks[0] ?? null
    : null;

  // Closest binder build across all scoped groups for KPI strip
  const closestBuild = useMemo(() => {
    if (groupsWithMatch.length === 0) return null;
    return groupsWithMatch.reduce((best, cur) =>
      cur.bestMatchPct > best.bestMatchPct ? cur : best,
    );
  }, [groupsWithMatch]);

  const topArchetype = allGroups[0] ?? null;

  const handleSelectArchetype = (leaderCode: string, listIndex = 0) => {
    setSelectedLeaderCode(leaderCode);
    setSelectedListIndex(listIndex);
    setCardFilter('all');
  };

  const handleSaveDeck = async (deck: UploadedTournamentDeck, group: LeaderArchetypeGroup) => {
    const key = deck.id;
    if (savingKey === key) return;
    setSavingKey(key);
    try {
      const metaDeck = toTournamentMetaDeck(deck, group, metaMap);
      await onSaveMetaDeck({
        deckName: metaDeck.deckName,
        leaderCode: metaDeck.leaderCode,
        leaderName: metaDeck.leaderName,
        colors: metaDeck.colors,
        tier: metaDeck.tier,
        tournament: metaDeck.tournament,
        placement: metaDeck.placement,
        formatTag: metaDeck.formatTag,
        winRatePercent: metaDeck.winRatePercent,
        metaSharePercent: metaDeck.metaSharePercent,
        strategy: metaDeck.strategy,
        cards: metaDeck.cards,
      });
      setSavedKeys((prev) => ({ ...prev, [key]: true }));
    } finally {
      setSavingKey(null);
    }
  };

  const handleCopyDeckString = async (deck: UploadedTournamentDeck) => {
    const text = deck.cards.map((c) => `${c.quantity}x${c.cardCode}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(deck.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === deck.id ? null : prev)), 2000);
    } catch {
      // Clipboard blocked in iframe fallback ignored
    }
  };

  const activeDeckCards = useMemo(() => {
    if (!activeDeck || !activeGroup) return [];
    return activeDeck.cards
      .map((entry) => {
        const code = normalizeCardCode(entry.cardCode);
        const ownedQty = qtyMap.get(code) ?? 0;
        const missing = Math.max(0, entry.quantity - ownedQty);
        const meta = metaMap.get(code);
        const displayName =
          entry.cardName && entry.cardName !== code
            ? entry.cardName
            : meta?.cardName || code;
        const img = meta?.imageUrl ?? getOptcgFallbackImageUrl(code);
        return {
          code,
          cardName: displayName,
          quantity: entry.quantity,
          ownedQty,
          missing,
          imageUrl: img,
          color: meta?.color || activeGroup.colors,
          cardType: meta?.cardType || (code === activeGroup.leaderCode ? 'Leader' : undefined),
          isLeader: code === activeGroup.leaderCode,
        };
      })
      .filter((row) => {
        if (cardFilter === 'missing') return row.missing > 0;
        if (cardFilter === 'owned') return row.missing === 0;
        return true;
      });
  }, [activeDeck, activeGroup, qtyMap, metaMap, cardFilter]);

  const activeDeckStats = useMemo(() => {
    if (!activeDeck) return { required: 0, owned: 0, missing: 0, pct: 0, missingDistinct: 0 };
    const base = computeDeckOwnership(activeDeck);
    const missingDistinct = activeDeck.cards.filter((c) => {
      const have = qtyMap.get(normalizeCardCode(c.cardCode)) ?? 0;
      return have < c.quantity;
    }).length;
    return { ...base, missingDistinct };
  }, [activeDeck, qtyMap]);

  return (
    <div
      className="space-y-5 relative"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden native file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => handleFilePicked(e.target.files?.[0])}
      />

      {/* Drag-and-drop overlay */}
      {dragActive && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-6"
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
        >
          <div className="max-w-md w-full rounded-3xl border-2 border-dashed border-white/70 bg-slate-900/90 p-10 text-center text-white space-y-3">
            <Upload className="w-10 h-10 mx-auto text-[#C81E2B]" />
            <div className="font-display text-xl font-bold">Drop Tournament JSON File</div>
            <p className="text-xs text-slate-300">
              Release to parse your GumGum tournament decklists and update the meta breakdown.
            </p>
          </div>
        </div>
      )}

      {/* Header + Upload CTA */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Tournament Meta
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {dataset ? (
              <>
                <span className="inline-flex items-center gap-1 font-mono text-slate-700 dark:text-slate-300">
                  <FileJson className="w-3.5 h-3.5 text-[#C81E2B]" />
                  {dataset.fileName}
                </span>
                <span>·</span>
                <span className="font-mono tabular-nums">
                  {dataset.decks.length} lists · {allGroups.length} leaders
                </span>
                {dataset.uploadedAt && (
                  <>
                    <span>·</span>
                    <span>
                      Loaded {new Date(dataset.uploadedAt).toLocaleDateString()}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span>Upload a GumGum tournament JSON export to analyze the meta against your binder.</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Upload JSON</span>
          </button>

          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold whitespace-nowrap"
          >
            {pasteOpen ? 'Close Paste' : 'Paste JSON'}
          </button>

          {dataset && !dataset.isDefaultSample && (
            <button
              type="button"
              onClick={handleResetToBundled}
              title="Reload bundled OP18 sample JSON"
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sample</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Paste JSON drawer */}
      {pasteOpen && (
        <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Paste Tournament JSON
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paste a JSON array of decklists (e.g. GumGum export with title, url, deckString, cards) or drag & drop a .json file anywhere on this page.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              aria-label="Close paste JSON panel"
              className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder='[{"url": "https://gumgum.gg/...", "title": "OP18 GP Franky Decklist", "cards": [{"code": "OP18-021", "qty": 1}, ...]}]'
            className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPasteText('');
                setPasteOpen(false);
              }}
              className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!pasteText.trim()}
              onClick={handlePasteSubmit}
              className="min-h-[40px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold disabled:opacity-50"
            >
              Load Pasted JSON
            </button>
          </div>
        </section>
      )}

      {/* Feedback banners */}
      {uploadSuccessMsg && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-4 py-3 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{uploadSuccessMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setUploadSuccessMsg(null)}
            aria-label="Dismiss"
            className="text-emerald-700 dark:text-emerald-300 hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorText && (
        <div
          role="alert"
          className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs sm:text-sm text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3"
        >
          <span>{errorText}</span>
          <button
            type="button"
            onClick={() => setErrorText(null)}
            aria-label="Dismiss error"
            className="text-rose-700 dark:text-rose-300 hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loadingDefault ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <Loader2 className="w-6 h-6 text-[#C81E2B] animate-spin mx-auto" />
          <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
            Loading tournament decklists...
          </div>
        </div>
      ) : !dataset || dataset.decks.length === 0 ? (
        <div className="bg-white dark:bg-[#131A29] border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-10 text-center space-y-4">
          <Trophy className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              No Tournament JSON Loaded
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Upload your GumGum tournament export (.json) to automatically compute leader meta share, core staples, and live binder match.
            </p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Upload className="w-4 h-4" />
            <span>Choose JSON File</span>
          </button>
        </div>
      ) : (
        <>
          {/* Compact 4-metric KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Tournament Lists
              </div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                {scopedDecks.length}
              </div>
            </div>

            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Distinct Leaders
              </div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                {allGroups.length}
              </div>
            </div>

            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                #1 Meta Leader
              </div>
              <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white mt-1 truncate">
                {topArchetype ? topArchetype.leaderName : '—'}
              </div>
              {topArchetype && (
                <div className="text-[11px] font-mono tabular-nums text-[#C81E2B]">
                  {topArchetype.metaSharePercent.toFixed(1)}% · {topArchetype.count} lists
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (closestBuild) {
                  handleSelectArchetype(
                    closestBuild.group.leaderCode,
                    closestBuild.bestListIdx,
                  );
                }
              }}
              className="text-left bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-700 rounded-2xl p-3.5 sm:p-4 transition-colors"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Closest Binder Build
              </div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                {closestBuild ? `${closestBuild.bestMatchPct}%` : '—'}
              </div>
              {closestBuild && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {closestBuild.group.leaderName} ({closestBuild.bestOwned}/{closestBuild.bestRequired})
                </div>
              )}
            </button>
          </div>

          {/* Search, Region/Format & Sort controls */}
          <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by leader, color, or card code in list (e.g. Franky, OP18-031)..."
                className="w-full min-h-[44px] pl-10 pr-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear filter"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {availableRegions.length > 2 && (
                <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
                  {availableRegions.map((reg) => (
                    <button
                      key={reg}
                      type="button"
                      onClick={() => setRegionFilter(reg)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                        regionFilter === reg
                          ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {reg}
                    </button>
                  ))}
                </div>
              )}

              {availableFormats.length > 2 && (
                <select
                  aria-label="Filter by format"
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {availableFormats.map((fmt) => (
                    <option key={fmt} value={fmt}>
                      {fmt === 'All' ? 'All Formats' : fmt}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Sort archetypes"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ArchetypeSortKey)}
                className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="metaShare">Sort: Meta Share</option>
                <option value="binderMatch">Sort: Best Binder Match</option>
                <option value="nameAsc">Sort: Leader A–Z</option>
              </select>
            </div>
          </div>

          {/* 2-Column Master-Detail Layout */}
          {filteredGroups.length === 0 ? (
            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No tournament decks match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Leader Archetypes Leaderboard */}
              <div className="lg:col-span-5 space-y-2.5">
                {filteredGroups.map(({ group, bestMatchPct, bestOwned, bestRequired }) => {
                  const isSelected = activeGroup?.leaderCode === group.leaderCode;
                  const leaderImg =
                    metaMap.get(group.leaderCode)?.imageUrl ??
                    getOptcgFallbackImageUrl(group.leaderCode);

                  return (
                    <button
                      key={group.leaderCode}
                      type="button"
                      onClick={() => handleSelectArchetype(group.leaderCode, 0)}
                      className={`w-full text-left flex gap-3.5 p-3.5 rounded-2xl border transition-colors ${
                        isSelected
                          ? 'bg-white dark:bg-[#131A29] border-[#C81E2B] ring-1 ring-[#C81E2B]/25'
                          : 'bg-white dark:bg-[#131A29] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="w-14 shrink-0">
                        <CardArtwork
                          imageUrl={leaderImg}
                          cardCode={group.leaderCode}
                          cardName={group.leaderName}
                          color={group.colors}
                          rarity="L"
                          className="rounded-lg"
                        />
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                            Tier {group.tier} · {group.formatTags[0] || 'OPTCG'}
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-[#C81E2B]">
                            {group.metaSharePercent.toFixed(1)}% ({group.count})
                          </span>
                        </div>

                        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                          {group.leaderName}
                        </h3>

                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                          {group.leaderCode} · {group.colors}
                        </div>

                        <div className="pt-1 space-y-1">
                          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                bestMatchPct === 100
                                  ? 'bg-emerald-600'
                                  : bestMatchPct >= 75
                                    ? 'bg-emerald-500'
                                    : 'bg-[#C81E2B]'
                              }`}
                              style={{ width: `${bestMatchPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            <span>
                              Best binder match: {bestOwned}/{bestRequired}
                            </span>
                            <span
                              className={
                                bestMatchPct >= 80
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : ''
                              }
                            >
                              {bestMatchPct}%
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right Column: Active Archetype & Decklist Breakdown */}
              {activeGroup && activeDeck && (
                <section className="lg:col-span-7 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  {/* Top Archetype Header */}
                  <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewCard({
                              cardCode: activeGroup.leaderCode,
                              cardName: activeGroup.leaderName,
                              imageUrl:
                                metaMap.get(activeGroup.leaderCode)?.imageUrl ??
                                getOptcgFallbackImageUrl(activeGroup.leaderCode),
                              color: activeGroup.colors,
                              subtitle: `Leader · ${activeGroup.colors}`,
                            })
                          }
                          className="w-16 sm:w-[72px] shrink-0 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#C81E2B]"
                          aria-label={`Zoom ${activeGroup.leaderName}`}
                        >
                          <CardArtwork
                            imageUrl={
                              metaMap.get(activeGroup.leaderCode)?.imageUrl ??
                              getOptcgFallbackImageUrl(activeGroup.leaderCode)
                            }
                            cardCode={activeGroup.leaderCode}
                            cardName={activeGroup.leaderName}
                            color={activeGroup.colors}
                            rarity="L"
                          />
                        </button>

                        <div className="min-w-0 space-y-1">
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            Tier {activeGroup.tier} · {activeGroup.metaSharePercent.toFixed(1)}% meta ·{' '}
                            {activeGroup.count} {activeGroup.count === 1 ? 'list' : 'lists'}
                          </div>
                          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">
                            {activeGroup.leaderName}
                          </h2>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {activeGroup.leaderCode} · {activeGroup.colors} ·{' '}
                            {activeGroup.regions.join(' / ')}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action buttons */}
                    <div className="flex flex-wrap items-center gap-2">
                      {(() => {
                        const alreadySaved = Boolean(savedKeys[activeDeck.id]);
                        const isSaving = savingKey === activeDeck.id;
                        return (
                          <button
                            type="button"
                            disabled={isSaving || alreadySaved}
                            onClick={() => handleSaveDeck(activeDeck, activeGroup)}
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
                                  : `Save List #${safeListIndex + 1} to My Decks`}
                            </span>
                          </button>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={() =>
                          onCoachMetaDeck(
                            toTournamentMetaDeck(activeDeck, activeGroup, metaMap),
                          )
                        }
                        className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <MessageSquareText className="w-3.5 h-3.5" />
                        <span>Ask Coach</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleCopyDeckString(activeDeck)}
                        className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {copiedId === activeDeck.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedId === activeDeck.id ? 'Copied' : 'Copy List'}</span>
                      </button>

                      {activeDeck.url && (
                        <a
                          href={activeDeck.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#C81E2B] dark:hover:text-rose-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>GumGum</span>
                        </a>
                      )}
                    </div>

                    {/* Segmented Switch: Exact Lists vs Core & Techs Consensus */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
                        <button
                          type="button"
                          onClick={() => setDetailTab('lists')}
                          className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                            detailTab === 'lists'
                              ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>Decklists ({activeGroup.count})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailTab('consensus')}
                          className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                            detailTab === 'consensus'
                              ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                          <span>Core &amp; Techs</span>
                        </button>
                      </div>

                      {detailTab === 'lists' && (
                        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1 text-xs">
                          {(
                            [
                              ['all', `All (${activeDeck.cards.length})`],
                              ['missing', `Missing (${activeDeckStats.missingDistinct})`],
                              [
                                'owned',
                                `Owned (${activeDeck.cards.length - activeDeckStats.missingDistinct})`,
                              ],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setCardFilter(key)}
                              className={`min-h-[32px] px-2.5 rounded-lg font-medium transition-colors ${
                                cardFilter === key
                                  ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Individual list selector strip (when archetype has multiple lists) */}
                    {detailTab === 'lists' && activeGroup.decks.length > 1 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {activeGroup.decks.map((d, idx) => {
                          const own = computeDeckOwnership(d);
                          const active = idx === safeListIndex;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => setSelectedListIndex(idx)}
                              className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 border ${
                                active
                                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white font-semibold'
                                  : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                              }`}
                            >
                              #{idx + 1} · {d.region} · {own.pct}%
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Detail Body: Either Exact Decklist OR Core & Techs Consensus */}
                  {detailTab === 'lists' ? (
                    <>
                      <div className="px-4 sm:px-5 py-2.5 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-medium">
                          List #{safeListIndex + 1} · {activeDeck.region} · {activeDeck.formatTag}
                        </span>
                        <span className="font-mono tabular-nums">
                          Binder: {activeDeckStats.owned}/{activeDeckStats.required} ({activeDeckStats.pct}%)
                          {activeDeckStats.missing > 0 ? ` · Need ${activeDeckStats.missing}` : ' · Complete'}
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {activeDeckCards.map((row, idx) => (
                          <div
                            key={`${row.code}-${idx}`}
                            className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewCard({
                                    cardCode: row.code,
                                    cardName: row.cardName,
                                    imageUrl: row.imageUrl,
                                    color: row.color,
                                    subtitle: `${row.quantity}x in list · Own ${row.ownedQty}`,
                                  })
                                }
                                className="w-10 shrink-0 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C81E2B]"
                                aria-label={`Zoom ${row.code}`}
                              >
                                <CardArtwork
                                  imageUrl={row.imageUrl}
                                  cardCode={row.code}
                                  cardName={row.cardName}
                                  color={row.color}
                                  rarity={row.isLeader ? 'L' : undefined}
                                  className="rounded-lg"
                                />
                              </button>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-xs">
                                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                                    {row.quantity}x
                                  </span>
                                  <span className="font-mono text-slate-600 dark:text-slate-300">
                                    {row.code}
                                  </span>
                                  {row.cardType && (
                                    <span className="text-slate-400">· {row.cardType}</span>
                                  )}
                                </div>
                                <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                  {row.cardName}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {row.missing === 0 ? (
                                <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-4 h-4" />
                                  <span>Own {row.ownedQty}</span>
                                </span>
                              ) : (
                                <>
                                  <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                                    <CircleAlert className="w-4 h-4" />
                                    <span>Need {row.missing}</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onQuickLookupCode(row.code)}
                                    aria-label={`Look up ${row.code}`}
                                    className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Search className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                        {activeDeckCards.length === 0 && (
                          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                            No cards match this filter.
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="px-4 sm:px-5 py-2.5 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-medium">
                          Inclusion Rate Across All {activeGroup.count} {activeGroup.leaderName} Lists
                        </span>
                        <span className="font-mono tabular-nums">
                          {activeGroup.consensusCards.length} unique cards
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {activeGroup.consensusCards.map((c) => {
                          const ownedQty = qtyMap.get(c.cardCode) ?? 0;
                          const targetQty = Math.round(c.avgQty);
                          const missing = Math.max(0, targetQty - ownedQty);
                          const meta = metaMap.get(c.cardCode);
                          const img = meta?.imageUrl ?? getOptcgFallbackImageUrl(c.cardCode);

                          return (
                            <div
                              key={c.cardCode}
                              className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewCard({
                                      cardCode: c.cardCode,
                                      cardName: c.cardName,
                                      imageUrl: img,
                                      color: meta?.color || activeGroup.colors,
                                      subtitle: `Played in ${c.listsPlaying}/${c.totalLists} lists (${c.inclusionPercent}%) · avg ${c.avgQty}x`,
                                    })
                                  }
                                  className="w-10 shrink-0 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C81E2B]"
                                >
                                  <CardArtwork
                                    imageUrl={img}
                                    cardCode={c.cardCode}
                                    cardName={c.cardName}
                                    color={meta?.color || activeGroup.colors}
                                    rarity={c.isLeader ? 'L' : undefined}
                                    className="rounded-lg"
                                  />
                                </button>

                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                                      {c.cardCode}
                                      {c.cardName !== c.cardCode ? ` · ${c.cardName}` : ''}
                                    </span>
                                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                                      {c.inclusionPercent}% ({c.listsPlaying}/{c.totalLists}) · avg{' '}
                                      {c.avgQty}x
                                    </span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        c.inclusionPercent >= 80
                                          ? 'bg-[#C81E2B]'
                                          : c.inclusionPercent >= 40
                                            ? 'bg-slate-600 dark:bg-slate-400'
                                            : 'bg-slate-300 dark:bg-slate-600'
                                      }`}
                                      style={{ width: `${c.inclusionPercent}%` }}
                                    />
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
                                      <span>Own {ownedQty}</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onQuickLookupCode(c.cardCode)}
                                      aria-label={`Look up ${c.cardCode}`}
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
                    </>
                  )}
                </section>
              )}
            </div>
          )}
        </>
      )}

      {/* Card Zoom Lightbox */}
      {previewCard && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={previewCard.cardName}
          onClick={() => setPreviewCard(null)}
        >
          <div
            className="w-full max-w-xs bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {previewCard.cardCode}
                </div>
                <div className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                  {previewCard.cardName}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                aria-label="Close card preview"
                className="min-h-[40px] min-w-[40px] -mr-1 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <CardArtwork
              imageUrl={previewCard.imageUrl}
              cardCode={previewCard.cardCode}
              cardName={previewCard.cardName}
              color={previewCard.color}
            />

            {previewCard.subtitle && (
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 text-center">
                {previewCard.subtitle}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
