import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Compass,
  Layers,
  LogOut,
  MessageSquareText,
  Moon,
  Search,
  Swords,
  Sun,
  Trophy,
} from 'lucide-react';
import { auth, consumeRedirectSignIn, signOutUser } from './firebase';
import {
  batchImportCards,
  createCard,
  createDeck,
  deleteCard,
  deleteDeck,
  subscribeUserCards,
  subscribeUserDecks,
  updateCardDetails,
  updateCardQuantity,
  updateDeck,
  type BatchImportSummary,
} from './services/firestoreService';
import type {
  ActiveTab,
  CoachPrefillRequest,
  OptcgLookupCard,
  SavedDeck,
  SavedDeckInput,
  TournamentMetaDeck,
  VaultCard,
  VaultCardInput,
} from './types';
import {
  getOptcgFallbackImageUrl,
  lookupOptcgCardByCode,
} from './services/optcgService';
import {
  buildCollectionCsv,
  clampInt,
  deriveSetCodeFromCardCode,
  normalizeCardCode,
  normalizeCardType,
  triggerCsvDownload,
} from './utils/validators';
import { AuthGate } from './components/AuthGate';
import { CardFormSheet } from './components/CardFormSheet';
import { CardLookupView } from './components/CardLookupView';
import { CoachView } from './components/CoachView';
import { CollectionView } from './components/CollectionView';
import { DeckFormSheet } from './components/DeckFormSheet';
import { DecksView, type QuickVaultAddRequest } from './components/DecksView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ImportCollectionSheet } from './components/ImportCollectionSheet';
import { TournamentsView } from './components/TournamentsView';
import type { CollectionImportMode } from './utils/collectionImportParser';

const EMPTY_CARD_INPUT: VaultCardInput = {
  cardCode: '',
  cardName: '',
  setCode: '',
  setName: '',
  color: 'Red',
  cardType: 'Character',
  rarity: 'R',
  parallelArt: false,
  condition: 'NM',
  quantity: 1,
  unitPriceUsd: 0,
  costOrLife: 0,
  power: 0,
  counter: 0,
  notes: null,
  imageUrl: null,
};

const EMPTY_DECK_INPUT: SavedDeckInput = {
  deckName: '',
  leaderCode: '',
  leaderName: '',
  colors: 'Red',
  tier: 'A',
  tournament: 'Local Tournament',
  placement: 'Top 8',
  formatTag: 'OP-09',
  winRatePercent: 55,
  metaSharePercent: 5,
  strategy: '',
  cards: [],
};

function AppShell() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('collection');
  const [cards, setCards] = useState<VaultCard[]>([]);
  const [decks, setDecks] = useState<SavedDeck[]>([]);
  const [cardsLoading, setCardsLoading] = useState(true);
  const [decksLoading, setDecksLoading] = useState(true);
  const [firestoreError, setFirestoreError] = useState<Error | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const saved = window.localStorage.getItem('glv_theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingLookupQuery, setPendingLookupQuery] = useState<string | null>(null);
  const [coachPrefill, setCoachPrefill] = useState<CoachPrefillRequest | null>(null);

  // Card create/edit sheet state
  const [cardSheetOpen, setCardSheetOpen] = useState(false);
  const [cardSheetMode, setCardSheetMode] = useState<'create' | 'edit'>('create');
  const [cardSheetInitial, setCardSheetInitial] = useState<VaultCardInput>(EMPTY_CARD_INPUT);
  const [editingCard, setEditingCard] = useState<VaultCard | null>(null);

  // New deck creation sheet state (existing decks edit inline in DecksView)
  const [deckSheetOpen, setDeckSheetOpen] = useState(false);
  const [deckSheetInitial, setDeckSheetInitial] = useState<SavedDeckInput>(EMPTY_DECK_INPUT);

  // Collection import sheet state
  const [importSheetOpen, setImportSheetOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem('glv_theme', 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem('glv_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    let active = true;

    consumeRedirectSignIn().catch((err) => {
      if (!active) return;
      setAuthError(err instanceof Error ? err.message : 'Google redirect sign-in failed.');
    });

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setCards([]);
        setDecks([]);
        setCardsLoading(false);
        setDecksLoading(false);
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const uid = user?.uid ?? null;
  useEffect(() => {
    if (!authReady || !uid) return;

    setCardsLoading(true);
    setDecksLoading(true);

    const unsubCards = subscribeUserCards(
      uid,
      (nextCards) => {
        setCards(nextCards);
        setCardsLoading(false);
      },
      (err) => {
        setCardsLoading(false);
        setFirestoreError(err);
      },
    );

    const unsubDecks = subscribeUserDecks(
      uid,
      (nextDecks) => {
        setDecks(nextDecks);
        setDecksLoading(false);
      },
      (err) => {
        setDecksLoading(false);
        setFirestoreError(err);
      },
    );

    return () => {
      unsubCards();
      unsubDecks();
    };
  }, [authReady, uid]);

  if (firestoreError) {
    throw firestoreError;
  }

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2800);
  };

  const duplicateForCreate = useMemo(() => {
    if (!cardSheetOpen || cardSheetMode !== 'create' || !cardSheetInitial.cardCode) return null;
    const code = normalizeCardCode(cardSheetInitial.cardCode);
    return (
      cards.find(
        (c) =>
          normalizeCardCode(c.cardCode) === code &&
          c.parallelArt === cardSheetInitial.parallelArt &&
          c.condition === cardSheetInitial.condition,
      ) ?? null
    );
  }, [cardSheetOpen, cardSheetMode, cardSheetInitial, cards]);

  const openAddFromLookup = (lookup: OptcgLookupCard) => {
    setCardSheetMode('create');
    setEditingCard(null);
    setCardSheetInitial({
      cardCode: lookup.cardCode,
      cardName: lookup.cardName,
      setCode: lookup.setCode,
      setName: lookup.setName,
      color: lookup.color,
      cardType: lookup.cardType,
      rarity: lookup.rarity,
      parallelArt: lookup.parallelArt,
      condition: 'NM',
      quantity: 1,
      unitPriceUsd: lookup.unitPriceUsd,
      costOrLife: lookup.costOrLife,
      power: lookup.power,
      counter: lookup.counter,
      notes: null,
      imageUrl: lookup.imageUrl,
    });
    setCardSheetOpen(true);
  };

  const openManualAddCard = () => {
    setCardSheetMode('create');
    setEditingCard(null);
    setCardSheetInitial({ ...EMPTY_CARD_INPUT });
    setCardSheetOpen(true);
  };

  const openEditCard = (card: VaultCard) => {
    setCardSheetMode('edit');
    setEditingCard(card);
    setCardSheetInitial({
      cardCode: card.cardCode,
      cardName: card.cardName,
      setCode: card.setCode,
      setName: card.setName,
      color: card.color,
      cardType: card.cardType,
      rarity: card.rarity,
      parallelArt: card.parallelArt,
      condition: card.condition,
      quantity: card.quantity,
      unitPriceUsd: card.unitPriceUsd,
      costOrLife: card.costOrLife,
      power: card.power,
      counter: card.counter,
      notes: card.notes,
      imageUrl: card.imageUrl,
    });
    setCardSheetOpen(true);
  };

  const handleStepCardQuantity = async (card: VaultCard, delta: number) => {
    if (!uid) return;
    const result = await updateCardQuantity(uid, card.id, card.quantity + delta);
    if (result === 'deleted') {
      showToast(`Removed ${card.cardCode} from binder.`);
    }
  };

  const handleSaveCard = async (input: VaultCardInput) => {
    if (!uid) return;
    if (cardSheetMode === 'edit' && editingCard) {
      await updateCardDetails(uid, editingCard.id, input);
      showToast(`Updated ${input.cardCode}.`);
    } else {
      await createCard(uid, input);
      showToast(`Added ${input.quantity}x ${input.cardCode} to binder.`);
    }
  };

  const handleIncrementDuplicate = async (existing: VaultCard, addQty: number) => {
    if (!uid) return;
    const nextQty = Math.min(999, existing.quantity + addQty);
    await updateCardQuantity(uid, existing.id, nextQty);
    showToast(`Updated ${existing.cardCode} to ${nextQty}x.`);
  };

  const handleDeleteCard = async (card: VaultCard) => {
    if (!uid) return;
    await deleteCard(uid, card.id);
    showToast(`Deleted ${card.cardCode}.`);
  };

  const openCreateDeck = () => {
    setDeckSheetInitial({ ...EMPTY_DECK_INPUT, cards: [] });
    setDeckSheetOpen(true);
  };

  const handleCreateDeckSubmit = async (input: SavedDeckInput) => {
    if (!uid) return;
    await createDeck(uid, input);
    showToast(`Created deck "${input.deckName}".`);
  };

  const handleSaveMetaDeckToFirestore = async (input: SavedDeckInput) => {
    if (!uid) return;
    await createDeck(uid, input);
    showToast(`Saved "${input.deckName}" to your decks.`);
  };

  const handleUpdateDeckInline = async (deckId: string, input: SavedDeckInput) => {
    if (!uid) return;
    await updateDeck(uid, deckId, input);
  };

  const handleDuplicateDeck = async (deck: SavedDeck): Promise<string | null> => {
    if (!uid) return null;
    const baseName = deck.deckName.replace(/\s*\(Copy(?:\s+\d+)?\)$/i, '').trim();
    const copyName = `${baseName} (Copy)`.slice(0, 120);
    const newId = await createDeck(uid, {
      deckName: copyName,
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
    showToast(`Duplicated as "${copyName}".`);
    return newId;
  };

  const handleDeleteDeck = async (deck: SavedDeck) => {
    if (!uid) return;
    await deleteDeck(uid, deck.id);
    showToast(`Deleted deck "${deck.deckName}".`);
  };

  const handleExportCsv = () => {
    if (cards.length === 0) return;
    const csv = buildCollectionCsv(cards);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(`grand-line-vault-${stamp}.csv`, csv);
    showToast(`Exported ${cards.length} binder entries to CSV.`);
  };

  const handleImportCollection = async (
    items: VaultCardInput[],
    mode: CollectionImportMode,
    onProgress: (completed: number, total: number) => void,
  ): Promise<BatchImportSummary> => {
    if (!uid) {
      return { created: 0, updated: 0, deleted: 0, unchanged: 0 };
    }
    const summary = await batchImportCards(uid, items, cards, mode, onProgress);
    const parts: string[] = [];
    if (summary.created > 0) parts.push(`${summary.created} added`);
    if (summary.updated > 0) parts.push(`${summary.updated} updated`);
    if (summary.deleted > 0) parts.push(`${summary.deleted} removed`);
    showToast(
      parts.length > 0
        ? `Collection synced: ${parts.join(', ')}.`
        : 'Collection is already up to date.',
    );
    return summary;
  };

  const handleQuickLookup = (code: string) => {
    setPendingLookupQuery(code);
    setActiveTab('lookup');
  };

  const handleQuickAddToVault = async (req: QuickVaultAddRequest) => {
    const code = normalizeCardCode(req.cardCode);
    const qty = clampInt(req.suggestedQuantity ?? 1, 1, 999);

    if (req.lookupCard) {
      setCardSheetMode('create');
      setEditingCard(null);
      setCardSheetInitial({
        cardCode: req.lookupCard.cardCode,
        cardName: req.lookupCard.cardName,
        setCode: req.lookupCard.setCode,
        setName: req.lookupCard.setName,
        color: req.lookupCard.color,
        cardType: req.lookupCard.cardType,
        rarity: req.lookupCard.rarity,
        parallelArt: req.lookupCard.parallelArt,
        condition: 'NM',
        quantity: qty,
        unitPriceUsd: req.lookupCard.unitPriceUsd,
        costOrLife: req.lookupCard.costOrLife,
        power: req.lookupCard.power,
        counter: req.lookupCard.counter,
        notes: null,
        imageUrl: req.lookupCard.imageUrl,
      });
      setCardSheetOpen(true);
      return;
    }

    const ownedMatch =
      cards.find((c) => normalizeCardCode(c.cardCode) === code && !c.parallelArt) ??
      cards.find((c) => normalizeCardCode(c.cardCode) === code) ??
      null;

    let apiHit: OptcgLookupCard | null = null;
    if (code) {
      try {
        apiHit = await lookupOptcgCardByCode(code, {
          preferLeader: req.cardType?.toLowerCase() === 'leader',
        });
      } catch {
        apiHit = null;
      }
    }

    const resolvedCardType =
      apiHit?.cardType ??
      ownedMatch?.cardType ??
      normalizeCardType(req.cardType);

    setCardSheetMode('create');
    setEditingCard(null);
    setCardSheetInitial({
      cardCode: apiHit?.cardCode ?? ownedMatch?.cardCode ?? code,
      cardName:
        apiHit?.cardName ??
        ownedMatch?.cardName ??
        (req.cardName && req.cardName !== code ? req.cardName : code),
      setCode:
        apiHit?.setCode ??
        ownedMatch?.setCode ??
        deriveSetCodeFromCardCode(code),
      setName: apiHit?.setName ?? ownedMatch?.setName ?? '',
      color: apiHit?.color ?? ownedMatch?.color ?? req.color ?? 'Red',
      cardType: resolvedCardType,
      rarity:
        apiHit?.rarity ??
        ownedMatch?.rarity ??
        (resolvedCardType === 'Leader' ? 'L' : 'C'),
      parallelArt: apiHit?.parallelArt ?? false,
      condition: 'NM',
      quantity: qty,
      unitPriceUsd: apiHit?.unitPriceUsd ?? ownedMatch?.unitPriceUsd ?? 0,
      costOrLife: apiHit?.costOrLife ?? ownedMatch?.costOrLife ?? 0,
      power: apiHit?.power ?? ownedMatch?.power ?? 0,
      counter: apiHit?.counter ?? ownedMatch?.counter ?? 0,
      notes: null,
      imageUrl:
        apiHit?.imageUrl ??
        ownedMatch?.imageUrl ??
        req.imageUrl ??
        getOptcgFallbackImageUrl(code),
    });
    setCardSheetOpen(true);
  };

  const handleCoachDeck = (deck: SavedDeck) => {
    setCoachPrefill({
      deckId: deck.id,
      prompt: `Review my "${deck.deckName}" (${deck.leaderCode}) decklist: analyze the curve, 2K counter count, missing cards priority, and suggest upgrades using cards I already own.`,
    });
    setActiveTab('coach');
  };

  const handleCoachMetaDeck = (deck: TournamentMetaDeck) => {
    setCoachPrefill({
      metaDeck: deck,
      prompt: `Analyze the tournament deck "${deck.deckName}" (${deck.leaderCode}) against my binder: how close am I to building it, what cards can I substitute from my collection, and how does it play?`,
    });
    setActiveTab('coach');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] dark:bg-[#0B101B]">
        <div className="flex items-center gap-3 text-sm text-slate-500 dark:text-slate-400">
          <Compass className="w-5 h-5 text-[#C81E2B] animate-spin" />
          <span>Connecting to Grand Line Vault...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate authError={authError} onClearError={() => setAuthError(null)} />;
  }

  const userInitial = (user.displayName || user.email || 'U').slice(0, 1).toUpperCase();

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] dark:bg-[#0B101B] text-slate-900 dark:text-slate-100">
      {/* Compact 3-zone top bar (52px mobile, 64px desktop) */}
      <header className="sticky top-0 z-30 h-[52px] md:h-16 bg-white/90 dark:bg-[#0B101B]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 pt-safe">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('collection')}
            className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <Compass className="w-5 h-5 text-[#C81E2B]" />
            <span>Grand Line Vault</span>
          </button>

          {/* Zone 2: 5 concise single-line text nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {(
              [
                ['collection', 'Collection'],
                ['lookup', 'Lookup'],
                ['decks', 'Saved Decks'],
                ['tournaments', 'Tournaments'],
                ['coach', 'AI Coach'],
              ] as const
            ).map(([tab, label]) => {
              const active = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    active
                      ? 'border-[#C81E2B] text-slate-900 dark:text-white font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single account control trigger */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((v) => !v)}
              aria-label="Account menu"
              aria-expanded={accountMenuOpen}
              className="min-h-[40px] min-w-[40px] px-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <span className="w-7 h-7 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center justify-center">
                  {userInitial}
                </span>
              )}
              <span className="hidden sm:inline text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[140px] truncate">
                {user.displayName || user.email}
              </span>
            </button>

            {accountMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setAccountMenuOpen(false)}
                />
                <div className="absolute right-0 mt-2 w-64 z-50 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-2 space-y-1">
                  <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {user.displayName || 'Signed In'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {user.email}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setDarkMode((v) => !v);
                      setAccountMenuOpen(false);
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                    <span>{darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      setAccountMenuOpen(false);
                      await signOutUser();
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl text-left text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2.5"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main viewport container */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-24 md:py-8">
        {activeTab === 'collection' && (
          <CollectionView
            cards={cards}
            loading={cardsLoading}
            onStepQuantity={handleStepCardQuantity}
            onSelectCard={openEditCard}
            onExportCsv={handleExportCsv}
            onOpenImport={() => setImportSheetOpen(true)}
            onOpenLookup={() => setActiveTab('lookup')}
            onOpenManualAdd={openManualAddCard}
          />
        )}

        {activeTab === 'lookup' && (
          <CardLookupView
            ownedCards={cards}
            initialQuery={pendingLookupQuery}
            onConsumeInitialQuery={() => setPendingLookupQuery(null)}
            onPickCardToAdd={openAddFromLookup}
            onOpenManualAdd={openManualAddCard}
          />
        )}

        {activeTab === 'decks' && (
          <DecksView
            userId={user.uid}
            decks={decks}
            ownedCards={cards}
            loading={decksLoading}
            onCreateDeck={openCreateDeck}
            onUpdateDeck={handleUpdateDeckInline}
            onDuplicateDeck={handleDuplicateDeck}
            onDeleteDeck={handleDeleteDeck}
            onQuickLookupCode={handleQuickLookup}
            onAddCardToVault={handleQuickAddToVault}
            onCoachDeck={handleCoachDeck}
          />
        )}

        {activeTab === 'tournaments' && (
          <TournamentsView
            userId={user.uid}
            ownedCards={cards}
            onSaveMetaDeck={handleSaveMetaDeckToFirestore}
            onCoachMetaDeck={handleCoachMetaDeck}
            onQuickLookupCode={handleQuickLookup}
          />
        )}

        {activeTab === 'coach' && (
          <CoachView
            cards={cards}
            decks={decks}
            prefill={coachPrefill}
            onConsumePrefill={() => setCoachPrefill(null)}
          />
        )}
      </main>

      {/* Mobile fixed bottom tab bar (thumb zone, 60px + safe area) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#0B101B]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-[60px]">
          {(
            [
              ['collection', 'Binder', Layers],
              ['lookup', 'Lookup', Search],
              ['decks', 'Decks', Swords],
              ['tournaments', 'Meta', Trophy],
              ['coach', 'Coach', MessageSquareText],
            ] as const
          ).map(([tab, label, Icon]) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? 'text-[#C81E2B]'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
                <span className="text-[10px] font-medium tracking-tight">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast confirmation */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium shadow-lg whitespace-nowrap"
        >
          {toast}
        </div>
      )}

      {/* Card Add / Edit Sheet */}
      <CardFormSheet
        open={cardSheetOpen}
        mode={cardSheetMode}
        initialValue={cardSheetInitial}
        existingCard={editingCard}
        duplicateCard={duplicateForCreate}
        onClose={() => setCardSheetOpen(false)}
        onSubmit={handleSaveCard}
        onIncrementDuplicate={handleIncrementDuplicate}
        onDelete={handleDeleteCard}
      />

      {/* New Deck Creation Sheet */}
      <DeckFormSheet
        open={deckSheetOpen}
        mode="create"
        initialValue={deckSheetInitial}
        ownedCards={cards}
        onClose={() => setDeckSheetOpen(false)}
        onSubmit={handleCreateDeckSubmit}
      />

      {/* Collection Import Sheet */}
      <ImportCollectionSheet
        open={importSheetOpen}
        existingCards={cards}
        onClose={() => setImportSheetOpen(false)}
        onConfirmImport={handleImportCollection}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
