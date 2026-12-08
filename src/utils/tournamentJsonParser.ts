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

export const TOURNAMENT_STORAGE_KEY = 'glv_uploaded_tournaments_v1';
export const DEFAULT_TOURNAMENT_JSON_URL =
  '/assets/aistudio/gumgum_last_14_days_v1_efee6315.json';
export const DEFAULT_TOURNAMENT_FILE_NAME = 'gumgum_last_14_days_v1.json';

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

function parseDeckStringCards(deckString: string): DeckCardEntry[] {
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
    strategy: `${group.count} tournament ${group.count === 1 ? 'list' : 'lists'} (${group.metaSharePercent.toFixed(1)}% share) in uploaded ${deck.formatTag} dataset.${deck.url ? ` Source: ${deck.url}` : ''}`.slice(
      0,
      600,
    ),
    keyTechs: staples,
    cards: enrichedCards,
  };
}
