import { useMemo, useState } from 'react';
import {
  Download,
  LayoutGrid,
  List,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import {
  CARD_RARITIES,
  type CollectionSortKey,
  type CollectionStats,
  type VaultCard,
} from '../types';
import { normalizeCardCode } from '../utils/validators';
import { CardArtwork } from './CardArtwork';

interface CollectionViewProps {
  cards: VaultCard[];
  loading: boolean;
  onStepQuantity: (card: VaultCard, delta: number) => Promise<void>;
  onSelectCard: (card: VaultCard) => void;
  onExportCsv: () => void;
  onOpenImport: () => void;
  onOpenLookup: () => void;
  onOpenManualAdd: () => void;
}

const COLOR_FILTERS = ['All', 'Red', 'Green', 'Blue', 'Purple', 'Black', 'Yellow'] as const;

export function CollectionView({
  cards,
  loading,
  onStepQuantity,
  onSelectCard,
  onExportCsv,
  onOpenImport,
  onOpenLookup,
  onOpenManualAdd,
}: CollectionViewProps) {
  const [searchText, setSearchText] = useState('');
  const [selectedColor, setSelectedColor] = useState<string>('All');
  const [selectedSet, setSelectedSet] = useState<string>('All');
  const [selectedRarity, setSelectedRarity] = useState<string>('All');
  const [parallelOnly, setParallelOnly] = useState(false);
  const [sortBy, setSortBy] = useState<CollectionSortKey>('updatedDesc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [busyCardIds, setBusyCardIds] = useState<Record<string, boolean>>({});

  // Compute live summary stats across the entire collection
  const stats = useMemo<CollectionStats>(() => {
    let totalCopies = 0;
    let totalValueUsd = 0;
    const qtyByCode = new Map<string, number>();

    for (const card of cards) {
      totalCopies += card.quantity;
      totalValueUsd += card.quantity * card.unitPriceUsd;
      const codeKey = normalizeCardCode(card.cardCode);
      qtyByCode.set(codeKey, (qtyByCode.get(codeKey) ?? 0) + card.quantity);
    }

    let playsetsCount = 0;
    qtyByCode.forEach((qty) => {
      if (qty >= 4) playsetsCount += 1;
    });

    return {
      totalCopies,
      distinctCards: qtyByCode.size,
      playsetsCount,
      totalValueUsd,
    };
  }, [cards]);

  const availableSets = useMemo(() => {
    const setMap = new Map<string, string>();
    for (const c of cards) {
      if (c.setCode && !setMap.has(c.setCode)) {
        setMap.set(c.setCode, c.setName || c.setCode);
      }
    }
    return Array.from(setMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [cards]);

  const filteredCards = useMemo(() => {
    const rawQuery = searchText.trim().toLowerCase();
    const compactQuery = rawQuery.replace(/[-\s_]/g, '');
    const normalizedQuery = rawQuery ? normalizeCardCode(rawQuery).toLowerCase() : '';

    const matched = cards.filter((card) => {
      if (rawQuery) {
        const codeLower = card.cardCode.toLowerCase();
        const codeCompact = codeLower.replace(/[-\s_]/g, '');
        const nameLower = card.cardName.toLowerCase();
        const setLower = `${card.setCode} ${card.setName}`.toLowerCase();
        const metaLower = `${card.color} ${card.rarity} ${card.cardType}`.toLowerCase();
        const matchesText =
          codeLower.includes(rawQuery) ||
          codeLower.includes(normalizedQuery) ||
          codeCompact.includes(compactQuery) ||
          nameLower.includes(rawQuery) ||
          setLower.includes(rawQuery) ||
          metaLower.includes(rawQuery);
        if (!matchesText) return false;
      }

      if (selectedColor !== 'All') {
        if (!card.color.toLowerCase().includes(selectedColor.toLowerCase())) {
          return false;
        }
      }

      if (selectedSet !== 'All' && card.setCode !== selectedSet) {
        return false;
      }

      if (selectedRarity !== 'All' && card.rarity !== selectedRarity) {
        return false;
      }

      if (parallelOnly && !card.parallelArt) {
        return false;
      }

      return true;
    });

    return matched.sort((a, b) => {
      switch (sortBy) {
        case 'codeAsc':
          return a.cardCode.localeCompare(b.cardCode);
        case 'nameAsc':
          return a.cardName.localeCompare(b.cardName);
        case 'valueDesc':
          return b.quantity * b.unitPriceUsd - a.quantity * a.unitPriceUsd;
        case 'priceDesc':
          return b.unitPriceUsd - a.unitPriceUsd;
        case 'qtyDesc':
          return b.quantity - a.quantity;
        case 'updatedDesc':
        default: {
          const timeA = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
          const timeB = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
          return timeB - timeA || a.cardCode.localeCompare(b.cardCode);
        }
      }
    });
  }, [cards, searchText, selectedColor, selectedSet, selectedRarity, parallelOnly, sortBy]);

  const activeFilterCount =
    (selectedColor !== 'All' ? 1 : 0) +
    (selectedSet !== 'All' ? 1 : 0) +
    (selectedRarity !== 'All' ? 1 : 0) +
    (parallelOnly ? 1 : 0);

  const resetFilters = () => {
    setSearchText('');
    setSelectedColor('All');
    setSelectedSet('All');
    setSelectedRarity('All');
    setParallelOnly(false);
  };

  const handleStep = async (card: VaultCard, delta: number) => {
    if (busyCardIds[card.id]) return;
    setBusyCardIds((prev) => ({ ...prev, [card.id]: true }));
    try {
      await onStepQuantity(card, delta);
    } finally {
      setBusyCardIds((prev) => {
        const next = { ...prev };
        delete next[card.id];
        return next;
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Page heading & primary toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Collection Binder
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Live-synced cards across your mobile and desktop devices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenImport}
            className="min-h-[44px] px-3.5 sm:px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>Import</span>
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            disabled={cards.length === 0}
            className="min-h-[44px] px-3.5 sm:px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={onOpenLookup}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Card</span>
          </button>
        </div>
      </div>

      {/* Summary KPI strip (flat hairline container, zero nested cards) */}
      <section
        aria-label="Collection summary metrics"
        className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl divide-y lg:divide-y-0 divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden"
      >
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Copies</div>
          <div className="mt-1 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white">
            {loading ? '—' : stats.totalCopies.toLocaleString()}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Distinct Cards
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white">
            {loading ? '—' : stats.distinctCards.toLocaleString()}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Playsets (4+)
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-emerald-700 dark:text-emerald-400">
            {loading ? '—' : stats.playsetsCount.toLocaleString()}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Value (USD)
          </div>
          <div className="mt-1 font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white">
            {loading
              ? '—'
              : `$${stats.totalValueUsd.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
          </div>
        </div>
      </section>

      {/* Search + filter toolbar */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search binder by code (OP09-093), name, or set..."
              className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                aria-label="Clear search"
                className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFiltersExpanded((v) => !v)}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                filtersExpanded || activeFilterCount > 0
                  ? 'border-[#C81E2B] bg-[#C81E2B]/5 text-[#C81E2B] dark:bg-[#C81E2B]/15 dark:text-rose-300'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            </button>

            <select
              aria-label="Sort collection"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CollectionSortKey)}
              className="min-h-[44px] flex-1 md:flex-initial px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30"
            >
              <option value="updatedDesc">Recently Updated</option>
              <option value="codeAsc">Card Code (A–Z)</option>
              <option value="valueDesc">Highest Stack Value</option>
              <option value="priceDesc">Highest Unit Price</option>
              <option value="qtyDesc">Most Copies</option>
              <option value="nameAsc">Card Name (A–Z)</option>
            </select>

            <div className="flex items-center p-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                  viewMode === 'list'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Expandable filter drawer */}
        {filtersExpanded && (
          <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
            {/* Color segmented buttons */}
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                Color
              </div>
              <div className="flex flex-wrap gap-1.5">
                {COLOR_FILTERS.map((color) => {
                  const active = selectedColor === color;
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setSelectedColor(color)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {color}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Set
                </label>
                <select
                  value={selectedSet}
                  onChange={(e) => setSelectedSet(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white"
                >
                  <option value="All">All Sets ({availableSets.length})</option>
                  {availableSets.map(([code, name]) => (
                    <option key={code} value={code}>
                      {code} — {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Rarity
                </label>
                <select
                  value={selectedRarity}
                  onChange={(e) => setSelectedRarity(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-mono text-slate-900 dark:text-white"
                >
                  <option value="All">All Rarities</option>
                  {CARD_RARITIES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-2">
                <label className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200">
                    Parallel Art Only
                  </span>
                  <input
                    type="checkbox"
                    checked={parallelOnly}
                    onChange={(e) => setParallelOnly(e.target.checked)}
                    className="w-4 h-4 accent-[#C81E2B]"
                  />
                </label>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#C81E2B] hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Results count line */}
      {!loading && cards.length > 0 && (
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>
            Showing <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">{filteredCards.length}</span> of{' '}
            <span className="font-mono tabular-nums">{cards.length}</span> binder entries
          </span>
          {(searchText || activeFilterCount > 0) && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-[#C81E2B] font-medium hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* Loading skeleton */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 space-y-3"
            >
              <div className="aspect-[63/88] rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-slate-800/70 animate-pulse" />
            </div>
          ))}
        </div>
      ) : cards.length === 0 ? (
        /* Empty vault state */
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-12 text-center space-y-4">
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            No cards in your binder yet
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Look up any One Piece TCG card by code or name to auto-fill stats, artwork, and market
            price, or enter a card manually.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onOpenLookup}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              Look Up a Card
            </button>
            <button
              type="button"
              onClick={onOpenManualAdd}
              className="min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors whitespace-nowrap"
            >
              Add Manually
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors whitespace-nowrap inline-flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>Import CSV / JSON</span>
            </button>
          </div>
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            No cards match your current search or filter settings.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold"
          >
            Reset all filters
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        /* Grid View */
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-4">
          {filteredCards.map((card) => {
            const isBusy = Boolean(busyCardIds[card.id]);
            const stackValue = card.quantity * card.unitPriceUsd;
            return (
              <article
                key={card.id}
                className="flex flex-col bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden transition-colors hover:border-slate-300 dark:hover:border-slate-700"
              >
                <button
                  type="button"
                  onClick={() => onSelectCard(card)}
                  className="text-left p-2.5 sm:p-3 flex-1 flex flex-col gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#C81E2B]"
                >
                  <CardArtwork
                    imageUrl={card.imageUrl}
                    cardCode={card.cardCode}
                    cardName={card.cardName}
                    color={card.color}
                    rarity={card.rarity}
                    parallelArt={card.parallelArt}
                  />

                  <div className="space-y-1 flex-1">
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {card.cardCode}
                      </span>
                      <span className="shrink-0">
                        {card.rarity} · {card.condition}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2">
                      {card.cardName}
                    </h3>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {card.color}
                      {card.parallelArt ? ' · Parallel Art' : ''}
                    </div>
                  </div>

                  <div className="pt-1 flex items-baseline justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80">
                    <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
                      ${card.unitPriceUsd.toFixed(2)}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      ${stackValue.toFixed(2)} total
                    </span>
                  </div>
                </button>

                {/* Quantity stepper bar (touch-safe 44px targets) */}
                <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleStep(card, -1)}
                    aria-label={
                      card.quantity === 1
                        ? `Remove ${card.cardName} from collection`
                        : `Decrease quantity of ${card.cardName}`
                    }
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 active:scale-95 transition-all disabled:opacity-40"
                  >
                    <Minus className="w-4 h-4" />
                  </button>

                  <div className="text-center select-none">
                    <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
                      {card.quantity}
                    </span>
                    {card.quantity >= 4 && (
                      <span className="ml-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                        Playset
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isBusy || card.quantity >= 999}
                    onClick={() => handleStep(card, 1)}
                    aria-label={`Increase quantity of ${card.cardName}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 active:scale-95 transition-all disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Compact List / Table View */
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
          {filteredCards.map((card) => {
            const isBusy = Boolean(busyCardIds[card.id]);
            const stackValue = card.quantity * card.unitPriceUsd;
            return (
              <div
                key={card.id}
                className="flex items-center gap-3 sm:gap-4 p-3 sm:px-4 hover:bg-slate-50/80 dark:hover:bg-slate-900/40 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelectCard(card)}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left focus-visible:outline-none"
                >
                  <div className="w-11 sm:w-12 shrink-0">
                    <CardArtwork
                      imageUrl={card.imageUrl}
                      cardCode={card.cardCode}
                      cardName={card.cardName}
                      color={card.color}
                      rarity={card.rarity}
                      parallelArt={card.parallelArt}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {card.cardCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{card.rarity}</span>
                      <span aria-hidden="true">·</span>
                      <span>{card.condition}</span>
                      {card.parallelArt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            Parallel Art
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {card.cardName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {card.color} · {card.setCode}
                      {card.setName ? ` — ${card.setName}` : ''}
                    </div>
                  </div>
                </button>

                <div className="hidden sm:block text-right shrink-0">
                  <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
                    ${card.unitPriceUsd.toFixed(2)}
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                    ${stackValue.toFixed(2)}
                  </div>
                </div>

                <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-slate-50 dark:bg-slate-900 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleStep(card, -1)}
                    aria-label={`Decrease quantity of ${card.cardName}`}
                    className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="min-w-[32px] text-center font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
                    {card.quantity}
                  </span>
                  <button
                    type="button"
                    disabled={isBusy || card.quantity >= 999}
                    onClick={() => handleStep(card, 1)}
                    aria-label={`Increase quantity of ${card.cardName}`}
                    className="min-h-[44px] min-w-[40px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
