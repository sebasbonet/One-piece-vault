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
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, FIREBASE_PROJECT_ID, NAMED_DATABASE_ID } from '../firebase';
import {
  clampInt,
  DOC_ID_REGEX,
  normalizeCardCode,
  sanitizeDocId,
} from '../utils/validators';
import {
  normalizeDateString,
  parseDeckStringCards,
  sortBatchesNewestFirst,
  type StoredTournamentBatch,
  type UploadedTournamentDeck,
} from '../utils/tournamentJsonParser';

export const TOURNAMENT_BATCHES_SUBCOLLECTION = 'tournament_batches';
const MAX_DECKS_PER_DOC = 250;

export const FIREBASE_CONSOLE_RULES_URL = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${NAMED_DATABASE_ID}/security/rules`;

export const TOURNAMENT_BATCHES_RULE_SNIPPET = `match /tournament_batches/{batchId} {
  allow read: if request.auth != null && request.auth.uid == userId;
  allow create: if request.auth != null
    && request.auth.uid == userId
    && batchId.matches('^[a-zA-Z0-9_-]{1,128}$')
    && request.resource.data.keys().hasOnly([
      'userId', 'fileName', 'uploadDate', 'uploadedAt',
      'totalInFile', 'addedCount', 'skippedDuplicates',
      'decks', 'createdAt', 'updatedAt'
    ])
    && request.resource.data.userId == request.auth.uid
    && request.resource.data.fileName is string
    && request.resource.data.fileName.size() >= 1
    && request.resource.data.fileName.size() <= 200
    && request.resource.data.uploadDate is string
    && request.resource.data.uploadDate.matches('^\\\\d{4}-\\\\d{2}-\\\\d{2}$')
    && request.resource.data.uploadedAt is string
    && request.resource.data.uploadedAt.size() <= 40
    && request.resource.data.totalInFile is int
    && request.resource.data.addedCount is int
    && request.resource.data.skippedDuplicates is int
    && request.resource.data.decks is list
    && request.resource.data.decks.size() >= 1
    && request.resource.data.decks.size() <= 250;
  allow update: if request.auth != null
    && request.auth.uid == userId
    && request.resource.data.userId == resource.data.userId
    && request.resource.data.createdAt == resource.data.createdAt
    && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['uploadDate', 'updatedAt'])
    && request.resource.data.uploadDate is string
    && request.resource.data.uploadDate.matches('^\\\\d{4}-\\\\d{2}-\\\\d{2}$');
  allow delete: if request.auth != null && request.auth.uid == userId;
}`;

interface CompactCloudDeck {
  id: string;
  url: string;
  title: string;
  deckName: string;
  leaderCode: string;
  leaderName: string;
  colors: string;
  formatTag: string;
  region: string;
  tournament: string;
  placement: string;
  deckString: string;
}

export function isFirestorePermissionDenied(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code).toLowerCase()
      : '';
  if (code.includes('permission-denied') || code.includes('permission_denied')) {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission-denied') ||
    msg.includes('permission_denied')
  );
}

function serializeDeckForCloud(deck: UploadedTournamentDeck): CompactCloudDeck {
  const deckString =
    (deck.deckString || '').trim() ||
    deck.cards.map((c) => `${c.quantity}x${normalizeCardCode(c.cardCode)}`).join(';') + ';';

  return {
    id: String(deck.id || '').slice(0, 140),
    url: String(deck.url || '').slice(0, 300),
    title: String(deck.title || '').slice(0, 160),
    deckName: String(deck.deckName || '').slice(0, 120),
    leaderCode: normalizeCardCode(deck.leaderCode || '').slice(0, 24),
    leaderName: String(deck.leaderName || '').slice(0, 100),
    colors: String(deck.colors || 'Multi').slice(0, 40),
    formatTag: String(deck.formatTag || 'OPTCG').slice(0, 40),
    region: String(deck.region || 'Unknown').slice(0, 40),
    tournament: String(deck.tournament || '').slice(0, 140),
    placement: String(deck.placement || 'Top Cut').slice(0, 60),
    deckString: deckString.slice(0, 1400),
  };
}

function deserializeDeckFromCloud(
  raw: Record<string, unknown>,
  batchId: string,
  uploadDate: string,
  uploadedAt: string,
  fileName: string,
  index: number,
): UploadedTournamentDeck | null {
  const deckString = typeof raw.deckString === 'string' ? raw.deckString.trim() : '';
  const cards = deckString ? parseDeckStringCards(deckString) : [];
  if (cards.length === 0) return null;

  const leaderCode = normalizeCardCode(
    typeof raw.leaderCode === 'string' && raw.leaderCode.trim()
      ? raw.leaderCode
      : cards[0].cardCode,
  );

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `${batchId}-${leaderCode}-${index}`,
    url: typeof raw.url === 'string' ? raw.url.trim() : '',
    title: typeof raw.title === 'string' ? raw.title.trim() : `${leaderCode} Decklist`,
    deckName: typeof raw.deckName === 'string' ? raw.deckName.trim() : leaderCode,
    leaderCode,
    leaderName: typeof raw.leaderName === 'string' ? raw.leaderName.trim() : leaderCode,
    colors: typeof raw.colors === 'string' ? raw.colors.trim() : 'Multi',
    formatTag: typeof raw.formatTag === 'string' ? raw.formatTag.trim() : 'OPTCG',
    region: typeof raw.region === 'string' ? raw.region.trim() : 'Unknown',
    tournament: typeof raw.tournament === 'string' ? raw.tournament.trim() : '',
    placement: typeof raw.placement === 'string' ? raw.placement.trim() : 'Top Cut',
    deckString,
    cards,
    uploadBatchId: batchId,
    uploadDate,
    uploadedAt,
    sourceFileName: fileName,
  };
}

function mapCloudBatchDoc(
  snap: QueryDocumentSnapshot<DocumentData>,
): StoredTournamentBatch | null {
  const data = snap.data();
  const fileName = String(data.fileName ?? 'uploaded_tournaments.json').slice(0, 200);
  const uploadDate = normalizeDateString(
    typeof data.uploadDate === 'string' ? data.uploadDate : null,
  );
  const uploadedAt =
    typeof data.uploadedAt === 'string' && data.uploadedAt
      ? data.uploadedAt
      : new Date().toISOString();

  const rawDecks = Array.isArray(data.decks) ? data.decks : [];
  const decks: UploadedTournamentDeck[] = [];
  for (let i = 0; i < rawDecks.length; i++) {
    const item = rawDecks[i];
    if (!item || typeof item !== 'object') continue;
    const mapped = deserializeDeckFromCloud(
      item as Record<string, unknown>,
      snap.id,
      uploadDate,
      uploadedAt,
      fileName,
      i,
    );
    if (mapped) decks.push(mapped);
  }

  if (decks.length === 0) return null;

  return {
    id: snap.id,
    fileName,
    uploadDate,
    uploadedAt,
    isDefaultSample: false,
    totalInFile: clampInt(Number(data.totalInFile ?? decks.length), 1, 5000),
    addedCount: clampInt(Number(data.addedCount ?? decks.length), 1, 5000),
    skippedDuplicates: clampInt(Number(data.skippedDuplicates ?? 0), 0, 5000),
    decks,
  };
}

export function subscribeUserTournamentBatches(
  uid: string,
  onData: (batches: StoredTournamentBatch[]) => void,
  onPermissionDenied: () => void,
  onError: (message: string) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'users', uid, TOURNAMENT_BATCHES_SUBCOLLECTION),
    limit(200),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const parsed: StoredTournamentBatch[] = [];
      for (const snap of snapshot.docs) {
        const mapped = mapCloudBatchDoc(snap);
        if (mapped) parsed.push(mapped);
      }
      onData(sortBatchesNewestFirst(parsed));
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        onPermissionDenied();
        return;
      }
      onError(error instanceof Error ? error.message : 'Unable to sync tournament uploads.');
    },
  );
}

/**
 * Persists a tournament upload batch to Firestore `/users/{uid}/tournament_batches/{batchId}`.
 * Automatically splits very large files (>250 decks) across sequential docs so every
 * Firestore document stays comfortably below the 1 MiB limit.
 */
export async function saveTournamentBatchToCloud(
  uid: string,
  batch: StoredTournamentBatch,
): Promise<string[]> {
  if (batch.decks.length === 0) return [];

  const totalChunks = Math.ceil(batch.decks.length / MAX_DECKS_PER_DOC);
  const savedIds: string[] = [];

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    const slice = batch.decks.slice(
      chunkIdx * MAX_DECKS_PER_DOC,
      (chunkIdx + 1) * MAX_DECKS_PER_DOC,
    );
    if (slice.length === 0) continue;

    const rawId =
      totalChunks === 1 ? batch.id : `${batch.id}_p${chunkIdx + 1}`;
    const docId = sanitizeDocId(rawId);
    if (!DOC_ID_REGEX.test(docId)) {
      throw new Error('Invalid tournament batch document ID.');
    }

    const chunkFileName = (
      totalChunks === 1
        ? batch.fileName
        : `${batch.fileName} (part ${chunkIdx + 1}/${totalChunks})`
    ).slice(0, 200);

    const now = serverTimestamp();
    const payload = {
      userId: uid,
      fileName: chunkFileName,
      uploadDate: normalizeDateString(batch.uploadDate),
      uploadedAt: String(batch.uploadedAt || new Date().toISOString()).slice(0, 40),
      totalInFile: clampInt(batch.totalInFile || slice.length, 1, 5000),
      addedCount: clampInt(slice.length, 1, 5000),
      skippedDuplicates: clampInt(chunkIdx === 0 ? batch.skippedDuplicates : 0, 0, 5000),
      decks: slice.map(serializeDeckForCloud),
      createdAt: now,
      updatedAt: now,
    };

    await setDoc(
      doc(db, 'users', uid, TOURNAMENT_BATCHES_SUBCOLLECTION, docId),
      payload,
    );
    savedIds.push(docId);
  }

  return savedIds;
}

export async function updateTournamentBatchDateInCloud(
  uid: string,
  batchId: string,
  nextDate: string,
): Promise<void> {
  const docId = sanitizeDocId(batchId);
  await updateDoc(
    doc(db, 'users', uid, TOURNAMENT_BATCHES_SUBCOLLECTION, docId),
    {
      uploadDate: normalizeDateString(nextDate),
      updatedAt: serverTimestamp(),
    },
  );
}

export async function deleteTournamentBatchInCloud(
  uid: string,
  batchId: string,
): Promise<void> {
  const docId = sanitizeDocId(batchId);
  await deleteDoc(
    doc(db, 'users', uid, TOURNAMENT_BATCHES_SUBCOLLECTION, docId),
  );
}
