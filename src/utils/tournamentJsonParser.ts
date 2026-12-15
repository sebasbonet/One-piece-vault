import type {
  DeckCardEntry,
  DeckTier,
  TournamentMetaDeck,
  VaultCard,
} from '../types';
import { getOptcgFallbackImageUrl } from '../services/optcgService';
import { clampInt, normalizeCardCode } from './validators';

export interface RawTournamentJsonCard {
  code?: unknown;
  cardCode?: unknown;
  qty?: unknown;
  quantity?: unknown;
  name?: unknown;
  cardName?: unknown;
}

export interface RawTournamentJsonItem {
  url?: unknown;
  title?: unknown;
  deckString?: unknown;
  cards?: unknown;
  tournament?: unknown;
  placement?: unknown;
  region?: unknown;
  format?: unknown;
}

export interface UploadedTournamentDeck {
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
  cards: DeckCardEntry[];
  uploadBatchId?: string;
  uploadDate?: string; // YYYY-MM-DD (local date)
  uploadedAt?: string; // ISO timestamp
  sourceFileName?: string;
}

export interface ConsensusCardStat {
  cardCode: string;
  cardName: string;
  listsPlaying: number;
  totalLists: number;
  inclusionPercent: number;
  avgQty: number;
  mostCommonQty: number;
  isLeader: boolean;
}

export interface LeaderArchetypeGroup {
  leaderCode: string;
  leaderName: string;
  colors: string;
  formatTags: string[];
  regions: string[];
  count: number;
  metaSharePercent: number;
  tier: DeckTier;
  decks: UploadedTournamentDeck[];
  consensusCards: ConsensusCardStat[];
}

export interface StoredTournamentDataset {
  fileName: string;
  uploadedAt: string;
  isDefaultSample?: boolean;
  decks: UploadedTournamentDeck[];
}

export interface StoredTournamentBatch {
  id: string;
  fileName: string;
  uploadDate: string; // YYYY-MM-DD
  uploadedAt: string; // ISO timestamp
  isDefaultSample?: boolean;
  totalInFile: number;
  addedCount: number;
  skippedDuplicates: number;
  decks: UploadedTournamentDeck[];
  driveFileId?: string;
  driveModifiedTime?: string;
  driveMd5Checksum?: string | null;
}

export interface StoredTournamentDatabase {
  version: 2;
  batches: StoredTournamentBatch[];
}

export const TOURNAMENT_STORAGE_KEY = 'glv_uploaded_tournaments_v1';
export const TOURNAMENT_DB_STORAGE_KEY = 'glv_uploaded_tournaments_v2';
export const DEFAULT_TOURNAMENT_JSON_URL =
  '/assets/aistudio/gumgum_last_14_days_v1_efee6315.json';
export const DEFAULT_TOURNAMENT_FILE_NAME = 'gumgum_last_14_days_v1.json';

const IDB_NAME = 'glv_tournament_meta_db';
const IDB_STORE = 'kv';
const IDB_KEY = 'tournament_database_v2';

export function getLocalTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeDateString(raw?: string | null): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return getLocalTodayDateString();
}

export function isoToLocalDateString(iso?: string | null): string {
  if (!iso) return getLocalTodayDateString();
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) return iso.trim();
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return getLocalTodayDateString();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDisplayDate(yyyyMmDd?: string | null): string {
  if (!yyyyMmDd) return '';
  const m = yyyyMmDd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return yyyyMmDd;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return yyyyMmDd;
  return dt.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function getDateDaysAgoString(daysAgo: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - Math.max(0, daysAgo));
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeDeckDedupeKey(deck: UploadedTournamentDeck): string {
  const normalizedUrl = (deck.url || '').trim().toLowerCase().replace(/\/+$/, '');
  if (normalizedUrl) {
    return `url:${normalizedUrl}`;
  }
  const sortedCards = [...deck.cards]
    .map((c) => `${normalizeCardCode(c.cardCode)}:${c.quantity}`)
    .sort()
    .join(',');
  return `sig:${normalizeCardCode(deck.leaderCode)}|${deck.region}|${deck.formatTag}|${sortedCards}`;
}

export function sortBatchesNewestFirst(
  batches: StoredTournamentBatch[],
): StoredTournamentBatch[] {
  return [...batches].sort((a, b) => {
    if (a.uploadDate !== b.uploadDate) {
      return b.uploadDate.localeCompare(a.uploadDate);
    }
    return b.uploadedAt.localeCompare(a.uploadedAt);
  });
}

export interface DriveBatchProvenance {
  driveFileId: string;
  driveModifiedTime: string;
  driveMd5Checksum?: string | null;
}

export function mergeTournamentBatch(
  currentDb: StoredTournamentDatabase | null,
  incomingDecks: UploadedTournamentDeck[],
  options: {
    fileName: string;
    uploadDate?: string;
    uploadedAt?: string;
    isDefaultSample?: boolean;
    driveProvenance?: DriveBatchProvenance;
  },
): {
  db: StoredTournamentDatabase;
  batch: StoredTournamentBatch | null;
  addedCount: number;
  skippedDuplicates: number;
  replacedSample: boolean;
} {
  const existingBatches = currentDb?.batches ?? [];
  const onlySamplePresent =
    !options.isDefaultSample &&
    existingBatches.length > 0 &&
    existingBatches.every((b) => Boolean(b.isDefaultSample));

  const keptBatches = onlySamplePresent ? [] : existingBatches;

  const existingKeys = new Set<string>();
  for (const batch of keptBatches) {
    for (const d of batch.decks) {
      existingKeys.add(computeDeckDedupeKey(d));
    }
  }

  const uploadDate = normalizeDateString(options.uploadDate);
  const uploadedAt = options.uploadedAt || new Date().toISOString();
  const batchId = `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const addedDecks: UploadedTournamentDeck[] = [];
  let skippedDuplicates = 0;

  for (let i = 0; i < incomingDecks.length; i++) {
    const deck = incomingDecks[i];
    const key = computeDeckDedupeKey(deck);
    if (existingKeys.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existingKeys.add(key);
    addedDecks.push({
      ...deck,
      id: `${batchId}-${deck.leaderCode}-${i}`,
      uploadBatchId: batchId,
      uploadDate,
      uploadedAt,
      sourceFileName: options.fileName,
    });
  }

  if (addedDecks.length === 0) {
    return {
      db: {
        version: 2,
        batches: sortBatchesNewestFirst(keptBatches),
      },
      batch: null,
      addedCount: 0,
      skippedDuplicates,
      replacedSample: false,
    };
  }

  const newBatch: StoredTournamentBatch = {
    id: batchId,
    fileName: options.fileName,
    uploadDate,
    uploadedAt,
    isDefaultSample: Boolean(options.isDefaultSample),
    totalInFile: incomingDecks.length,
    addedCount: addedDecks.length,
    skippedDuplicates,
    decks: addedDecks,
    ...(options.driveProvenance
      ? {
          driveFileId: options.driveProvenance.driveFileId,
          driveModifiedTime: options.driveProvenance.driveModifiedTime,
          driveMd5Checksum: options.driveProvenance.driveMd5Checksum ?? null,
        }
      : {}),
  };

  return {
    db: {
      version: 2,
      batches: sortBatchesNewestFirst([newBatch, ...keptBatches]),
    },
    batch: newBatch,
    addedCount: addedDecks.length,
    skippedDuplicates,
    replacedSample: onlySamplePresent,
  };
}

/**
 * Applies a JSON file pulled from Google Drive into the local tournament archive.
 * If a previous revision of the same `driveFileId` already exists locally, that
 * prior batch is replaced cleanly while preserving all other batches and skipping
 * duplicates across other batches.
 */
export function applyDriveBatchRevision(
  currentDb: StoredTournamentDatabase | null,
  incomingDecks: UploadedTournamentDeck[],
  options: {
    fileName: string;
    uploadDate?: string;
    uploadedAt?: string;
    driveProvenance: DriveBatchProvenance;
  },
): {
  db: StoredTournamentDatabase;
  batch: StoredTournamentBatch | null;
  addedCount: number;
  skippedDuplicates: number;
  wasRevisionUpdate: boolean;
} {
  const existingBatches = currentDb?.batches ?? [];
  const priorBatch = existingBatches.find(
    (b) =>
      b.driveFileId === options.driveProvenance.driveFileId ||
      (!b.isDefaultSample &&
        !b.driveFileId &&
        b.fileName.toLowerCase() === options.fileName.toLowerCase()),
  );

  const dbWithoutPrior: StoredTournamentDatabase | null = priorBatch
    ? {
        version: 2,
        batches: existingBatches.filter((b) => b.id !== priorBatch.id),
      }
    : currentDb;

  const merged = mergeTournamentBatch(dbWithoutPrior, incomingDecks, {
    fileName: options.fileName,
    uploadDate: options.uploadDate,
    uploadedAt: options.uploadedAt,
    isDefaultSample: false,
    driveProvenance: options.driveProvenance,
  });

  // If every deck in this Drive file already exists in another local batch,
  // still update the existing matching batch's Drive stamp (or retain prior) so status becomes Applied.
  if (merged.addedCount === 0 && priorBatch) {
    const stampedPrior: StoredTournamentBatch = {
      ...priorBatch,
      fileName: options.fileName,
      driveFileId: options.driveProvenance.driveFileId,
      driveModifiedTime: options.driveProvenance.driveModifiedTime,
      driveMd5Checksum: options.driveProvenance.driveMd5Checksum ?? null,
    };
    return {
      db: {
        version: 2,
        batches: sortBatchesNewestFirst([
          stampedPrior,
          ...existingBatches.filter((b) => b.id !== priorBatch.id),
        ]),
      },
      batch: stampedPrior,
      addedCount: 0,
      skippedDuplicates: merged.skippedDuplicates,
      wasRevisionUpdate: true,
    };
  }

  return {
    db: merged.db,
    batch: merged.batch,
    addedCount: merged.addedCount,
    skippedDuplicates: merged.skippedDuplicates,
    wasRevisionUpdate: Boolean(priorBatch),
  };
}

export function linkBatchToDriveFile(
  db: StoredTournamentDatabase,
  batchId: string,
  driveProvenance: DriveBatchProvenance,
  fileName?: string,
): StoredTournamentDatabase {
  return {
    version: 2,
    batches: db.batches.map((b) =>
      b.id === batchId
        ? {
            ...b,
            fileName: fileName ?? b.fileName,
            driveFileId: driveProvenance.driveFileId,
            driveModifiedTime: driveProvenance.driveModifiedTime,
            driveMd5Checksum: driveProvenance.driveMd5Checksum ?? null,
          }
        : b,
    ),
  };
}

export function serializeBatchToTournamentJson(batch: StoredTournamentBatch): string {
  const payload = batch.decks.map((d) => ({
    url: d.url,
    title: d.title,
    format: d.formatTag,
    region: d.region,
    tournament: d.tournament,
    placement: d.placement,
    deckString:
      d.deckString ||
      d.cards.map((c) => `${c.quantity}x${normalizeCardCode(c.cardCode)}`).join(';') + ';',
    cards: d.cards.map((c) => ({
      code: normalizeCardCode(c.cardCode),
      qty: c.quantity,
      name: c.cardName,
    })),
  }));
  return JSON.stringify(payload, null, 2);
}

export function updateBatchUploadDate(
  db: StoredTournamentDatabase,
  batchId: string,
  nextDate: string,
): StoredTournamentDatabase {
  const normalizedDate = normalizeDateString(nextDate);
  const nextBatches = db.batches.map((b) => {
    if (b.id !== batchId) return b;
    return {
      ...b,
      uploadDate: normalizedDate,
      decks: b.decks.map((d) => ({ ...d, uploadDate: normalizedDate })),
    };
  });
  return {
    version: 2,
    batches: sortBatchesNewestFirst(nextBatches),
  };
}

export function removeBatchFromDatabase(
  db: StoredTournamentDatabase,
  batchId: string,
): StoredTournamentDatabase {
  return {
    version: 2,
    batches: db.batches.filter((b) => b.id !== batchId),
  };
}

export function flattenDatabaseDecks(
  db: StoredTournamentDatabase | null,
): UploadedTournamentDeck[] {
  if (!db) return [];
  const all: UploadedTournamentDeck[] = [];
  for (const batch of db.batches) {
    for (const d of batch.decks) {
      all.push({
        ...d,
        uploadBatchId: batch.id,
        uploadDate: batch.uploadDate,
        uploadedAt: batch.uploadedAt,
        sourceFileName: batch.fileName,
      });
    }
  }
  return all;
}

function openTournamentIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openTournamentIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<boolean> {
  const db = await openTournamentIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openTournamentIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function isValidV2Database(candidate: unknown): candidate is StoredTournamentDatabase {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as StoredTournamentDatabase;
  return obj.version === 2 && Array.isArray(obj.batches);
}

export async function saveTournamentDatabase(
  db: StoredTournamentDatabase,
): Promise<void> {
  await idbSet(IDB_KEY, db);
  try {
    const serialized = JSON.stringify(db);
    // Keep localStorage mirror only when comfortably under quota; IndexedDB holds full archive
    if (serialized.length < 2_500_000) {
      window.localStorage.setItem(TOURNAMENT_DB_STORAGE_KEY, serialized);
    } else {
      window.localStorage.removeItem(TOURNAMENT_DB_STORAGE_KEY);
    }
    window.localStorage.removeItem(TOURNAMENT_STORAGE_KEY);
  } catch {
    // IndexedDB already persisted the growing archive
  }
}

export async function loadTournamentDatabase(): Promise<StoredTournamentDatabase | null> {
  // 1. Primary: IndexedDB
  const fromIdb = await idbGet<StoredTournamentDatabase>(IDB_KEY);
  if (isValidV2Database(fromIdb) && fromIdb.batches.length > 0) {
    return {
      version: 2,
      batches: sortBatchesNewestFirst(fromIdb.batches),
    };
  }

  // 2. Fallback: v2 localStorage
  try {
    const rawV2 = window.localStorage.getItem(TOURNAMENT_DB_STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (isValidV2Database(parsed) && parsed.batches.length > 0) {
        const sorted: StoredTournamentDatabase = {
          version: 2,
          batches: sortBatchesNewestFirst(parsed.batches),
        };
        await idbSet(IDB_KEY, sorted);
        return sorted;
      }
    }
  } catch {
    // Ignore corrupt v2 local cache
  }

  // 3. Automatic migration from legacy v1 single-dataset storage
  try {
    const rawV1 = window.localStorage.getItem(TOURNAMENT_STORAGE_KEY);
    if (rawV1) {
      const legacy = JSON.parse(rawV1) as StoredTournamentDataset;
      if (legacy && Array.isArray(legacy.decks) && legacy.decks.length > 0) {
        const uploadDate = isoToLocalDateString(legacy.uploadedAt);
        const migrated = mergeTournamentBatch(null, legacy.decks, {
          fileName: legacy.fileName || 'uploaded_tournaments.json',
          uploadDate,
          uploadedAt: legacy.uploadedAt || new Date().toISOString(),
          isDefaultSample: Boolean(legacy.isDefaultSample),
        });
        await saveTournamentDatabase(migrated.db);
        return migrated.db;
      }
    }
  } catch {
    // Ignore corrupt v1 local cache
  }

  return null;
}

export async function clearTournamentDatabase(): Promise<void> {
  await idbDelete(IDB_KEY);
  try {
    window.localStorage.removeItem(TOURNAMENT_DB_STORAGE_KEY);
    window.localStorage.removeItem(TOURNAMENT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

const COLOR_LETTER_MAP: Record<string, string> = {
  R: 'Red',
  G: 'Green',
  U: 'Blue',
  B: 'Black',
  P: 'Purple',
  Y: 'Yellow',
};

// Known mono/dual leaders when title omits color shorthand and user doesn't own the leader
const KNOWN_LEADER_COLORS: Record<string, string> = {
  'OP09-042': 'Blue', // Buggy
  'OP17-039': 'Blue', // Rocks D. Xebec
  'OP14-001': 'Red', // Trafalgar Law
  'OP15-058': 'Purple', // Enel (OP15)
  'OP05-098': 'Yellow', // Enel (OP05)
  'OP18-022': 'Green', // Monkey D. Luffy (OP18)
  'OP18-021': 'Green/Purple', // GP Franky
  'OP18-060': 'Purple/Black', // Saint Gunko
  'OP18-079': 'Black/Yellow', // Spandam
  'OP13-001': 'Red/Green', // RG Luffy
  'OP13-004': 'Red/Black', // RB Sabo
  'ST10-002': 'Red/Purple', // RP Luffy
  'OP10-003': 'Red/Purple', // RP Sugar
  'OP14-041': 'Blue/Yellow', // UY Boa Hancock
  'ST30-001': 'Red/Green', // RG Luffy & Ace
};

function decodeColorPrefix(token: string): string | null {
  const upper = token.trim().toUpperCase();
  if (!/^[RGUBPY]{1,2}$/.test(upper)) return null;
  // Avoid false positives on single-letter words like "D" or "I" (already excluded by regex)
  // Only accept 2-letter color shorthands like GP, RG, BY, PB, RP, UY, RB, UB, etc.,
  // or single-letter if followed by a full name.
  if (upper.length === 2) {
    const a = COLOR_LETTER_MAP[upper[0]];
    const b = COLOR_LETTER_MAP[upper[1]];
    if (a && b && a !== b) return `${a}/${b}`;
  }
  return null;
}

export function parseDeckStringCards(deckString: string): DeckCardEntry[] {
  const entries: DeckCardEntry[] = [];
  const parts = deckString
    .split(/[;\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    const m = part.match(/^(\d{1,2})\s*[xX]\s*([A-Za-z0-9\-]+)$/);
    if (!m) continue;
    const qty = clampInt(parseInt(m[1], 10) || 1, 1, 50);
    const code = normalizeCardCode(m[2]);
    if (!code) continue;
    entries.push({
      cardCode: code,
      cardName: code,
      quantity: qty,
    });
  }
  return entries;
}

function parseUrlMetadata(url: string): { region: string; formatTag: string } {
  const m = url.match(/\/deck\/([^/]+)\/([^/]+)\//i);
  if (!m) return { region: 'Unknown', formatTag: '' };
  const rawRegion = m[1].toLowerCase();
  const region =
    rawRegion === 'east'
      ? 'East'
      : rawRegion === 'west'
        ? 'West'
        : rawRegion.charAt(0).toUpperCase() + rawRegion.slice(1);
  const formatTag = m[2].toUpperCase();
  return { region, formatTag };
}

function parseTitleMetadata(
  rawTitle: string,
  fallbackFormat: string,
  leaderCode: string,
): { deckName: string; leaderName: string; colors: string; formatTag: string } {
  let clean = rawTitle.trim().replace(/\s+decklist$/i, '').trim();
  let formatTag = fallbackFormat;

  // Extract leading format tag like "OP18", "OP-18", "EB05"
  const formatMatch = clean.match(/^((?:OP|EB|PRB|ST)-?\d{1,2})\s+(.+)$/i);
  if (formatMatch) {
    if (!formatTag) formatTag = formatMatch[1].toUpperCase();
    clean = formatMatch[2].trim();
  }

  let colors = '';
  let leaderName = clean;

  // Check leading 2-letter color prefix like "GP Franky", "BY Spandam", "RG Monkey D. Luffy"
  const prefixMatch = clean.match(/^([A-Z]{2})\s+(.+)$/);
  if (prefixMatch) {
    const decoded = decodeColorPrefix(prefixMatch[1]);
    if (decoded) {
      colors = decoded;
      leaderName = prefixMatch[2].trim();
    }
  }

  if (!colors) {
    colors = KNOWN_LEADER_COLORS[leaderCode] || 'Multi';
  }

  const deckName = (clean || leaderName || leaderCode).slice(0, 120);
  return {
    deckName,
    leaderName: (leaderName || deckName || leaderCode).slice(0, 100),
    colors: colors.slice(0, 40),
    formatTag: (formatTag || 'OPTCG').slice(0, 40),
  };
}

export function parseTournamentJsonPayload(raw: unknown): {
  decks: UploadedTournamentDeck[];
  error: string | null;
} {
  let list: unknown[] = [];

  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.decks)) {
      list = obj.decks;
    } else if (Array.isArray(obj.data)) {
      list = obj.data;
    } else if (Array.isArray(obj.results)) {
      list = obj.results;
    }
  }

  if (list.length === 0) {
    return {
      decks: [],
      error:
        'JSON file must contain an array of deck objects (each with title, cards or deckString, and optional url).',
    };
  }

  const parsedDecks: UploadedTournamentDeck[] = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as RawTournamentJsonItem;

    const url = typeof rec.url === 'string' ? rec.url.trim() : '';
    const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
    const deckString = typeof rec.deckString === 'string' ? rec.deckString.trim() : '';

    let cards: DeckCardEntry[] = [];
    if (Array.isArray(rec.cards) && rec.cards.length > 0) {
      for (const c of rec.cards as RawTournamentJsonCard[]) {
        if (!c || typeof c !== 'object') continue;
        const rawCode = String(c.code ?? c.cardCode ?? '').trim();
        if (!rawCode) continue;
        const code = normalizeCardCode(rawCode);
        const qty = clampInt(Number(c.qty ?? c.quantity ?? 1), 1, 50);
        const name = String(c.name ?? c.cardName ?? code).trim() || code;
        cards.push({
          cardCode: code,
          cardName: name.slice(0, 120),
          quantity: qty,
        });
      }
    } else if (deckString) {
      cards = parseDeckStringCards(deckString);
    }

    if (cards.length === 0) continue;

    // Leader is the first 1x card in GumGum exports (or first card overall)
    const leaderEntry = cards.find((c) => c.quantity === 1) ?? cards[0];
    const leaderCode = normalizeCardCode(leaderEntry.cardCode);

    const urlMeta = parseUrlMetadata(url);
    const explicitRegion = typeof rec.region === 'string' && rec.region.trim() ? rec.region.trim() : urlMeta.region;
    const explicitFormat =
      typeof rec.format === 'string' && rec.format.trim()
        ? rec.format.trim().toUpperCase()
        : urlMeta.formatTag;

    const titleMeta = parseTitleMetadata(rawTitle, explicitFormat, leaderCode);

    const normalizedDeckString =
      deckString || cards.map((c) => `${c.quantity}x${c.cardCode}`).join(';') + ';';

    const tournament =
      typeof rec.tournament === 'string' && rec.tournament.trim()
        ? rec.tournament.trim().slice(0, 140)
        : url.includes('gumgum.gg')
          ? `GumGum ${explicitRegion !== 'Unknown' ? `${explicitRegion} ` : ''}${titleMeta.formatTag} Tournament`
          : `Uploaded ${titleMeta.formatTag} Tournament`;

    const placement =
      typeof rec.placement === 'string' && rec.placement.trim()
        ? rec.placement.trim().slice(0, 60)
        : 'Top Cut';

    parsedDecks.push({
      id: `${leaderCode}-${i}-${url.slice(-8) || i}`,
      url,
      title: rawTitle || `${titleMeta.formatTag} ${titleMeta.deckName}`,
      deckName: titleMeta.deckName,
      leaderCode,
      leaderName: titleMeta.leaderName,
      colors: titleMeta.colors,
      formatTag: titleMeta.formatTag,
      region: explicitRegion,
      tournament,
      placement,
      deckString: normalizedDeckString,
      cards: cards.slice(0, 60),
    });
  }

  if (parsedDecks.length === 0) {
    return {
      decks: [],
      error: 'No valid decks with card entries were found in the uploaded JSON file.',
    };
  }

  return { decks: parsedDecks, error: null };
}

export function computeTierFromMetaShare(metaSharePercent: number): DeckTier {
  if (metaSharePercent >= 15) return 'S';
  if (metaSharePercent >= 8) return 'A';
  if (metaSharePercent >= 4) return 'B';
  return 'Rogue';
}

export function buildOwnedCardMetaLookup(ownedCards: VaultCard[]) {
  const qtyMap = new Map<string, number>();
  const metaMap = new Map<
    string,
    { cardName: string; color: string; cardType: string; imageUrl: string | null }
  >();

  for (const c of ownedCards) {
    const code = normalizeCardCode(c.cardCode);
    qtyMap.set(code, (qtyMap.get(code) ?? 0) + c.quantity);
    const existing = metaMap.get(code);
    if (!existing) {
      metaMap.set(code, {
        cardName: c.cardName,
        color: c.color,
        cardType: c.cardType,
        imageUrl: c.imageUrl,
      });
    } else if (!existing.imageUrl && c.imageUrl) {
      metaMap.set(code, { ...existing, imageUrl: c.imageUrl });
    }
  }

  return { qtyMap, metaMap };
}

export function aggregateTournamentDecks(
  decks: UploadedTournamentDeck[],
  ownedMetaMap: Map<
    string,
    { cardName: string; color: string; cardType: string; imageUrl: string | null }
  >,
): LeaderArchetypeGroup[] {
  const total = decks.length;
  if (total === 0) return [];

  const buckets = new Map<string, UploadedTournamentDeck[]>();
  for (const d of decks) {
    const key = normalizeCardCode(d.leaderCode);
    const arr = buckets.get(key) ?? [];
    arr.push(d);
    buckets.set(key, arr);
  }

  const groups: LeaderArchetypeGroup[] = [];

  for (const [leaderCode, groupDecks] of buckets.entries()) {
    const sample = groupDecks[0];
    const ownedLeader = ownedMetaMap.get(leaderCode);
    const metaSharePercent = Number(((groupDecks.length / total) * 100).toFixed(1));
    const tier = computeTierFromMetaShare(metaSharePercent);

    // Compute consensus card stats across all lists in this leader group
    const cardStats = new Map<
      string,
      {
        totalQty: number;
        listsPlaying: number;
        qtyFreq: Map<number, number>;
        isLeader: boolean;
      }
    >();

    for (const d of groupDecks) {
      const seenInDeck = new Set<string>();
      for (const c of d.cards) {
        const code = normalizeCardCode(c.cardCode);
        if (seenInDeck.has(code)) continue;
        seenInDeck.add(code);

        const stat = cardStats.get(code) ?? {
          totalQty: 0,
          listsPlaying: 0,
          qtyFreq: new Map<number, number>(),
          isLeader: code === leaderCode,
        };
        stat.totalQty += c.quantity;
        stat.listsPlaying += 1;
        stat.qtyFreq.set(c.quantity, (stat.qtyFreq.get(c.quantity) ?? 0) + 1);
        cardStats.set(code, stat);
      }
    }

    const consensusCards: ConsensusCardStat[] = Array.from(cardStats.entries())
      .map(([code, stat]) => {
        let mostCommonQty = 4;
        let bestFreq = -1;
        for (const [qty, freq] of stat.qtyFreq.entries()) {
          if (freq > bestFreq || (freq === bestFreq && qty > mostCommonQty)) {
            bestFreq = freq;
            mostCommonQty = qty;
          }
        }
        const meta = ownedMetaMap.get(code);
        return {
          cardCode: code,
          cardName: meta?.cardName || code,
          listsPlaying: stat.listsPlaying,
          totalLists: groupDecks.length,
          inclusionPercent: Math.round((stat.listsPlaying / groupDecks.length) * 100),
          avgQty: Number((stat.totalQty / stat.listsPlaying).toFixed(1)),
          mostCommonQty,
          isLeader: stat.isLeader,
        };
      })
      .sort((a, b) => {
        if (a.isLeader !== b.isLeader) return a.isLeader ? -1 : 1;
        if (b.inclusionPercent !== a.inclusionPercent) {
          return b.inclusionPercent - a.inclusionPercent;
        }
        return b.avgQty - a.avgQty;
      });

    const formatTags = Array.from(new Set(groupDecks.map((d) => d.formatTag).filter(Boolean)));
    const regions = Array.from(new Set(groupDecks.map((d) => d.region).filter(Boolean)));

    const resolvedColors =
      sample.colors && sample.colors !== 'Multi'
        ? sample.colors
        : ownedLeader?.color || KNOWN_LEADER_COLORS[leaderCode] || 'Multi';

    const resolvedLeaderName =
      sample.deckName && sample.deckName !== leaderCode
        ? sample.deckName
        : ownedLeader?.cardName || sample.leaderName;

    groups.push({
      leaderCode,
      leaderName: resolvedLeaderName,
      colors: resolvedColors,
      formatTags,
      regions,
      count: groupDecks.length,
      metaSharePercent,
      tier,
      decks: groupDecks,
      consensusCards,
    });
  }

  return groups.sort((a, b) => b.count - a.count || a.leaderName.localeCompare(b.leaderName));
}

export function toTournamentMetaDeck(
  deck: UploadedTournamentDeck,
  group: LeaderArchetypeGroup,
  ownedMetaMap: Map<
    string,
    { cardName: string; color: string; cardType: string; imageUrl: string | null }
  >,
): TournamentMetaDeck {
  const enrichedCards: DeckCardEntry[] = deck.cards.map((c) => {
    const code = normalizeCardCode(c.cardCode);
    const meta = ownedMetaMap.get(code);
    return {
      cardCode: code,
      cardName: c.cardName && c.cardName !== code ? c.cardName : meta?.cardName || code,
      quantity: c.quantity,
      cardType: meta?.cardType,
      color: meta?.color || group.colors,
      imageUrl: meta?.imageUrl ?? getOptcgFallbackImageUrl(code),
    };
  });

  const staples = group.consensusCards
    .filter((c) => !c.isLeader && c.inclusionPercent >= 80)
    .slice(0, 4)
    .map((c) => `${c.cardCode} (${c.inclusionPercent}% of lists, avg ${c.avgQty}x)`);

  return {
    deckName: deck.deckName,
    leaderCode: group.leaderCode,
    leaderName: group.leaderName,
    colors: group.colors,
    tier: group.tier,
    tournament: deck.tournament,
    placement: deck.placement,
    formatTag: deck.formatTag,
    winRatePercent: 55,
    metaSharePercent: group.metaSharePercent,
    strategy: `${group.count} tournament ${group.count === 1 ? 'list' : 'lists'} (${group.metaSharePercent.toFixed(1)}% share) in uploaded ${deck.formatTag} dataset${deck.uploadDate ? ` (uploaded ${formatDisplayDate(deck.uploadDate)})` : ''}.${deck.url ? ` Source: ${deck.url}` : ''}`.slice(
      0,
      600,
    ),
    keyTechs: staples,
    cards: enrichedCards,
  };
}
