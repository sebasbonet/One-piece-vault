import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Download,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { DECK_TIERS, type SavedDeck, type VaultCard } from '../types';
import { getOptcgFallbackImageUrl } from '../services/optcgService';
import { normalizeCardCode } from '../utils/validators';
import { CardArtwork } from './CardArtwork';

interface DecksViewProps {
  decks: SavedDeck[];
  ownedCards: VaultCard[];
  loading: boolean;
  onCreateDeck: () => void;
  onEditDeck: (deck: SavedDeck) => void;
  onQuickLookupCode: (cardCode: string) => void;
  onCoachDeck: (deck: SavedDeck) => void;
}

interface DeckCardRow {
  cardCode: string;
  cardName: string;
  required: number;
  owned: number;
  missing: number;
  imageUrl: string | null;
  color: string;
  cardType?: string;
  rarity?: string;
  cost?: number;
}

interface DeckOwnershipReport {
  leaderOwned: boolean;
  leaderImageUrl: string | null;
  leaderDisplayName: string;
  totalRequired: number;
  totalOwned: number;
  totalMissing: number;
  completionPercent: number;
  rows: DeckCardRow[];
}

export function DecksView({
  decks,
  ownedCards,
  loading,
  onCreateDeck,
  onEditDeck,
  onQuickLookupCode,
  onCoachDeck,
}: DecksViewProps) {
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<string>('All');
  const [cardFilter, setCardFilter] = useState<'all' | 'missing' | 'owned'>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [previewCard, setPreviewCard] = useState<DeckCardRow | null>(null);

  // Live index of owned copies, names, metadata, and artwork by normalized cardCode
  const ownedIndex = useMemo(() => {
    const qtyMap = new Map<string, number>();
    const metaMap = new Map<
      string,
      { cardName: string; imageUrl: string | null; color: string; cardType: string; rarity: string }
    >();

    for (const c of ownedCards) {
      const code = normalizeCardCode(c.cardCode);
      qtyMap.set(code, (qtyMap.get(code) ?? 0) + c.quantity);
      const existing = metaMap.get(code);
      if (!existing || (!existing.imageUrl && c.imageUrl)) {
        metaMap.set(code, {
          cardName: c.cardName || existing?.cardName || code,
          imageUrl: c.imageUrl || existing?.imageUrl || null,
          color: c.color || existing?.color || '',
          cardType: c.cardType || existing?.cardType || '',
          rarity: c.rarity || existing?.rarity || '',
        });
      }
    }
    return { qtyMap, metaMap };
  }, [ownedCards]);

  const computeOwnership = (deck: SavedDeck): DeckOwnershipReport => {
    const leaderKey = normalizeCardCode(deck.leaderCode);
    const leaderOwned = (ownedIndex.qtyMap.get(leaderKey) ?? 0) >= 1;
    const leaderMeta = ownedIndex.metaMap.get(leaderKey);
    const leaderImageUrl = leaderMeta?.imageUrl ?? getOptcgFallbackImageUrl(leaderKey);
    const leaderDisplayName =
      deck.leaderName && deck.leaderName.toUpperCase() !== leaderKey
        ? deck.leaderName
        : leaderMeta?.cardName || deck.leaderName || leaderKey;

    let totalRequired = 0;
    let totalOwned = 0;
    const rows: DeckCardRow[] = deck.cards.map((entry) => {
      const code = normalizeCardCode(entry.cardCode);
      const ownedTotal = ownedIndex.qtyMap.get(code) ?? 0;
      const ownedCapped = Math.min(entry.quantity, ownedTotal);
      const missing = Math.max(0, entry.quantity - ownedTotal);
      const ownedMeta = ownedIndex.metaMap.get(code);

      totalRequired += entry.quantity;
      totalOwned += ownedCapped;

      const resolvedName =
        entry.cardName && entry.cardName.trim().toUpperCase() !== code
          ? entry.cardName
          : ownedMeta?.cardName || entry.cardName || code;

      const resolvedImage =
        entry.imageUrl || ownedMeta?.imageUrl || getOptcgFallbackImageUrl(code);

      return {
        cardCode: code,
        cardName: resolvedName,
        required: entry.quantity,
        owned: ownedTotal,
        missing,
        imageUrl: resolvedImage,
        color: entry.color || ownedMeta?.color || deck.colors,
        cardType: entry.cardType || ownedMeta?.cardType,
        rarity: ownedMeta?.rarity,
        cost: entry.cost,
      };
    });

    const totalMissing = Math.max(0, totalRequired - totalOwned);
    const completionPercent =
      totalRequired > 0 ? Math.round((totalOwned / totalRequired) * 100) : leaderOwned ? 100 : 0;

    return {
      leaderOwned,
      leaderImageUrl,
      leaderDisplayName,
      totalRequired,
      totalOwned,
      totalMissing,
      completionPercent,
      rows,
    };
  };

  const filteredDecks = useMemo(() => {
    return decks
      .filter((d) => (tierFilter === 'All' ? true : d.tier === tierFilter))
      .sort((a, b) => {
        const tierOrder: Record<string, number> = { S: 0, A: 1, B: 2, Rogue: 3 };
        const diff = (tierOrder[a.tier] ?? 9) - (tierOrder[b.tier] ?? 9);
        if (diff !== 0) return diff;
        return a.deckName.localeCompare(b.deckName);
      });
  }, [decks, tierFilter]);

  const activeDeck = useMemo(() => {
    if (filteredDecks.length === 0) return null;
    if (selectedDeckId) {
      const found = filteredDecks.find((d) => d.id === selectedDeckId);
      if (found) return found;
    }
    return filteredDecks[0];
  }, [filteredDecks, selectedDeckId]);

  const activeReport = useMemo(
    () => (activeDeck ? computeOwnership(activeDeck) : null),
    [activeDeck, ownedIndex],
  );

  const visibleRows = useMemo(() => {
    if (!activeReport) return [];
    if (cardFilter === 'missing') return activeReport.rows.filter((r) => r.missing > 0);
    if (cardFilter === 'owned') return activeReport.rows.filter((r) => r.missing === 0);
    return activeReport.rows;
  }, [activeReport, cardFilter]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    }
  };

  const buildOptcgSimText = (deck: SavedDeck): string => {
    const lines = [`1x${normalizeCardCode(deck.leaderCode)}`];
    for (const c of deck.cards) {
      lines.push(`${c.quantity}x${normalizeCardCode(c.cardCode)}`);
    }
    return lines.join('\n');
  };

  const buildMissingListText = (deck: SavedDeck, report: DeckOwnershipReport): string => {
    const lines: string[] = [];
    if (!report.leaderOwned) {
      lines.push(`1x ${deck.leaderCode} ${report.leaderDisplayName} (Leader)`);
    }
    for (const row of report.rows) {
      if (row.missing > 0) {
        lines.push(`${row.missing}x ${row.cardCode} ${row.cardName}`);
      }
    }
    return lines.length > 0 ? lines.join('\n') : 'All cards in this deck are already owned!';
  };

  const downloadDeckFile = (deck: SavedDeck, report: DeckOwnershipReport) => {
    const content = [
      `# ${deck.deckName}`,
      `Leader: ${deck.leaderCode} ${report.leaderDisplayName} (${deck.colors})`,
      `Tier: ${deck.tier} | Format: ${deck.formatTag} | Tournament: ${deck.tournament} (${deck.placement})`,
      `Win Rate: ${deck.winRatePercent}% | Meta Share: ${deck.metaSharePercent}%`,
      `Ownership: ${report.totalOwned}/${report.totalRequired} copies owned (${report.totalMissing} needed)`,
      '',
      '--- OPTCGSim Format ---',
      buildOptcgSimText(deck),
      '',
      '--- Missing Cards ---',
      buildMissingListText(deck, report),
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${deck.leaderCode}_${deck.deckName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Saved Decks
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Compare saved decklists against your live collection with instant card previews.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateDeck}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Deck</span>
        </button>
      </div>

      {/* Tier filter bar */}
      {decks.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {(['All', ...DECK_TIERS] as const).map((tier) => {
            const active = tierFilter === tier;
            return (
              <button
                key={tier}
                type="button"
                onClick={() => setTierFilter(tier)}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {tier === 'All' ? `All Decks (${decks.length})` : `Tier ${tier}`}
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="h-28 rounded-2xl bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 animate-pulse"
              />
            ))}
          </div>
          <div className="lg:col-span-7 h-96 rounded-2xl bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 animate-pulse" />
        </div>
      ) : decks.length === 0 ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-12 text-center space-y-4">
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            No saved decks yet
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Create your first decklist, paste an OPTCGSim export, or save a winning list from the
            Tournaments tab.
          </p>
          <button
            type="button"
            onClick={onCreateDeck}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            Create First Deck
          </button>
        </div>
      ) : filteredDecks.length === 0 ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No saved decks in Tier {tierFilter}.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left column: deck list */}
          <div className="lg:col-span-5 space-y-3">
            {filteredDecks.map((deck) => {
              const report = computeOwnership(deck);
              const isSelected = activeDeck?.id === deck.id;
              return (
                <button
                  key={deck.id}
                  type="button"
                  onClick={() => setSelectedDeckId(deck.id)}
                  className={`w-full text-left flex gap-3.5 p-3.5 rounded-2xl border transition-colors ${
                    isSelected
                      ? 'bg-white dark:bg-[#131A29] border-[#C81E2B] ring-1 ring-[#C81E2B]/25'
                      : 'bg-white dark:bg-[#131A29] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="w-16 shrink-0">
                    <CardArtwork
                      imageUrl={report.leaderImageUrl}
                      cardCode={deck.leaderCode}
                      cardName={report.leaderDisplayName}
                      color={deck.colors}
                      rarity="L"
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        Tier {deck.tier} · {deck.formatTag}
                      </span>
                      <span className="font-mono tabular-nums">
                        {report.completionPercent}% owned
                      </span>
                    </div>

                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                      {deck.deckName}
                    </h3>

                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {deck.leaderCode} · {report.leaderDisplayName} · {deck.colors}
                    </div>

                    <div className="pt-1 space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            report.totalMissing === 0 ? 'bg-emerald-600' : 'bg-[#C81E2B]'
                          }`}
                          style={{ width: `${report.completionPercent}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>
                          {report.totalOwned}/{report.totalRequired} owned
                        </span>
                        <span
                          className={
                            report.totalMissing === 0
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-amber-700 dark:text-amber-400 font-medium'
                          }
                        >
                          {report.totalMissing === 0
                            ? 'Complete'
                            : `Need ${report.totalMissing}`}
                        </span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right column: active deck breakdown with card thumbnails */}
          {activeDeck && activeReport && (
            <section className="lg:col-span-7 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      Tier {activeDeck.tier} · {activeDeck.formatTag} · {activeDeck.placement}
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">
                      {activeDeck.deckName}
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {activeDeck.tournament}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCoachDeck(activeDeck)}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <MessageSquareText className="w-3.5 h-3.5" />
                      <span>Coach Deck</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditDeck(activeDeck)}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                  </div>
                </div>

                {/* Key deck metrics */}
                <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Win Rate</div>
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
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Deck Cards</div>
                    <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                      {activeReport.totalOwned}/{activeReport.totalRequired}
                    </div>
                  </div>
                </div>

                {activeDeck.strategy && (
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800">
                    {activeDeck.strategy}
                  </p>
                )}

                {/* Export / Copy action bar */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => copyText('sim', buildOptcgSimText(activeDeck))}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {copiedKey === 'sim' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'sim' ? 'Copied OPTCGSim' : 'Copy OPTCGSim'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      copyText('missing', buildMissingListText(activeDeck, activeReport))
                    }
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {copiedKey === 'missing' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'missing' ? 'Copied Missing' : 'Copy Missing'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadDeckFile(activeDeck, activeReport)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export .txt</span>
                  </button>
                </div>
              </div>

              {/* Leader row with small card thumbnail */}
              <div className="px-5 py-3 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewCard({
                        cardCode: activeDeck.leaderCode,
                        cardName: activeReport.leaderDisplayName,
                        required: 1,
                        owned: ownedIndex.qtyMap.get(normalizeCardCode(activeDeck.leaderCode)) ?? 0,
                        missing: activeReport.leaderOwned ? 0 : 1,
                        imageUrl: activeReport.leaderImageUrl,
                        color: activeDeck.colors,
                        cardType: 'Leader',
                        rarity: 'L',
                      })
                    }
                    aria-label={`Preview ${activeReport.leaderDisplayName}`}
                    className="w-11 shrink-0 rounded-lg overflow-hidden hover:opacity-90 transition-opacity focus-visible:ring-2 focus-visible:ring-[#C81E2B]"
                  >
                    <CardArtwork
                      imageUrl={activeReport.leaderImageUrl}
                      cardCode={activeDeck.leaderCode}
                      cardName={activeReport.leaderDisplayName}
                      color={activeDeck.colors}
                      rarity="L"
                      className="rounded-lg"
                    />
                  </button>

                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Leader · {activeDeck.colors}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      <span className="font-mono mr-2">{activeDeck.leaderCode}</span>
                      {activeReport.leaderDisplayName}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeReport.leaderOwned ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                      Owned
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onQuickLookupCode(activeDeck.leaderCode)}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-amber-100 dark:hover:bg-amber-950/70"
                    >
                      <CircleAlert className="w-3.5 h-3.5" />
                      <span>Need 1 · Lookup</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Filter tabs for deck cards */}
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
                  {(
                    [
                      ['all', `All (${activeReport.rows.length})`],
                      [
                        'missing',
                        `Missing (${activeReport.rows.filter((r) => r.missing > 0).length})`,
                      ],
                      [
                        'owned',
                        `Owned (${activeReport.rows.filter((r) => r.missing === 0).length})`,
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setCardFilter(key)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        cardFilter === key
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="hidden sm:inline text-[11px] text-slate-400">
                  Tap any card image to zoom
                </span>
              </div>

              {/* Card rows WITH small card thumbnails */}
              {visibleRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  {cardFilter === 'missing'
                    ? 'You own every card required in this decklist.'
                    : 'No card entries in this view.'}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {visibleRows.map((row, idx) => (
                    <div
                      key={`${row.cardCode}-${idx}`}
                      className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-900/30 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setPreviewCard(row)}
                          aria-label={`Zoom ${row.cardName} (${row.cardCode})`}
                          className="w-10 sm:w-11 shrink-0 rounded-lg overflow-hidden hover:opacity-90 active:scale-95 transition-all focus-visible:ring-2 focus-visible:ring-[#C81E2B]"
                        >
                          <CardArtwork
                            imageUrl={row.imageUrl}
                            cardCode={row.cardCode}
                            cardName={row.cardName}
                            color={row.color}
                            rarity={row.rarity}
                            className="rounded-lg"
                          />
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs">
                            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {row.required}x
                            </span>
                            <span className="font-mono text-slate-600 dark:text-slate-300">
                              {row.cardCode}
                            </span>
                            {row.cardType && (
                              <span className="text-slate-400 truncate">· {row.cardType}</span>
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
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>
                              Own {row.owned}/{row.required}
                            </span>
                          </span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                              <CircleAlert className="w-4 h-4 shrink-0" />
                              <span className="hidden sm:inline">
                                Own {row.owned}/{row.required} ·{' '}
                              </span>
                              <span>Need {row.missing}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => onQuickLookupCode(row.cardCode)}
                              aria-label={`Look up ${row.cardCode}`}
                              title={`Look up ${row.cardCode}`}
                              className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Search className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Card Thumbnail Zoom Lightbox */}
      {previewCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Card preview for ${previewCard.cardName}`}
          onClick={() => setPreviewCard(null)}
        >
          <div
            className="w-full max-w-xs bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {previewCard.cardCode}
                  {previewCard.cardType ? ` · ${previewCard.cardType}` : ''}
                </div>
                <div className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                  {previewCard.cardName}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                aria-label="Close card preview"
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <CardArtwork
              imageUrl={previewCard.imageUrl}
              cardCode={previewCard.cardCode}
              cardName={previewCard.cardName}
              color={previewCard.color}
              rarity={previewCard.rarity}
            />

            <div className="flex items-center justify-between text-xs font-mono tabular-nums pt-1">
              <span className="text-slate-600 dark:text-slate-300">
                Deck needs {previewCard.required}x · Owned {previewCard.owned}x
              </span>
              {previewCard.missing > 0 ? (
                <span className="text-amber-700 dark:text-amber-400 font-semibold">
                  Need {previewCard.missing}
                </span>
              ) : (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  Complete
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                const code = previewCard.cardCode;
                setPreviewCard(null);
                onQuickLookupCode(code);
              }}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <Search className="w-4 h-4" />
              <span>Look Up Price & Printings</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
