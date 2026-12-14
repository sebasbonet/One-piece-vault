import React, { useEffect, useState } from 'react';
import { Loader2, Minus, Plus, Search, Trash2, X } from 'lucide-react';
import {
  DECK_TIERS,
  type DeckCardEntry,
  type DeckTier,
  type OptcgLookupCard,
  type SavedDeck,
  type SavedDeckInput,
  type VaultCard,
} from '../types';
import {
  getOptcgFallbackImageUrl,
  lookupOptcgCardByCode,
  searchOptcgApi,
} from '../services/optcgService';
import { buildLeaderSuggestions } from '../utils/deckResultsStore';
import { deriveSetCodeFromCardCode, normalizeCardCode, validateDeckInput } from '../utils/validators';
import { CardArtwork } from './CardArtwork';

interface DeckFormSheetProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialValue: SavedDeckInput;
  ownedCards?: VaultCard[];
  existingDeck?: SavedDeck | null;
  onClose: () => void;
  onSubmit: (input: SavedDeckInput) => Promise<void>;
  onDelete?: (deck: SavedDeck) => Promise<void>;
}

export function DeckFormSheet({
  open,
  mode,
  initialValue,
  ownedCards = [],
  existingDeck,
  onClose,
  onSubmit,
  onDelete,
}: DeckFormSheetProps) {
  const [form, setForm] = useState<SavedDeckInput>(initialValue);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Leader reference auto-pull state
  const [pullingLeader, setPullingLeader] = useState(false);
  const [leaderPullStatus, setLeaderPullStatus] = useState<string | null>(null);
  const [leaderPreviewImage, setLeaderPreviewImage] = useState<string | null>(null);
  const [manualLeaderOpen, setManualLeaderOpen] = useState(false);

  // Quick card lookup inside deck editor
  const [cardSearch, setCardSearch] = useState('');
  const [searchingCards, setSearchingCards] = useState(false);
  const [lookupResults, setLookupResults] = useState<OptcgLookupCard[]>([]);
  const [importText, setImportText] = useState('');
  const [showBulkImport, setShowBulkImport] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(initialValue);
      setErrorText(null);
      setConfirmDelete(false);
      setPullingLeader(false);
      setLeaderPullStatus(null);
      setLeaderPreviewImage(
        initialValue.leaderCode ? getOptcgFallbackImageUrl(initialValue.leaderCode) : null,
      );
      setManualLeaderOpen(false);
      setCardSearch('');
      setLookupResults([]);
      setImportText('');
      setShowBulkImport(false);
    }
  }, [open, initialValue]);

  if (!open) return null;

  const updateField = <K extends keyof SavedDeckInput>(key: K, value: SavedDeckInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handlePullLeaderInfo = async (rawCode?: string) => {
    const normalized = normalizeCardCode(rawCode ?? form.leaderCode);
    if (!normalized || pullingLeader) return;
    setPullingLeader(true);
    setLeaderPullStatus(null);

    try {
      // 1. Check user's owned binder first (works for newest sets like OP18 too)
      const ownedMatch =
        ownedCards.find(
          (c) => normalizeCardCode(c.cardCode) === normalized && c.cardType === 'Leader',
        ) ?? ownedCards.find((c) => normalizeCardCode(c.cardCode) === normalized);

      // 2. Query OPTCG API for official name, colors, set, and artwork
      const apiHit = await lookupOptcgCardByCode(normalized, { preferLeader: true });

      // 3. Fallback to known meta/tournament leaders
      const knownMatch = buildLeaderSuggestions(ownedCards, []).find(
        (s) => normalizeCardCode(s.code) === normalized,
      );

      const resolvedName =
        apiHit?.cardName || ownedMatch?.cardName || knownMatch?.name || '';
      const resolvedColors =
        apiHit?.color || ownedMatch?.color || knownMatch?.color || '';
      const resolvedImg =
        apiHit?.imageUrl ||
        ownedMatch?.imageUrl ||
        getOptcgFallbackImageUrl(normalized);
      const derivedFormat =
        apiHit?.setCode || ownedMatch?.setCode || deriveSetCodeFromCardCode(normalized);

      if (resolvedName) {
        setForm((prev) => ({
          ...prev,
          leaderCode: normalized,
          leaderName: resolvedName.slice(0, 100),
          colors: (resolvedColors || prev.colors || 'Red').slice(0, 40),
          formatTag: prev.formatTag.trim() ? prev.formatTag : derivedFormat.slice(0, 40),
        }));
        setLeaderPreviewImage(resolvedImg);
        setLeaderPullStatus(
          `Pulled ${resolvedName}${resolvedColors ? ` · ${resolvedColors}` : ''}`,
        );
        setManualLeaderOpen(false);
      } else {
        setForm((prev) => ({ ...prev, leaderCode: normalized }));
        setLeaderPreviewImage(resolvedImg);
        setLeaderPullStatus(
          `No catalog match for ${normalized} — enter leader name & colors below.`,
        );
        setManualLeaderOpen(true);
      }
    } finally {
      setPullingLeader(false);
    }
  };

  const totalCardCopies = form.cards.reduce((sum, c) => sum + c.quantity, 0);

  const handleCardSearch = async () => {
    const q = cardSearch.trim();
    if (!q) return;
    setSearchingCards(true);
    try {
      const data = await searchOptcgApi(q);
      // Keep distinct cardCodes for deckbuilding clarity (prefer base printing)
      const seen = new Set<string>();
      const unique: OptcgLookupCard[] = [];
      for (const item of data.results) {
        if (!seen.has(item.cardCode)) {
          seen.add(item.cardCode);
          unique.push(item);
        }
      }
      setLookupResults(unique.slice(0, 12));
    } catch {
      setLookupResults([]);
    } finally {
      setSearchingCards(false);
    }
  };

  const addLookupCardToDeck = (card: OptcgLookupCard) => {
    if (card.cardType === 'Leader') {
      setForm((prev) => ({
        ...prev,
        leaderCode: card.cardCode,
        leaderName: card.cardName,
        colors: card.color,
      }));
      return;
    }

    setForm((prev) => {
      const idx = prev.cards.findIndex(
        (c) => normalizeCardCode(c.cardCode) === normalizeCardCode(card.cardCode),
      );
      if (idx >= 0) {
        const next = [...prev.cards];
        next[idx] = { ...next[idx], quantity: Math.min(4, next[idx].quantity + 1) };
        return { ...prev, cards: next };
      }
      if (prev.cards.length >= 60) {
        setErrorText('Maximum of 60 distinct card entries reached.');
        return prev;
      }
      const newEntry: DeckCardEntry = {
        cardCode: card.cardCode,
        cardName: card.cardName,
        quantity: 4,
        cardType: card.cardType,
        cost: card.costOrLife,
        color: card.color,
        imageUrl: card.imageUrl,
      };
      return { ...prev, cards: [...prev.cards, newEntry] };
    });
  };

  const stepDeckCard = (index: number, delta: number) => {
    setForm((prev) => {
      const next = [...prev.cards];
      const current = next[index];
      if (!current) return prev;
      const updatedQty = current.quantity + delta;
      if (updatedQty < 1) {
        next.splice(index, 1);
      } else {
        next[index] = { ...current, quantity: Math.min(50, updatedQty) };
      }
      return { ...prev, cards: next };
    });
  };

  const handleBulkImport = () => {
    const lines = importText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const parsed: DeckCardEntry[] = [];
    for (const line of lines) {
      // Support "4xOP09-093", "4 OP09-093 Marshall.D.Teach", "1x OP09-081"
      const m = line.match(/^(\d{1,2})\s*[xX]?\s*([A-Za-z]{1,3}\d{0,2}-?\d{1,3})(?:\s+(.*))?$/);
      if (!m) continue;
      const qty = Math.max(1, Math.min(50, parseInt(m[1], 10) || 1));
      const code = normalizeCardCode(m[2]);
      const name = (m[3] || code).trim().slice(0, 120);
      parsed.push({ cardCode: code, cardName: name, quantity: qty });
    }

    if (parsed.length === 0) {
      setErrorText('Could not parse lines. Use formats like "4xOP09-093" or "4 OP09-093 Name".');
      return;
    }

    setForm((prev) => {
      const merged = [...prev.cards];
      for (const entry of parsed) {
        const existingIdx = merged.findIndex(
          (c) => normalizeCardCode(c.cardCode) === normalizeCardCode(entry.cardCode),
        );
        if (existingIdx >= 0) {
          merged[existingIdx] = { ...merged[existingIdx], quantity: entry.quantity };
        } else if (merged.length < 60) {
          merged.push(entry);
        }
      }
      return { ...prev, cards: merged };
    });
    setImportText('');
    setShowBulkImport(false);
    setErrorText(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);

    const check = validateDeckInput(form);
    if (!check.valid) {
      setErrorText(check.errors.join(' '));
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(check.sanitized);
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to save deck to Firestore.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClick = async () => {
    if (!existingDeck || !onDelete) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSubmitting(true);
    try {
      await onDelete(existingDeck);
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to delete deck.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? 'Create saved deck' : 'Edit saved deck'}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[92dvh] flex flex-col bg-white dark:bg-[#131A29] rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {mode === 'create' ? 'New Saved Deck' : 'Edit Saved Deck'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All 15 required metadata fields sync directly with your Android app.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {errorText && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
            >
              {errorText}
            </div>
          )}

          {/* Core deck metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Deck Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.deckName}
                onChange={(e) => updateField('deckName', e.target.value)}
                placeholder="Blackbeard Control"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
            </div>

            {/* Leader Reference Number auto-pull block */}
            <div className="sm:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-12 shrink-0">
                  <CardArtwork
                    imageUrl={
                      leaderPreviewImage ||
                      (form.leaderCode ? getOptcgFallbackImageUrl(form.leaderCode) : null)
                    }
                    cardCode={form.leaderCode || 'LEADER'}
                    cardName={form.leaderName || 'Leader'}
                    color={form.colors || 'Red'}
                    rarity="L"
                    className="rounded-lg"
                  />
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Leader Reference Number *
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      maxLength={24}
                      value={form.leaderCode}
                      onChange={(e) => {
                        updateField('leaderCode', e.target.value);
                        setLeaderPullStatus(null);
                      }}
                      onBlur={() => {
                        const normalized = normalizeCardCode(form.leaderCode);
                        if (normalized && normalized !== form.leaderCode) {
                          updateField('leaderCode', normalized);
                        }
                        if (normalized && !form.leaderName.trim()) {
                          handlePullLeaderInfo(normalized);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handlePullLeaderInfo();
                        }
                      }}
                      placeholder="e.g. OP18-022, OP09-081"
                      className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                    />
                    <button
                      type="button"
                      disabled={pullingLeader || !form.leaderCode.trim()}
                      onClick={() => handlePullLeaderInfo()}
                      className="min-h-[42px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      {pullingLeader ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Search className="w-3.5 h-3.5" />
                      )}
                      <span>{pullingLeader ? 'Pulling...' : 'Pull Info'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {form.leaderName ? (
                      <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                        {form.leaderName}
                        <span className="text-slate-400 font-normal"> · {form.colors}</span>
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">
                        {leaderPullStatus || 'Enter a leader ref number and tap Pull Info to auto-fill.'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setManualLeaderOpen((v) => !v)}
                      className="text-[11px] font-medium text-[#C81E2B] hover:underline whitespace-nowrap"
                    >
                      {manualLeaderOpen ? 'Hide manual fields' : 'Edit manually'}
                    </button>
                  </div>

                  {leaderPullStatus && form.leaderName && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {leaderPullStatus}
                    </div>
                  )}
                </div>
              </div>

              {(manualLeaderOpen || !form.leaderName) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Leader Name *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={form.leaderName}
                      onChange={(e) => updateField('leaderName', e.target.value)}
                      placeholder="Auto-filled from reference number"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Colors *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={40}
                      value={form.colors}
                      onChange={(e) => updateField('colors', e.target.value)}
                      placeholder="Auto-filled (e.g. Green, Red/Black)"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Tier *
              </label>
              <select
                value={form.tier}
                onChange={(e) => updateField('tier', e.target.value as DeckTier)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
              >
                {DECK_TIERS.map((tier) => (
                  <option key={tier} value={tier}>
                    Tier {tier}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Format Tag *
              </label>
              <input
                type="text"
                required
                maxLength={40}
                value={form.formatTag}
                onChange={(e) => updateField('formatTag', e.target.value)}
                placeholder="OP-09"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Placement *
              </label>
              <input
                type="text"
                required
                maxLength={60}
                value={form.placement}
                onChange={(e) => updateField('placement', e.target.value)}
                placeholder="1st Place"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Tournament / Source *
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={form.tournament}
                onChange={(e) => updateField('tournament', e.target.value)}
                placeholder="Regional Championship / Locals"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Win Rate % (0–100)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.1"
                required
                value={form.winRatePercent}
                onChange={(e) =>
                  updateField('winRatePercent', Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Meta Share % (0–100)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.1"
                required
                value={form.metaSharePercent}
                onChange={(e) =>
                  updateField(
                    'metaSharePercent',
                    Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                  )
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Strategy Notes (max 600 chars)
              </label>
              <textarea
                rows={2}
                maxLength={600}
                value={form.strategy}
                onChange={(e) => updateField('strategy', e.target.value)}
                placeholder="Key mulligan targets, curve priorities, and endgame win conditions..."
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Decklist cards builder */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Decklist Cards
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {totalCardCopies} total copies · {form.cards.length} / 60 entries
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkImport((v) => !v)}
                className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {showBulkImport ? 'Close Paste Import' : 'Paste OPTCGSim List'}
              </button>
            </div>

            {showBulkImport && (
              <div className="space-y-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <textarea
                  rows={4}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder={'4xOP09-093\n4xOP09-086\n4 OP09-090 Doc Q'}
                  className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleBulkImport}
                  className="min-h-[40px] px-4 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold"
                >
                  Import Lines
                </button>
              </div>
            )}

            {/* Quick OPTCG API card search to add to deck */}
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={cardSearch}
                  onChange={(e) => setCardSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCardSearch();
                    }
                  }}
                  placeholder="Search OPTCG card code or name to add to deck or set leader..."
                  className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="button"
                disabled={searchingCards || !cardSearch.trim()}
                onClick={handleCardSearch}
                className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                {searchingCards ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Find'}
              </button>
            </div>

            {lookupResults.length > 0 && (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/60 dark:bg-slate-900/50">
                {lookupResults.map((c) => (
                  <div
                    key={`${c.cardCode}-${c.cardImageId}`}
                    className="flex items-center justify-between gap-2.5 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CardArtwork
                        imageUrl={c.imageUrl ?? getOptcgFallbackImageUrl(c.cardCode)}
                        cardCode={c.cardCode}
                        cardName={c.cardName}
                        color={c.color}
                        rarity={c.rarity}
                        className="w-9 shrink-0 rounded-md"
                      />
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                          {c.cardCode}
                        </div>
                        <div className="text-slate-700 dark:text-slate-300 truncate">
                          {c.cardName}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {c.cardType} · {c.color}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => addLookupCardToDeck(c)}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#C81E2B] hover:bg-[#A81622] text-white font-semibold whitespace-nowrap shrink-0"
                    >
                      {c.cardType === 'Leader' ? 'Set Leader' : '+ Add'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Current deck card entries */}
            {form.cards.length > 0 ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {form.cards.map((entry, idx) => (
                  <div
                    key={`${entry.cardCode}-${idx}`}
                    className="flex items-center justify-between gap-2.5 px-3 py-2 bg-white dark:bg-slate-900/40"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CardArtwork
                        imageUrl={entry.imageUrl ?? getOptcgFallbackImageUrl(entry.cardCode)}
                        cardCode={entry.cardCode}
                        cardName={entry.cardName}
                        color={entry.color || form.colors}
                        className="w-9 shrink-0 rounded-md"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white">
                          {entry.cardCode}
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                          {entry.cardName}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => stepDeckCard(idx, -1)}
                        aria-label={`Remove one copy of ${entry.cardCode}`}
                        className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="min-w-[28px] text-center font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
                        {entry.quantity}x
                      </span>
                      <button
                        type="button"
                        onClick={() => stepDeckCard(idx, 1)}
                        aria-label={`Add one copy of ${entry.cardCode}`}
                        className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No cards added yet. Use the card finder above or paste an OPTCGSim list.
              </p>
            )}
          </div>

          <div className="pt-3 pb-safe border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            {mode === 'edit' && existingDeck && onDelete ? (
              <button
                type="button"
                disabled={submitting}
                onClick={handleDeleteClick}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  confirmDelete
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                <span>{confirmDelete ? 'Confirm Delete' : 'Delete Deck'}</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {submitting ? 'Saving...' : mode === 'create' ? 'Save Deck' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
