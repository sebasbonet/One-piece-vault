import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { SavedDeck, SavedDeckInput, VaultCard, VaultCardInput } from '../types';
import {
  clampInt,
  DOC_ID_REGEX,
  generateCardDocId,
  generateDeckDocId,
  normalizeCardCode,
  normalizeCardRarity,
  normalizeCardType,
  normalizeCondition,
  normalizeDeckCardEntryFromFirestore,
  normalizeDeckTier,
  sanitizeSafeHttpUrl,
  serializeDeckCardEntryForFirestore,
  validateCardInput,
  validateDeckInput,
} from '../utils/validators';

function mapCardDoc(snap: QueryDocumentSnapshot<DocumentData>): VaultCard {
  const data = snap.data();
  return {
    id: snap.id,
    userId: String(data.userId ?? ''),
    cardCode: String(data.cardCode ?? ''),
    cardName: String(data.cardName ?? ''),
    setCode: String(data.setCode ?? ''),
    setName: String(data.setName ?? ''),
    color: String(data.color ?? ''),
    cardType: normalizeCardType(typeof data.cardType === 'string' ? data.cardType : null),
    rarity: normalizeCardRarity(typeof data.rarity === 'string' ? data.rarity : null),
    parallelArt: Boolean(data.parallelArt),
    condition: normalizeCondition(typeof data.condition === 'string' ? data.condition : null),
    quantity: clampInt(Number(data.quantity ?? 1), 1, 999),
    unitPriceUsd: Number.isFinite(Number(data.unitPriceUsd)) ? Number(data.unitPriceUsd) : 0,
    costOrLife: clampInt(Number(data.costOrLife ?? 0), 0, 20),
    power: clampInt(Number(data.power ?? 0), 0, 30000),
    counter: clampInt(Number(data.counter ?? 0), 0, 10000),
    notes: typeof data.notes === 'string' ? data.notes : null,
    imageUrl: typeof data.imageUrl === 'string' ? sanitizeSafeHttpUrl(data.imageUrl) : null,
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

function mapDeckDoc(snap: QueryDocumentSnapshot<DocumentData>): SavedDeck {
  const data = snap.data();
  const rawCards = Array.isArray(data.cards) ? data.cards : [];
  return {
    id: snap.id,
    userId: String(data.userId ?? ''),
    deckName: String(data.deckName ?? 'Untitled Deck'),
    leaderCode: normalizeCardCode(String(data.leaderCode ?? '')),
    leaderName: String(data.leaderName ?? ''),
    colors: String(data.colors ?? ''),
    tier: normalizeDeckTier(typeof data.tier === 'string' ? data.tier : null),
    tournament: String(data.tournament ?? ''),
    placement: String(data.placement ?? ''),
    formatTag: String(data.formatTag ?? ''),
    winRatePercent: Number.isFinite(Number(data.winRatePercent)) ? Number(data.winRatePercent) : 0,
    metaSharePercent: Number.isFinite(Number(data.metaSharePercent))
      ? Number(data.metaSharePercent)
      : 0,
    strategy: String(data.strategy ?? ''),
    cards: rawCards.map(normalizeDeckCardEntryFromFirestore),
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

export function subscribeUserCards(
  uid: string,
  onData: (cards: VaultCard[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/cards`;
  const q = query(collection(db, 'users', uid, 'cards'), limit(1000));

  return onSnapshot(
    q,
    (snapshot) => {
      const cards = snapshot.docs.map(mapCardDoc);
      onData(cards);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeUserDecks(
  uid: string,
  onData: (decks: SavedDeck[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/saved_decks`;
  const q = query(collection(db, 'users', uid, 'saved_decks'), limit(200));

  return onSnapshot(
    q,
    (snapshot) => {
      const decks = snapshot.docs.map(mapDeckDoc);
      onData(decks);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createCard(uid: string, input: VaultCardInput): Promise<string> {
  const { valid, errors, sanitized } = validateCardInput(input);
  if (!valid) {
    throw new Error(errors.join(' '));
  }

  const cardId = generateCardDocId(sanitized.cardCode, sanitized.parallelArt, sanitized.condition);
  if (!DOC_ID_REGEX.test(cardId)) {
    throw new Error('Generated card ID failed validation.');
  }

  const path = `users/${uid}/cards/${cardId}`;
  const now = serverTimestamp();

  // Strictly adhere to Firestore hasOnly rule keys (17 required + 2 optional)
  const payload: Record<string, unknown> = {
    userId: uid,
    cardCode: sanitized.cardCode,
    cardName: sanitized.cardName,
    setCode: sanitized.setCode,
    setName: sanitized.setName,
    color: sanitized.color,
    cardType: sanitized.cardType,
    rarity: sanitized.rarity,
    parallelArt: sanitized.parallelArt,
    condition: sanitized.condition,
    quantity: sanitized.quantity,
    unitPriceUsd: sanitized.unitPriceUsd,
    costOrLife: sanitized.costOrLife,
    power: sanitized.power,
    counter: sanitized.counter,
    notes: sanitized.notes,
    imageUrl: sanitized.imageUrl,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'users', uid, 'cards', cardId), payload);
    return cardId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Quantity stepper update: ONLY modifies `quantity` and `updatedAt` (preserves `createdAt`).
 * Deletes the document cleanly if quantity drops below 1.
 */
export async function updateCardQuantity(
  uid: string,
  cardId: string,
  nextQuantity: number,
): Promise<'updated' | 'deleted'> {
  const path = `users/${uid}/cards/${cardId}`;
  const ref = doc(db, 'users', uid, 'cards', cardId);

  if (nextQuantity < 1) {
    try {
      await deleteDoc(ref);
      return 'deleted';
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  const clamped = clampInt(nextQuantity, 1, 999);
  try {
    await updateDoc(ref, {
      quantity: clamped,
      updatedAt: serverTimestamp(),
    });
    return 'updated';
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Full card edit update: preserves `userId` and `createdAt` untouched, updates `updatedAt`.
 */
export async function updateCardDetails(
  uid: string,
  cardId: string,
  input: VaultCardInput,
): Promise<void> {
  const { valid, errors, sanitized } = validateCardInput(input);
  if (!valid) {
    throw new Error(errors.join(' '));
  }

  const path = `users/${uid}/cards/${cardId}`;
  const payload: Record<string, unknown> = {
    cardCode: sanitized.cardCode,
    cardName: sanitized.cardName,
    setCode: sanitized.setCode,
    setName: sanitized.setName,
    color: sanitized.color,
    cardType: sanitized.cardType,
    rarity: sanitized.rarity,
    parallelArt: sanitized.parallelArt,
    condition: sanitized.condition,
    quantity: sanitized.quantity,
    unitPriceUsd: sanitized.unitPriceUsd,
    costOrLife: sanitized.costOrLife,
    power: sanitized.power,
    counter: sanitized.counter,
    notes: sanitized.notes,
    imageUrl: sanitized.imageUrl,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'users', uid, 'cards', cardId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCard(uid: string, cardId: string): Promise<void> {
  const path = `users/${uid}/cards/${cardId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'cards', cardId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface BatchImportSummary {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
}

/**
 * Batch-imports card entries into /users/{uid}/cards in <= 400-op Firestore batches.
 * Strictly obeys hasOnly keys (17 required + 2 optional), DOC_ID_REGEX, and preserves
 * `userId` & `createdAt` unchanged on updates.
 */
export async function batchImportCards(
  uid: string,
  incoming: VaultCardInput[],
  existingCards: VaultCard[],
  mode: 'merge_add' | 'merge_overwrite' | 'replace_all',
  onProgress?: (completedOps: number, totalOps: number) => void,
): Promise<BatchImportSummary> {
  type PendingOp =
    | { kind: 'set'; cardId: string; payload: Record<string, unknown> }
    | { kind: 'update'; cardId: string; payload: Record<string, unknown> }
    | { kind: 'delete'; cardId: string };

  const existingByStack = new Map<string, VaultCard>();
  for (const c of existingCards) {
    const key = `${normalizeCardCode(c.cardCode)}::${c.parallelArt ? '1' : '0'}::${c.condition}`;
    if (!existingByStack.has(key)) {
      existingByStack.set(key, c);
    }
  }

  const ops: PendingOp[] = [];
  const touchedExistingIds = new Set<string>();
  let created = 0;
  let updated = 0;
  let deleted = 0;
  let unchanged = 0;

  for (let i = 0; i < incoming.length; i++) {
    const check = validateCardInput(incoming[i]);
    if (!check.valid) continue;
    const s = check.sanitized;
    const stackKey = `${normalizeCardCode(s.cardCode)}::${s.parallelArt ? '1' : '0'}::${s.condition}`;
    const match = existingByStack.get(stackKey);

    if (match) {
      touchedExistingIds.add(match.id);
      if (mode === 'merge_add') {
        const nextQty = clampInt(match.quantity + s.quantity, 1, 999);
        if (nextQty === match.quantity) {
          unchanged++;
          continue;
        }
        ops.push({
          kind: 'update',
          cardId: match.id,
          payload: {
            quantity: nextQty,
            updatedAt: serverTimestamp(),
          },
        });
        updated++;
      } else {
        // merge_overwrite or replace_all: update details while preserving userId & createdAt
        ops.push({
          kind: 'update',
          cardId: match.id,
          payload: {
            cardCode: s.cardCode,
            cardName: s.cardName,
            setCode: s.setCode,
            setName: s.setName,
            color: s.color,
            cardType: s.cardType,
            rarity: s.rarity,
            parallelArt: s.parallelArt,
            condition: s.condition,
            quantity: s.quantity,
            unitPriceUsd: s.unitPriceUsd,
            costOrLife: s.costOrLife,
            power: s.power,
            counter: s.counter,
            notes: s.notes,
            imageUrl: s.imageUrl,
            updatedAt: serverTimestamp(),
          },
        });
        updated++;
      }
    } else {
      const cardId = generateCardDocId(s.cardCode, s.parallelArt, s.condition);
      if (!DOC_ID_REGEX.test(cardId)) continue;
      const now = serverTimestamp();
      ops.push({
        kind: 'set',
        cardId,
        payload: {
          userId: uid,
          cardCode: s.cardCode,
          cardName: s.cardName,
          setCode: s.setCode,
          setName: s.setName,
          color: s.color,
          cardType: s.cardType,
          rarity: s.rarity,
          parallelArt: s.parallelArt,
          condition: s.condition,
          quantity: s.quantity,
          unitPriceUsd: s.unitPriceUsd,
          costOrLife: s.costOrLife,
          power: s.power,
          counter: s.counter,
          notes: s.notes,
          imageUrl: s.imageUrl,
          createdAt: now,
          updatedAt: now,
        },
      });
      created++;
    }
  }

  if (mode === 'replace_all') {
    for (const existing of existingCards) {
      if (!touchedExistingIds.has(existing.id)) {
        ops.push({ kind: 'delete', cardId: existing.id });
        deleted++;
      }
    }
  }

  const totalOps = ops.length;
  onProgress?.(0, totalOps);

  const CHUNK_SIZE = 400;
  let completed = 0;

  for (let start = 0; start < ops.length; start += CHUNK_SIZE) {
    const slice = ops.slice(start, start + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const op of slice) {
      const ref = doc(db, 'users', uid, 'cards', op.cardId);
      if (op.kind === 'set') {
        batch.set(ref, op.payload);
      } else if (op.kind === 'update') {
        batch.update(ref, op.payload);
      } else {
        batch.delete(ref);
      }
    }

    try {
      await batch.commit();
      completed += slice.length;
      onProgress?.(completed, totalOps);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/cards`);
    }
  }

  return { created, updated, deleted, unchanged };
}

export async function createDeck(uid: string, input: SavedDeckInput): Promise<string> {
  const { valid, errors, sanitized } = validateDeckInput(input);
  if (!valid) {
    throw new Error(errors.join(' '));
  }

  const deckId = generateDeckDocId(sanitized.leaderCode, sanitized.deckName);
  if (!DOC_ID_REGEX.test(deckId)) {
    throw new Error('Generated deck ID failed validation.');
  }

  const path = `users/${uid}/saved_decks/${deckId}`;
  const now = serverTimestamp();

  // Strictly exact 15 keys required by Firestore security rules
  const payload = {
    userId: uid,
    deckName: sanitized.deckName,
    leaderCode: sanitized.leaderCode,
    leaderName: sanitized.leaderName,
    colors: sanitized.colors,
    tier: sanitized.tier,
    tournament: sanitized.tournament,
    placement: sanitized.placement,
    formatTag: sanitized.formatTag,
    winRatePercent: sanitized.winRatePercent,
    metaSharePercent: sanitized.metaSharePercent,
    strategy: sanitized.strategy,
    cards: sanitized.cards.map(serializeDeckCardEntryForFirestore),
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'users', uid, 'saved_decks', deckId), payload);
    return deckId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Deck update: preserves `userId` and `createdAt` unchanged, updates `updatedAt`.
 */
export async function updateDeck(
  uid: string,
  deckId: string,
  input: SavedDeckInput,
): Promise<void> {
  const { valid, errors, sanitized } = validateDeckInput(input);
  if (!valid) {
    throw new Error(errors.join(' '));
  }

  const path = `users/${uid}/saved_decks/${deckId}`;
  const payload = {
    deckName: sanitized.deckName,
    leaderCode: sanitized.leaderCode,
    leaderName: sanitized.leaderName,
    colors: sanitized.colors,
    tier: sanitized.tier,
    tournament: sanitized.tournament,
    placement: sanitized.placement,
    formatTag: sanitized.formatTag,
    winRatePercent: sanitized.winRatePercent,
    metaSharePercent: sanitized.metaSharePercent,
    strategy: sanitized.strategy,
    cards: sanitized.cards.map(serializeDeckCardEntryForFirestore),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'users', uid, 'saved_decks', deckId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDeck(uid: string, deckId: string): Promise<void> {
  const path = `users/${uid}/saved_decks/${deckId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'saved_decks', deckId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
