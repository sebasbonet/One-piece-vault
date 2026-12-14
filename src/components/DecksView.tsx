import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Copy,
  CopyPlus,
  Download,
  Loader2,
  MessageSquareText,
  Minus,
  Pencil,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Store,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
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
import {
  buildLeaderSuggestions,
  computeDeckWinRatio,
  computeMatchupBreakdown,
  loadUserDeckResults,
  saveUserDeckResults,
  type DeckTournamentSession,
  type UserDeckResultsMap,
} from '../utils/deckResultsStore';
import { normalizeCardCode, validateDeckInput } from '../utils/validators';
import { CardArtwork } from './CardArtwork';
import { DeckResultsSheet } from './DeckResultsSheet';

export interface QuickVaultAddRequest {
  cardCode: string;
  cardName?: string;
  color?: string;
  cardType?: string;
  imageUrl?: string | null;
  suggestedQuantity?: number;
  lookupCard?: OptcgLookupCard | null;
}

interface DecksViewProps {
  userId: string;
  decks: SavedDeck[];
  ownedCards: VaultCard[];
  loading: boolean;
  onCreateDeck: () => void;
  onUpdateDeck: (deckId: string, input: SavedDeckInput) => Promise<void>;
  onDuplicateDeck: (deck: SavedDeck) => Promise<string | null>;
  onDeleteDeck: (deck: SavedDeck) => Promise<void>;
  onQuickLookupCode: (cardCode: string) => void;
  onAddCardToVault: (req: QuickVaultAddRequest) => Promise<void>;
  onCoachDeck: (deck: SavedDeck) => void;
}

interface DeckCardRow {
  entryIndex: number;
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

function deckToInput(deck: SavedDeck): SavedDeckInput {
  return {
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
    cards: deck.cards.map((c) => ({ ...c })),
  };
}

export function DecksView({
  userId,
  decks,
  ownedCards,
  loading,
  onCreateDeck,
  onUpdateDeck,
  onDuplicateDeck,
  onDeleteDeck,
  onQuickLookupCode,
  onAddCardToVault,
  onCoachDeck,
}: DecksViewProps) {
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<string>('All');
  const [cardFilter, setCardFilter] = useState<'all' | 'missing' | 'owned'>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [previewCard, setPreviewCard] = useState<DeckCardRow | null>(null);

  // Inline dynamic draft state for the currently selected deck
  const [draft, setDraft] = useState<SavedDeckInput | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedIndicator, setSavedIndicator] = useState(false);

  // Inline panels (no popup needed!)
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [addCardsOpen, setAddCardsOpen] = useState(false);
  const [addSource, setAddSource] = useState<'optcg' | 'binder' | 'paste'>('optcg');
  const [cardQuery, setCardQuery] = useState('');
  const [searchingOptcg, setSearchingOptcg] = useState(false);
  const [optcgResults, setOptcgResults] = useState<OptcgLookupCard[]>([]);
  const [pasteText, setPasteText] = useState('');

  // Leader reference auto-pull state (inline leader bar & details panel)
  const [leaderEditorOpen, setLeaderEditorOpen] = useState(false);
  const [leaderRefInput, setLeaderRefInput] = useState('');
  const [pullingLeader, setPullingLeader] = useState(false);
  const [leaderPullStatus, setLeaderPullStatus] = useState<string | null>(null);
  const [manualLeaderFieldsOpen, setManualLeaderFieldsOpen] = useState(false);
  const [pulledLeaderImages, setPulledLeaderImages] = useState<Record<string, string | null>>({});

  // Quick Add-to-Vault loading state by cardCode
  const [addingToVaultCode, setAddingToVaultCode] = useState<string | null>(null);

  // Personal win ratio & tournament match results log (per deck)
  const [resultsMap, setResultsMap] = useState<UserDeckResultsMap>(() =>
    loadUserDeckResults(userId),
  );
  const [resultsPanelOpen, setResultsPanelOpen] = useState(false);
  const [resultsSheetOpen, setResultsSheetOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<DeckTournamentSession | null>(null);

  // Duplicate & delete controls
  const [duplicating, setDuplicating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const debounceTimerRef = useRef<number | null>(null);
  const loadedDeckIdRef = useRef<string | null>(null);

  useEffect(() => {
    setResultsMap(loadUserDeckResults(userId));
  }, [userId]);

  // Live index of owned copies, names, metadata, and artwork by normalized cardCode
  const ownedIndex = useMemo(() => {
    const qtyMap = new Map<string, number>();
    const metaMap = new Map<
      string,
      { cardName: string; imageUrl: string | null; color: string; cardType: string; rarity: string; cost: number }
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
          cost: c.costOrLife ?? existing?.cost ?? 0,
        });
      }
    }
    return { qtyMap, metaMap };
  }, [ownedCards]);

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

  // Sync draft when switching decks or when remote Firestore updates arrive while not dirty
  useEffect(() => {
    if (!activeDeck) {
      setDraft(null);
      setDirty(false);
      loadedDeckIdRef.current = null;
      return;
    }
    const switched = loadedDeckIdRef.current !== activeDeck.id;
    if (switched) {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      loadedDeckIdRef.current = activeDeck.id;
      setDraft(deckToInput(activeDeck));
      setDirty(false);
      setSaveError(null);
      setConfirmDelete(false);
      setSavedIndicator(false);
      setLeaderEditorOpen(false);
      setLeaderRefInput(activeDeck.leaderCode);
      setLeaderPullStatus(null);
      setManualLeaderFieldsOpen(false);
    } else if (!dirty && !saving) {
      setDraft(deckToInput(activeDeck));
    }
  }, [activeDeck, dirty, saving]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const persistDraft = async (deckId: string, nextInput: SavedDeckInput) => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const check = validateDeckInput(nextInput);
    if (!check.valid) {
      setSaveError(check.errors.join(' '));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await onUpdateDeck(deckId, check.sanitized);
      setDirty(false);
      setSavedIndicator(true);
      window.setTimeout(() => setSavedIndicator(false), 1800);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save deck changes.');
    } finally {
      setSaving(false);
    }
  };

  // Schedule a 1.2s debounced Firestore write for smooth dynamic card edits
  const scheduleAutoSave = (deckId: string, nextInput: SavedDeckInput) => {
    setDirty(true);
    setSaveError(null);
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      persistDraft(deckId, nextInput);
    }, 1200);
  };

  const updateMetaField = <K extends keyof SavedDeckInput>(key: K, value: SavedDeckInput[K]) => {
    if (!draft) return;
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setDirty(true);
    setSaveError(null);
  };

  const handlePullLeaderByRef = async (rawCode: string, autoSave = true) => {
    if (!draft || !activeDeck || pullingLeader) return;
    const normalized = normalizeCardCode(rawCode);
    if (!normalized) return;

    setPullingLeader(true);
    setLeaderPullStatus(null);

    try {
      // 1. Check user's owned binder (covers brand-new sets like OP18 too)
      const ownedMeta = ownedIndex.metaMap.get(normalized);

      // 2. Query OPTCG API for official leader name, colors, and artwork
      const apiHit = await lookupOptcgCardByCode(normalized, { preferLeader: true });

      // 3. Fallback to known meta/tournament leader suggestions
      const knownMatch = leaderSuggestions.find(
        (s) => normalizeCardCode(s.code) === normalized,
      );

      const resolvedName =
        apiHit?.cardName || ownedMeta?.cardName || knownMatch?.name || '';
      const resolvedColors =
        apiHit?.color || ownedMeta?.color || knownMatch?.color || '';
      const resolvedImg =
        apiHit?.imageUrl || ownedMeta?.imageUrl || getOptcgFallbackImageUrl(normalized);

      if (resolvedImg) {
        setPulledLeaderImages((prev) => ({ ...prev, [normalized]: resolvedImg }));
      }

      if (resolvedName) {
        const nextDraft: SavedDeckInput = {
          ...draft,
          leaderCode: normalized,
          leaderName: resolvedName.slice(0, 100),
          colors: (resolvedColors || draft.colors || 'Red').slice(0, 40),
        };
        setDraft(nextDraft);
        setLeaderRefInput(normalized);
        setLeaderPullStatus(
          `Pulled ${resolvedName}${resolvedColors ? ` · ${resolvedColors}` : ''}`,
        );
        setManualLeaderFieldsOpen(false);
        if (autoSave) {
          scheduleAutoSave(activeDeck.id, nextDraft);
        } else {
          setDirty(true);
        }
      } else {
        const nextDraft: SavedDeckInput = {
          ...draft,
          leaderCode: normalized,
        };
        setDraft(nextDraft);
        setLeaderRefInput(normalized);
        setLeaderPullStatus(
          `No catalog match for ${normalized} — edit leader name & colors below.`,
        );
        setManualLeaderFieldsOpen(true);
        setDirty(true);
      }
    } finally {
      setPullingLeader(false);
    }
  };

  const handleQuickAddToVault = async (req: QuickVaultAddRequest) => {
    const code = normalizeCardCode(req.cardCode);
    if (!code || addingToVaultCode) return;
    setAddingToVaultCode(code);
    try {
      await onAddCardToVault({ ...req, cardCode: code });
    } finally {
      setAddingToVaultCode(null);
    }
  };

  const stepCardQuantity = (entryIndex: number, delta: number) => {
    if (!draft || !activeDeck) return;
    const nextCards = [...draft.cards];
    const current = nextCards[entryIndex];
    if (!current) return;

    const nextQty = current.quantity + delta;
    if (nextQty < 1) {
      nextCards.splice(entryIndex, 1);
    } else {
      nextCards[entryIndex] = { ...current, quantity: Math.min(50, nextQty) };
    }

    const nextDraft = { ...draft, cards: nextCards };
    setDraft(nextDraft);
    scheduleAutoSave(activeDeck.id, nextDraft);
  };

  const addOrSetCardInDraft = (card: {
    cardCode: string;
    cardName: string;
    cardType?: string;
    cost?: number;
    color?: string;
    imageUrl?: string | null;
  }) => {
    if (!draft || !activeDeck) return;
    const normalized = normalizeCardCode(card.cardCode);

    if (card.cardType === 'Leader') {
      const nextDraft: SavedDeckInput = {
        ...draft,
        leaderCode: normalized,
        leaderName: card.cardName.slice(0, 100),
        colors: (card.color || draft.colors).slice(0, 40),
      };
      setDraft(nextDraft);
      scheduleAutoSave(activeDeck.id, nextDraft);
      return;
    }

    const nextCards = [...draft.cards];
    const existingIdx = nextCards.findIndex(
      (c) => normalizeCardCode(c.cardCode) === normalized,
    );
    if (existingIdx >= 0) {
      nextCards[existingIdx] = {
        ...nextCards[existingIdx],
        quantity: Math.min(50, nextCards[existingIdx].quantity + 1),
        imageUrl: nextCards[existingIdx].imageUrl || card.imageUrl || null,
      };
    } else {
      if (nextCards.length >= 60) {
        setSaveError('Maximum of 60 distinct card entries per deck reached.');
        return;
      }
      const newEntry: DeckCardEntry = {
        cardCode: normalized,
        cardName: card.cardName.slice(0, 120),
        quantity: 1,
        cardType: card.cardType,
        cost: card.cost,
        color: card.color,
        imageUrl: card.imageUrl ?? getOptcgFallbackImageUrl(normalized),
      };
      nextCards.push(newEntry);
    }

    const nextDraft = { ...draft, cards: nextCards };
    setDraft(nextDraft);
    scheduleAutoSave(activeDeck.id, nextDraft);
  };

  const handleSearchOptcgForDeck = async () => {
    const q = cardQuery.trim();
    if (!q) return;
    setSearchingOptcg(true);
    try {
      const data = await searchOptcgApi(q);
      const seen = new Set<string>();
      const unique: OptcgLookupCard[] = [];
      for (const item of data.results) {
        if (!seen.has(item.cardCode)) {
          seen.add(item.cardCode);
          unique.push(item);
        }
      }
      setOptcgResults(unique.slice(0, 18));
    } catch {
      setOptcgResults([]);
    } finally {
      setSearchingOptcg(false);
    }
  };

  const handleBulkPasteIntoDeck = () => {
    if (!draft || !activeDeck) return;
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const parsed: DeckCardEntry[] = [];
    for (const line of lines) {
      const m = line.match(/^(\d{1,2})\s*[xX]?\s*([A-Za-z]{1,3}\d{0,2}-?\d{1,3})(?:\s+(.*))?$/);
      if (!m) continue;
      const qty = Math.max(1, Math.min(50, parseInt(m[1], 10) || 1));
      const code = normalizeCardCode(m[2]);
      const ownedMeta = ownedIndex.metaMap.get(code);
      const name = (m[3] || ownedMeta?.cardName || code).trim().slice(0, 120);
      parsed.push({
        cardCode: code,
        cardName: name,
        quantity: qty,
        cardType: ownedMeta?.cardType,
        color: ownedMeta?.color,
        imageUrl: ownedMeta?.imageUrl ?? getOptcgFallbackImageUrl(code),
      });
    }

    if (parsed.length === 0) {
      setSaveError('Could not parse lines. Use formats like "4xOP09-093" or "4 OP09-093 Name".');
      return;
    }

    const merged = [...draft.cards];
    for (const entry of parsed) {
      const idx = merged.findIndex(
        (c) => normalizeCardCode(c.cardCode) === normalizeCardCode(entry.cardCode),
      );
      if (idx >= 0) {
        merged[idx] = { ...merged[idx], quantity: entry.quantity };
      } else if (merged.length < 60) {
        merged.push(entry);
      }
    }

    const nextDraft = { ...draft, cards: merged };
    setDraft(nextDraft);
    setPasteText('');
    scheduleAutoSave(activeDeck.id, nextDraft);
  };

  const binderPickerResults = useMemo(() => {
    const q = cardQuery.trim().toLowerCase();
    const qCompact = q.replace(/[-\s_]/g, '');
    const seen = new Set<string>();
    const matches: VaultCard[] = [];

    for (const card of ownedCards) {
      const code = normalizeCardCode(card.cardCode);
      if (seen.has(code)) continue;
      if (q) {
        const codeLower = code.toLowerCase();
        const codeCompact = codeLower.replace(/[-\s_]/g, '');
        const nameLower = card.cardName.toLowerCase();
        const colorLower = card.color.toLowerCase();
        if (
          !codeLower.includes(q) &&
          !codeCompact.includes(qCompact) &&
          !nameLower.includes(q) &&
          !colorLower.includes(q)
        ) {
          continue;
        }
      }
      seen.add(code);
      matches.push(card);
      if (matches.length >= 24) break;
    }
    return matches;
  }, [ownedCards, cardQuery]);

  const computeDeckStats = (deckSource: SavedDeckInput) => {
    const leaderKey = normalizeCardCode(deckSource.leaderCode);
    const leaderOwned = (ownedIndex.qtyMap.get(leaderKey) ?? 0) >= 1;
    const leaderMeta = ownedIndex.metaMap.get(leaderKey);
    const leaderImageUrl =
      pulledLeaderImages[leaderKey] ??
      leaderMeta?.imageUrl ??
      getOptcgFallbackImageUrl(leaderKey);
    const leaderDisplayName =
      deckSource.leaderName && deckSource.leaderName.toUpperCase() !== leaderKey
        ? deckSource.leaderName
        : leaderMeta?.cardName || deckSource.leaderName || leaderKey;

    let totalRequired = 0;
    let totalOwned = 0;

    const rows: DeckCardRow[] = deckSource.cards.map((entry, entryIndex) => {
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
        entryIndex,
        cardCode: code,
        cardName: resolvedName,
        required: entry.quantity,
        owned: ownedTotal,
        missing,
        imageUrl: resolvedImage,
        color: entry.color || ownedMeta?.color || deckSource.colors,
        cardType: entry.cardType || ownedMeta?.cardType,
        rarity: ownedMeta?.rarity,
        cost: entry.cost ?? ownedMeta?.cost,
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

  const activeReport = useMemo(
    () => (draft ? computeDeckStats(draft) : null),
    [draft, ownedIndex],
  );

  const visibleRows = useMemo(() => {
    if (!activeReport) return [];
    if (cardFilter === 'missing') return activeReport.rows.filter((r) => r.missing > 0);
    if (cardFilter === 'owned') return activeReport.rows.filter((r) => r.missing === 0);
    return activeReport.rows;
  }, [activeReport, cardFilter]);

  const activeSessions = useMemo<DeckTournamentSession[]>(() => {
    if (!activeDeck) return [];
    const list = resultsMap[activeDeck.id] ?? [];
    return [...list].sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    );
  }, [activeDeck, resultsMap]);

  const activeWinRatio = useMemo(
    () => computeDeckWinRatio(activeSessions),
    [activeSessions],
  );

  const activeMatchups = useMemo(
    () => computeMatchupBreakdown(activeSessions),
    [activeSessions],
  );

  const leaderSuggestions = useMemo(
    () => buildLeaderSuggestions(ownedCards, decks),
    [ownedCards, decks],
  );

  const ownedLeaderImages = useMemo(() => {
    const map = new Map<string, string | null>();
    ownedIndex.metaMap.forEach((meta, code) => {
      if (meta.imageUrl) map.set(code, meta.imageUrl);
    });
    return map;
  }, [ownedIndex]);

  const handleSaveResultSession = (
    session: DeckTournamentSession,
    syncToDeckWinRate: boolean,
  ) => {
    if (!activeDeck) return;
    const deckId = activeDeck.id;
    const prevList = resultsMap[deckId] ?? [];
    const exists = prevList.some((s) => s.id === session.id);
    const nextList = exists
      ? prevList.map((s) => (s.id === session.id ? session : s))
      : [session, ...prevList];

    const nextMap: UserDeckResultsMap = {
      ...resultsMap,
      [deckId]: nextList,
    };
    setResultsMap(nextMap);
    saveUserDeckResults(userId, nextMap);
    setResultsPanelOpen(true);

    if (syncToDeckWinRate) {
      const updatedStats = computeDeckWinRatio(nextList);
      if (updatedStats.winRatePercent !== null) {
        updateMetaField('winRatePercent', updatedStats.winRatePercent);
      }
    }
  };

  const handleDeleteResultSession = (sessionId: string) => {
    if (!activeDeck) return;
    const deckId = activeDeck.id;
    const nextList = (resultsMap[deckId] ?? []).filter((s) => s.id !== sessionId);
    const nextMap: UserDeckResultsMap = {
      ...resultsMap,
      [deckId]: nextList,
    };
    setResultsMap(nextMap);
    saveUserDeckResults(userId, nextMap);
  };

  const handleSelectDeck = async (nextId: string) => {
    if (activeDeck && draft && dirty && activeDeck.id !== nextId) {
      await persistDraft(activeDeck.id, draft);
    }
    setSelectedDeckId(nextId);
  };

  const handleDuplicate = async () => {
    if (!activeDeck || !draft || duplicating) return;
    setDuplicating(true);
    try {
      // Duplicate using the current live state so unsaved tweaks aren't lost
      const deckToClone: SavedDeck = {
        ...activeDeck,
        ...draft,
      };
      const newId = await onDuplicateDeck(deckToClone);
      if (newId) {
        setSelectedDeckId(newId);
      }
    } finally {
      setDuplicating(false);
    }
  };

  const handleDelete = async () => {
    if (!activeDeck) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    await onDeleteDeck(activeDeck);
    setConfirmDelete(false);
    setSelectedDeckId(null);
  };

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

  const buildOptcgSimText = (deckSource: SavedDeckInput): string => {
    const lines = [`1x${normalizeCardCode(deckSource.leaderCode)}`];
    for (const c of deckSource.cards) {
      lines.push(`${c.quantity}x${normalizeCardCode(c.cardCode)}`);
    }
    return lines.join('\n');
  };

  const buildMissingListText = (
    deckSource: SavedDeckInput,
    report: ReturnType<typeof computeDeckStats>,
  ): string => {
    const lines: string[] = [];
    if (!report.leaderOwned) {
      lines.push(`1x ${deckSource.leaderCode} ${report.leaderDisplayName} (Leader)`);
    }
    for (const row of report.rows) {
      if (row.missing > 0) {
        lines.push(`${row.missing}x ${row.cardCode} ${row.cardName}`);
      }
    }
    return lines.length > 0 ? lines.join('\n') : 'All cards in this deck are already owned!';
  };

  const downloadDeckFile = (
    deckSource: SavedDeckInput,
    report: ReturnType<typeof computeDeckStats>,
  ) => {
    const content = [
      `# ${deckSource.deckName}`,
      `Leader: ${deckSource.leaderCode} ${report.leaderDisplayName} (${deckSource.colors})`,
      `Tier: ${deckSource.tier} | Format: ${deckSource.formatTag} | Tournament: ${deckSource.tournament} (${deckSource.placement})`,
      `Win Rate: ${deckSource.winRatePercent}% | Meta Share: ${deckSource.metaSharePercent}%`,
      `Ownership: ${report.totalOwned}/${report.totalRequired} copies owned (${report.totalMissing} needed)`,
      '',
      '--- OPTCGSim Format ---',
      buildOptcgSimText(deckSource),
      '',
      '--- Missing Cards ---',
      buildMissingListText(deckSource, report),
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${deckSource.leaderCode}_${deckSource.deckName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.txt`;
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
            Edit card counts live inline with card images, duplicate variants, and compare against
            your binder.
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
          {/* Left column: saved decks selector list */}
          <div className="lg:col-span-4 space-y-3">
            {filteredDecks.map((deck) => {
              const isSelected = activeDeck?.id === deck.id;
              const statsSource = isSelected && draft ? draft : deckToInput(deck);
              const report = computeDeckStats(statsSource);

              return (
                <button
                  key={deck.id}
                  type="button"
                  onClick={() => handleSelectDeck(deck.id)}
                  className={`w-full text-left flex gap-3.5 p-3.5 rounded-2xl border transition-colors ${
                    isSelected
                      ? 'bg-white dark:bg-[#131A29] border-[#C81E2B] ring-1 ring-[#C81E2B]/25'
                      : 'bg-white dark:bg-[#131A29] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="w-14 shrink-0">
                    <CardArtwork
                      imageUrl={report.leaderImageUrl}
                      cardCode={statsSource.leaderCode}
                      cardName={report.leaderDisplayName}
                      color={statsSource.colors}
                      rarity="L"
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                        Tier {statsSource.tier} · {statsSource.formatTag}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {report.completionPercent}%
                      </span>
                    </div>

                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                      {statsSource.deckName}
                    </h3>

                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {statsSource.leaderCode} · {report.leaderDisplayName}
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
                      {(() => {
                        const wr = computeDeckWinRatio(resultsMap[deck.id] ?? []);
                        if (wr.totalMatches === 0 || wr.winRatePercent === null) return null;
                        return (
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 pt-0.5">
                            <span>My Win Ratio</span>
                            <span
                              className={
                                wr.winRatePercent >= 55
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : wr.winRatePercent < 45
                                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                    : 'font-semibold'
                              }
                            >
                              {wr.winRatePercent.toFixed(0)}% ({wr.wins}W-{wr.losses}L
                              {wr.draws > 0 ? `-${wr.draws}D` : ''})
                            </span>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right column: always-editable live deck workspace */}
          {activeDeck && draft && activeReport && (
            <section className="lg:col-span-8 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              {/* Top header + action bar */}
              <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                      <span>
                        Tier {draft.tier} · {draft.formatTag} · {draft.placement}
                      </span>
                      {saving && (
                        <span className="text-[#C81E2B] inline-flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Saving...
                        </span>
                      )}
                      {!saving && savedIndicator && (
                        <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          Saved
                        </span>
                      )}
                    </div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">
                      {draft.deckName}
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {draft.tournament} · {activeReport.totalRequired} cards in list
                    </div>
                  </div>

                  {/* Primary deck actions: Duplicate, Coach, Details toggle */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={duplicating}
                      onClick={handleDuplicate}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <CopyPlus className="w-3.5 h-3.5" />
                      <span>{duplicating ? 'Duplicating...' : 'Duplicate'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onCoachDeck({ ...activeDeck, ...draft })}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <MessageSquareText className="w-3.5 h-3.5" />
                      <span>Coach</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDetailsOpen((v) => !v)}
                      aria-expanded={detailsOpen}
                      className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        detailsOpen
                          ? 'border-[#C81E2B] bg-[#C81E2B]/5 text-[#C81E2B] dark:bg-[#C81E2B]/15 dark:text-rose-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Details</span>
                      {detailsOpen ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Unsaved changes / error banner */}
                {saveError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200"
                  >
                    {saveError}
                  </div>
                )}

                {dirty && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      Unsaved deck edits ready to sync to Firestore.
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          if (debounceTimerRef.current) {
                            window.clearTimeout(debounceTimerRef.current);
                            debounceTimerRef.current = null;
                          }
                          setDraft(deckToInput(activeDeck));
                          setDirty(false);
                          setSaveError(null);
                        }}
                        className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                      >
                        Revert
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => persistDraft(activeDeck.id, draft)}
                        className="min-h-[36px] px-3.5 rounded-lg bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{saving ? 'Saving...' : 'Save Now'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Collapsible inline Deck Details editor (no modal needed!) */}
                {detailsOpen && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Deck Name
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={draft.deckName}
                          onChange={(e) => updateMetaField('deckName', e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                        />
                      </div>

                      {/* Leader Reference Number auto-pull block */}
                      <div className="sm:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
                        <div className="flex items-start gap-3">
                          <div className="w-11 shrink-0">
                            <CardArtwork
                              imageUrl={activeReport.leaderImageUrl}
                              cardCode={draft.leaderCode}
                              cardName={activeReport.leaderDisplayName}
                              color={draft.colors}
                              rarity="L"
                              className="rounded-lg"
                            />
                          </div>
                          <div className="flex-1 min-w-0 space-y-1.5">
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                              Leader Reference Number
                            </label>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                maxLength={24}
                                value={draft.leaderCode}
                                onChange={(e) => {
                                  updateMetaField('leaderCode', e.target.value);
                                  setLeaderRefInput(e.target.value);
                                  setLeaderPullStatus(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handlePullLeaderByRef(draft.leaderCode, false);
                                  }
                                }}
                                placeholder="e.g. OP18-022, OP09-081"
                                className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white"
                              />
                              <button
                                type="button"
                                disabled={pullingLeader || !draft.leaderCode.trim()}
                                onClick={() => handlePullLeaderByRef(draft.leaderCode, false)}
                                className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap shrink-0"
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
                              <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                                {activeReport.leaderDisplayName}
                                <span className="text-slate-400 font-normal"> · {draft.colors}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setManualLeaderFieldsOpen((v) => !v)}
                                className="text-[11px] font-medium text-[#C81E2B] hover:underline whitespace-nowrap"
                              >
                                {manualLeaderFieldsOpen ? 'Hide manual fields' : 'Edit manually'}
                              </button>
                            </div>
                            {leaderPullStatus && (
                              <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                {leaderPullStatus}
                              </div>
                            )}
                          </div>
                        </div>

                        {manualLeaderFieldsOpen && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Leader Name
                              </label>
                              <input
                                type="text"
                                maxLength={100}
                                value={draft.leaderName}
                                onChange={(e) => updateMetaField('leaderName', e.target.value)}
                                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                Colors
                              </label>
                              <input
                                type="text"
                                maxLength={40}
                                value={draft.colors}
                                onChange={(e) => updateMetaField('colors', e.target.value)}
                                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Tier
                        </label>
                        <select
                          value={draft.tier}
                          onChange={(e) => updateMetaField('tier', e.target.value as DeckTier)}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                        >
                          {DECK_TIERS.map((tier) => (
                            <option key={tier} value={tier}>
                              Tier {tier}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Format Tag
                        </label>
                        <input
                          type="text"
                          maxLength={40}
                          value={draft.formatTag}
                          onChange={(e) => updateMetaField('formatTag', e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Placement
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          value={draft.placement}
                          onChange={(e) => updateMetaField('placement', e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Tournament / Source
                        </label>
                        <input
                          type="text"
                          maxLength={140}
                          value={draft.tournament}
                          onChange={(e) => updateMetaField('tournament', e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Win Rate %
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.1"
                          value={draft.winRatePercent}
                          onChange={(e) =>
                            updateMetaField(
                              'winRatePercent',
                              Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            )
                          }
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Meta Share %
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.1"
                          value={draft.metaSharePercent}
                          onChange={(e) =>
                            updateMetaField(
                              'metaSharePercent',
                              Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                            )
                          }
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Strategy Notes
                        </label>
                        <textarea
                          rows={2}
                          maxLength={600}
                          value={draft.strategy}
                          onChange={(e) => updateMetaField('strategy', e.target.value)}
                          className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <button
                        type="button"
                        onClick={handleDelete}
                        className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                          confirmDelete
                            ? 'bg-rose-600 text-white hover:bg-rose-700'
                            : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{confirmDelete ? 'Confirm Delete Deck' : 'Delete Deck'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => persistDraft(activeDeck.id, draft)}
                        className="min-h-[40px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{saving ? 'Saving...' : 'Save Details'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Key metrics strip (includes personal My Win Ratio) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      if (activeWinRatio.totalMatches > 0) {
                        setResultsPanelOpen((v) => !v);
                      } else {
                        setEditingSession(null);
                        setResultsSheetOpen(true);
                      }
                    }}
                    className="text-left rounded-xl -m-1.5 p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                  >
                    <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <span>My Win Ratio</span>
                      {activeWinRatio.totalMatches > 0 && (
                        resultsPanelOpen ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )
                      )}
                    </div>
                    <div
                      className={`font-mono tabular-nums text-base font-semibold mt-0.5 ${
                        activeWinRatio.winRatePercent === null
                          ? 'text-slate-400 dark:text-slate-500'
                          : activeWinRatio.winRatePercent >= 55
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : activeWinRatio.winRatePercent < 45
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {activeWinRatio.winRatePercent !== null
                        ? `${activeWinRatio.winRatePercent.toFixed(1)}%`
                        : '—'}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {activeWinRatio.totalMatches > 0
                        ? `${activeWinRatio.wins}W-${activeWinRatio.losses}L${
                            activeWinRatio.draws > 0 ? `-${activeWinRatio.draws}D` : ''
                          } (${activeWinRatio.totalMatches})`
                        : 'Add results'}
                    </div>
                  </button>

                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Win Rate</div>
                    <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                      {draft.winRatePercent.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Meta Share</div>
                    <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                      {draft.metaSharePercent.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Owned / Total</div>
                    <div className="font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                      {activeReport.totalOwned}/{activeReport.totalRequired}
                    </div>
                  </div>
                </div>

                {draft.strategy && !detailsOpen && (
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800">
                    {draft.strategy}
                  </p>
                )}

                {/* Action toolbar: Add Cards, Add Results, My Results log, Copy & Export */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAddCardsOpen((v) => !v)}
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      addCardsOpen
                        ? 'bg-[#C81E2B] text-white'
                        : 'bg-[#C81E2B]/10 text-[#C81E2B] dark:bg-[#C81E2B]/20 dark:text-rose-300 hover:bg-[#C81E2B]/20'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{addCardsOpen ? 'Close Card Adder' : 'Add Cards'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingSession(null);
                      setResultsSheetOpen(true);
                    }}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    <span>Add Results</span>
                  </button>

                  {activeWinRatio.totalMatches > 0 && (
                    <button
                      type="button"
                      onClick={() => setResultsPanelOpen((v) => !v)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        resultsPanelOpen
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>
                        Match Log ({activeWinRatio.totalMatches})
                      </span>
                      {resultsPanelOpen ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => copyText('sim', buildOptcgSimText(draft))}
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
                    onClick={() => copyText('missing', buildMissingListText(draft, activeReport))}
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
                    onClick={() => downloadDeckFile(draft, activeReport)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export .txt</span>
                  </button>
                </div>
              </div>

              {/* Inline My Win Ratio & Tournament Results Panel */}
              {resultsPanelOpen && (
                <div className="p-4 sm:px-5 bg-slate-50/75 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                        <Trophy className="w-4 h-4 text-emerald-600" />
                        <span>My Match Results &amp; Matchups</span>
                      </h3>
                      <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {activeWinRatio.totalMatches > 0
                          ? `${activeWinRatio.wins}W – ${activeWinRatio.losses}L${
                              activeWinRatio.draws > 0 ? ` – ${activeWinRatio.draws}D` : ''
                            } · ${activeWinRatio.winRatePercent?.toFixed(1)}% win ratio across ${
                              activeWinRatio.totalEvents
                            } ${activeWinRatio.totalEvents === 1 ? 'event' : 'events'}`
                          : 'No tournament results logged for this deck yet.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingSession(null);
                        setResultsSheetOpen(true);
                      }}
                      className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Log Event</span>
                    </button>
                  </div>

                  {/* Opponent Leader Matchup Breakdown */}
                  {activeMatchups.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Matchup Breakdown by Opponent Leader
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {activeMatchups.map((m) => {
                          const oppImg = m.opponentLeaderCode
                            ? ownedLeaderImages.get(m.opponentLeaderCode) ??
                              getOptcgFallbackImageUrl(m.opponentLeaderCode)
                            : null;
                          return (
                            <div
                              key={m.key}
                              className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {oppImg && m.opponentLeaderCode && (
                                  <div className="w-8 shrink-0">
                                    <CardArtwork
                                      imageUrl={oppImg}
                                      cardCode={m.opponentLeaderCode}
                                      cardName={m.opponentLeader}
                                      color="Red"
                                      rarity="L"
                                      className="rounded-md"
                                    />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                    vs {m.opponentLeader}
                                  </div>
                                  {m.opponentLeaderCode && (
                                    <div className="text-[10px] font-mono text-slate-400">
                                      {m.opponentLeaderCode}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="text-right shrink-0 font-mono tabular-nums">
                                <div
                                  className={`text-xs font-semibold ${
                                    m.winRatePercent >= 55
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : m.winRatePercent < 45
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-slate-800 dark:text-slate-200'
                                  }`}
                                >
                                  {m.winRatePercent.toFixed(0)}%
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {m.wins}W-{m.losses}L{m.draws > 0 ? `-${m.draws}D` : ''}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Tournament / Shop Sessions History */}
                  {activeSessions.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Tournament &amp; Shop Log
                      </div>

                      <div className="space-y-2.5">
                        {activeSessions.map((session) => {
                          const sStats = computeDeckWinRatio([session]);
                          return (
                            <div
                              key={session.id}
                              className="rounded-xl bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 overflow-hidden"
                            >
                              <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-900 dark:text-white">
                                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                                      {session.date}
                                    </span>
                                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium truncate">
                                      <Store className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      <span className="truncate">{session.eventDescription}</span>
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-200">
                                    {sStats.wins}W-{sStats.losses}L
                                    {sStats.draws > 0 ? `-${sStats.draws}D` : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSession(session);
                                      setResultsSheetOpen(true);
                                    }}
                                    aria-label={`Edit results for ${session.eventDescription}`}
                                    className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteResultSession(session.id)}
                                    aria-label={`Delete results for ${session.eventDescription}`}
                                    className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                                {session.matches.map((m, idx) => (
                                  <div
                                    key={m.id}
                                    className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                        R{idx + 1}
                                      </span>
                                      <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                                        vs {m.opponentLeader}
                                      </span>
                                      {m.opponentLeaderCode && (
                                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                          {m.opponentLeaderCode}
                                        </span>
                                      )}
                                    </div>
                                    <span
                                      className={`font-mono text-[11px] font-semibold uppercase px-2 py-0.5 rounded-md shrink-0 ${
                                        m.result === 'win'
                                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                          : m.result === 'loss'
                                            ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                                            : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                      }`}
                                    >
                                      {m.result}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Inline Add Cards Drawer (OPTCG Lookup / Your Binder / Paste List — ALL with card images!) */}
              {addCardsOpen && (
                <div className="p-4 sm:px-5 bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      {(
                        [
                          ['optcg', 'OPTCG Search'],
                          ['binder', 'From My Binder'],
                          ['paste', 'Paste List'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setAddSource(mode)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                            addSource === mode
                              ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="text-[11px] font-mono text-slate-500">
                      {draft.cards.length}/60 unique cards
                    </span>
                  </div>

                  {addSource === 'paste' ? (
                    <div className="space-y-2">
                      <textarea
                        rows={4}
                        value={pasteText}
                        onChange={(e) => setPasteText(e.target.value)}
                        placeholder={'4xOP09-093\n4xEB05-047\n4 OP17-080'}
                        className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={handleBulkPasteIntoDeck}
                        className="min-h-[40px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold"
                      >
                        Add Pasted Cards to Deck
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={cardQuery}
                            onChange={(e) => setCardQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && addSource === 'optcg') {
                                e.preventDefault();
                                handleSearchOptcgForDeck();
                              }
                            }}
                            placeholder={
                              addSource === 'optcg'
                                ? 'Search OPTCG by code (OP13-004), set (OP09), or name (Sabo)...'
                                : 'Filter your binder by code, name, or color...'
                            }
                            className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-white"
                          />
                        </div>
                        {addSource === 'optcg' && (
                          <button
                            type="button"
                            disabled={searchingOptcg || !cardQuery.trim()}
                            onClick={handleSearchOptcgForDeck}
                            className="min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                          >
                            {searchingOptcg ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              'Search'
                            )}
                          </button>
                        )}
                      </div>

                      {/* Results with small card thumbnails */}
                      <div className="max-h-60 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A29]">
                        {addSource === 'optcg' ? (
                          optcgResults.length === 0 ? (
                            <div className="p-4 text-center text-xs text-slate-500">
                              {searchingOptcg
                                ? 'Searching OPTCG catalog...'
                                : 'Search any card code or name above to add cards with artwork.'}
                            </div>
                          ) : (
                            optcgResults.map((c) => {
                              const inDeckQty =
                                draft.cards.find(
                                  (dc) =>
                                    normalizeCardCode(dc.cardCode) ===
                                    normalizeCardCode(c.cardCode),
                                )?.quantity ?? 0;
                              return (
                                <div
                                  key={`${c.cardCode}-${c.cardImageId}`}
                                  className="flex items-center justify-between gap-3 px-3 py-2"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 shrink-0">
                                      <CardArtwork
                                        imageUrl={c.imageUrl}
                                        cardCode={c.cardCode}
                                        cardName={c.cardName}
                                        color={c.color}
                                        rarity={c.rarity}
                                        className="rounded-md"
                                      />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white">
                                        {c.cardCode}{' '}
                                        <span className="font-sans font-normal text-slate-500">
                                          · {c.cardType} · {c.color}
                                        </span>
                                      </div>
                                      <div className="text-xs text-slate-700 dark:text-slate-300 truncate">
                                        {c.cardName}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleQuickAddToVault({
                                          cardCode: c.cardCode,
                                          lookupCard: c,
                                          suggestedQuantity: 1,
                                        })
                                      }
                                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap"
                                    >
                                      + Vault
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        addOrSetCardInDraft({
                                          cardCode: c.cardCode,
                                          cardName: c.cardName,
                                          cardType: c.cardType,
                                          cost: c.costOrLife,
                                          color: c.color,
                                          imageUrl: c.imageUrl,
                                        })
                                      }
                                      className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap"
                                    >
                                      {c.cardType === 'Leader'
                                        ? 'Set Leader'
                                        : inDeckQty > 0
                                          ? `+1 (${inDeckQty} in deck)`
                                          : '+ Deck'}
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                          )
                        ) : binderPickerResults.length === 0 ? (
                          <div className="p-4 text-center text-xs text-slate-500">
                            No matching cards in your binder.
                          </div>
                        ) : (
                          binderPickerResults.map((c) => {
                            const inDeckQty =
                              draft.cards.find(
                                (dc) =>
                                  normalizeCardCode(dc.cardCode) ===
                                  normalizeCardCode(c.cardCode),
                              )?.quantity ?? 0;
                            return (
                              <div
                                key={c.id}
                                className="flex items-center justify-between gap-3 px-3 py-2"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="w-9 shrink-0">
                                    <CardArtwork
                                      imageUrl={c.imageUrl ?? getOptcgFallbackImageUrl(c.cardCode)}
                                      cardCode={c.cardCode}
                                      cardName={c.cardName}
                                      color={c.color}
                                      rarity={c.rarity}
                                      className="rounded-md"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white">
                                      {c.cardCode}{' '}
                                      <span className="font-sans font-normal text-emerald-700 dark:text-emerald-400">
                                        · Own {c.quantity}x
                                      </span>
                                    </div>
                                    <div className="text-xs text-slate-700 dark:text-slate-300 truncate">
                                      {c.cardName}
                                    </div>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    addOrSetCardInDraft({
                                      cardCode: c.cardCode,
                                      cardName: c.cardName,
                                      cardType: c.cardType,
                                      cost: c.costOrLife,
                                      color: c.color,
                                      imageUrl: c.imageUrl,
                                    })
                                  }
                                  className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap shrink-0"
                                >
                                  {c.cardType === 'Leader'
                                    ? 'Set Leader'
                                    : inDeckQty > 0
                                      ? `+1 (${inDeckQty} in deck)`
                                      : '+ Add'}
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Leader row with small card thumbnail + inline reference pull editor + Add to Vault */}
              <div className="px-4 sm:px-5 py-3 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewCard({
                          entryIndex: -1,
                          cardCode: draft.leaderCode,
                          cardName: activeReport.leaderDisplayName,
                          required: 1,
                          owned: ownedIndex.qtyMap.get(normalizeCardCode(draft.leaderCode)) ?? 0,
                          missing: activeReport.leaderOwned ? 0 : 1,
                          imageUrl: activeReport.leaderImageUrl,
                          color: draft.colors,
                          cardType: 'Leader',
                          rarity: 'L',
                        })
                      }
                      aria-label={`Preview ${activeReport.leaderDisplayName}`}
                      className="w-11 shrink-0 rounded-lg overflow-hidden hover:opacity-90 transition-opacity focus-visible:ring-2 focus-visible:ring-[#C81E2B]"
                    >
                      <CardArtwork
                        imageUrl={activeReport.leaderImageUrl}
                        cardCode={draft.leaderCode}
                        cardName={activeReport.leaderDisplayName}
                        color={draft.colors}
                        rarity="L"
                        className="rounded-lg"
                      />
                    </button>

                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Leader · {draft.colors}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        <span className="font-mono mr-2">{draft.leaderCode}</span>
                        {activeReport.leaderDisplayName}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setLeaderRefInput(draft.leaderCode);
                        setLeaderPullStatus(null);
                        setLeaderEditorOpen((v) => !v);
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                        leaderEditorOpen
                          ? 'border-[#C81E2B] bg-[#C81E2B]/10 text-[#C81E2B] dark:text-rose-300'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{leaderEditorOpen ? 'Done' : 'Change'}</span>
                    </button>

                    {activeReport.leaderOwned ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        Owned
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={addingToVaultCode === normalizeCardCode(draft.leaderCode)}
                          onClick={() =>
                            handleQuickAddToVault({
                              cardCode: draft.leaderCode,
                              cardName: activeReport.leaderDisplayName,
                              color: draft.colors,
                              cardType: 'Leader',
                              imageUrl: activeReport.leaderImageUrl,
                              suggestedQuantity: 1,
                            })
                          }
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          {addingToVaultCode === normalizeCardCode(draft.leaderCode) ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plus className="w-3 h-3" />
                          )}
                          <span>Add to Vault</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onQuickLookupCode(draft.leaderCode)}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-medium inline-flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-amber-950/70 whitespace-nowrap"
                        >
                          <CircleAlert className="w-3.5 h-3.5" />
                          <span>Lookup</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {leaderEditorOpen && (
                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={24}
                        value={leaderRefInput}
                        onChange={(e) => {
                          setLeaderRefInput(e.target.value);
                          setLeaderPullStatus(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handlePullLeaderByRef(leaderRefInput, true);
                          }
                        }}
                        placeholder="Enter leader reference number (e.g. OP18-022, OP09-081)..."
                        className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                      />
                      <button
                        type="button"
                        disabled={pullingLeader || !leaderRefInput.trim()}
                        onClick={() => handlePullLeaderByRef(leaderRefInput, true)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap shrink-0"
                      >
                        {pullingLeader ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        <span>{pullingLeader ? 'Pulling...' : 'Pull Leader'}</span>
                      </button>
                    </div>
                    {leaderPullStatus && (
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        {leaderPullStatus}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Filter tabs for deck cards */}
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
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
                  Adjust counts inline · tap image to zoom
                </span>
              </div>

              {/* Always-editable Card rows WITH thumbnails & live -/+ steppers */}
              {visibleRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  {cardFilter === 'missing'
                    ? 'You own every card required in this decklist.'
                    : 'No cards in this deck yet. Click "Add Cards" above to build your list.'}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {visibleRows.map((row) => (
                    <div
                      key={`${row.cardCode}-${row.entryIndex}`}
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
                            <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                              {row.cardCode}
                            </span>
                            {row.cardType && (
                              <span className="text-slate-400 truncate">· {row.cardType}</span>
                            )}
                          </div>
                          <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                            {row.cardName}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono tabular-nums">
                            {row.missing === 0 ? (
                              <>
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  Own {row.owned}/{row.required}
                                </span>
                                <button
                                  type="button"
                                  disabled={addingToVaultCode === row.cardCode}
                                  onClick={() =>
                                    handleQuickAddToVault({
                                      cardCode: row.cardCode,
                                      cardName: row.cardName,
                                      color: row.color,
                                      cardType: row.cardType,
                                      imageUrl: row.imageUrl,
                                      suggestedQuantity: 1,
                                    })
                                  }
                                  className="text-slate-500 hover:text-[#C81E2B] dark:text-slate-400 dark:hover:text-rose-300 font-sans font-medium inline-flex items-center gap-0.5 disabled:opacity-50"
                                >
                                  {addingToVaultCode === row.cardCode ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Plus className="w-3 h-3" />
                                  )}
                                  <span>Add to Vault</span>
                                </button>
                              </>
                            ) : (
                              <>
                                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                                  <CircleAlert className="w-3.5 h-3.5 shrink-0" />
                                  Own {row.owned}/{row.required} · Need {row.missing}
                                </span>
                                <button
                                  type="button"
                                  disabled={addingToVaultCode === row.cardCode}
                                  onClick={() =>
                                    handleQuickAddToVault({
                                      cardCode: row.cardCode,
                                      cardName: row.cardName,
                                      color: row.color,
                                      cardType: row.cardType,
                                      imageUrl: row.imageUrl,
                                      suggestedQuantity: row.missing,
                                    })
                                  }
                                  className="text-emerald-700 dark:text-emerald-400 hover:underline font-sans font-semibold inline-flex items-center gap-0.5 disabled:opacity-50"
                                >
                                  {addingToVaultCode === row.cardCode ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Plus className="w-3 h-3" />
                                  )}
                                  <span>Add to Vault</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onQuickLookupCode(row.cardCode)}
                                  className="text-[#C81E2B] hover:underline font-sans font-medium"
                                >
                                  Lookup
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Inline dynamic - / qty / + stepper */}
                      <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-slate-50 dark:bg-slate-900 shrink-0">
                        <button
                          type="button"
                          onClick={() => stepCardQuantity(row.entryIndex, -1)}
                          aria-label={
                            row.required === 1
                              ? `Remove ${row.cardName} from deck`
                              : `Decrease ${row.cardName} quantity in deck`
                          }
                          className="min-h-[40px] min-w-[38px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 active:scale-95 transition-all"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="min-w-[30px] text-center font-mono tabular-nums text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                          {row.required}x
                        </span>
                        <button
                          type="button"
                          onClick={() => stepCardQuantity(row.entryIndex, 1)}
                          aria-label={`Increase ${row.cardName} quantity in deck`}
                          className="min-h-[40px] min-w-[38px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 active:scale-95 transition-all"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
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

            <div className="space-y-2">
              <button
                type="button"
                disabled={addingToVaultCode === previewCard.cardCode}
                onClick={() => {
                  const snap = previewCard;
                  setPreviewCard(null);
                  handleQuickAddToVault({
                    cardCode: snap.cardCode,
                    cardName: snap.cardName,
                    color: snap.color,
                    cardType: snap.cardType,
                    imageUrl: snap.imageUrl,
                    suggestedQuantity: snap.missing > 0 ? snap.missing : 1,
                  });
                }}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {previewCard.missing > 0
                    ? `Add ${previewCard.missing}x to Vault`
                    : 'Add to Vault'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const code = previewCard.cardCode;
                  setPreviewCard(null);
                  onQuickLookupCode(code);
                }}
                className="w-full min-h-[42px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <Search className="w-4 h-4" />
                <span>Look Up Price &amp; Printings</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Add / Edit Tournament Results Sheet */}
      {activeDeck && draft && (
        <DeckResultsSheet
          open={resultsSheetOpen}
          deckName={draft.deckName}
          existingSession={editingSession}
          leaderSuggestions={leaderSuggestions}
          ownedLeaderImages={ownedLeaderImages}
          onClose={() => {
            setResultsSheetOpen(false);
            setEditingSession(null);
          }}
          onSave={handleSaveResultSession}
        />
      )}
    </div>
  );
}
