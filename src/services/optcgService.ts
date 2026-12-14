import type { OptcgLookupCard } from '../types';
import {
  clampInt,
  clampNumber,
  deriveSetCodeFromCardCode,
  normalizeCardCode,
  normalizeCardRarity,
  normalizeCardType,
  sanitizeSafeHttpUrl,
} from '../utils/validators';

const OPTCG_DIRECT_BASE = 'https://optcgapi.com';

interface RawOptcgResponse {
  query: string;
  normalizedCode: string | null;
  mode: 'code' | 'name';
  results: Array<Record<string, unknown>>;
}

function parsePrice(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = typeof val === 'string' ? val.replace(/[$,\s]/g, '') : val;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return clampNumber(num, 0, 100000, 2);
}

function parseIntOrZero(val: unknown, max: number): number {
  if (val === null || val === undefined || val === '') return 0;
  const num = Number(String(val).replace(/[^\d-]/g, ''));
  if (!Number.isFinite(num)) return 0;
  return clampInt(num, 0, max);
}

function detectParallelArt(cardName: string, imageId: string, rarityRaw: string): boolean {
  const nameLower = cardName.toLowerCase();
  const idLower = imageId.toLowerCase();
  const rarityUpper = rarityRaw.trim().toUpperCase();

  if (rarityUpper === 'SP' || rarityUpper === 'TR') return true;
  if (/_p\d+/.test(idLower) || /_aa/.test(idLower) || /_r\d+/.test(idLower)) return true;
  if (
    nameLower.includes('alternate art') ||
    nameLower.includes('parallel') ||
    nameLower.includes('manga') ||
    nameLower.includes('box topper') ||
    nameLower.includes('(sp)') ||
    nameLower.includes('jolly roger foil')
  ) {
    return true;
  }
  return false;
}

function mapRawOptcgCard(raw: Record<string, unknown>): OptcgLookupCard {
  const rawCode = String(raw.card_set_id ?? raw.card_id ?? '').trim();
  const cardCode = normalizeCardCode(rawCode).slice(0, 24);
  const rawName = String(raw.card_name ?? cardCode ?? 'Unknown Card').trim();
  const setIdRaw = String(raw.set_id ?? '').trim();
  const setCode = (setIdRaw || deriveSetCodeFromCardCode(cardCode)).slice(0, 20);
  const setName = String(raw.set_name ?? '').trim().slice(0, 100);
  const color = String(raw.card_color ?? 'Red')
    .trim()
    .replace(/\s+/g, '/')
    .slice(0, 40);

  const cardType = normalizeCardType(typeof raw.card_type === 'string' ? raw.card_type : null);
  const rarityRaw = typeof raw.rarity === 'string' ? raw.rarity : '';
  const rarity = normalizeCardRarity(rarityRaw);
  const cardImageId = String(raw.card_image_id ?? cardCode);
  const parallelArt = detectParallelArt(rawName, cardImageId, rarityRaw);

  const costOrLife =
    cardType === 'Leader'
      ? parseIntOrZero(raw.life ?? raw.card_cost, 20)
      : parseIntOrZero(raw.card_cost ?? raw.life, 20);
  const power = parseIntOrZero(raw.card_power, 30000);
  const counter = parseIntOrZero(raw.counter_amount, 10000);

  const marketPriceUsd = parsePrice(raw.market_price);
  const inventoryPriceUsd = parsePrice(raw.inventory_price);
  const unitPriceUsd = marketPriceUsd ?? inventoryPriceUsd ?? 0;

  const imageUrl = sanitizeSafeHttpUrl(typeof raw.card_image === 'string' ? raw.card_image : null);

  return {
    cardCode,
    cardName: rawName.slice(0, 120),
    setCode,
    setName,
    color: color || 'Red',
    cardType,
    rarity,
    parallelArt,
    costOrLife,
    power,
    counter,
    marketPriceUsd,
    inventoryPriceUsd,
    unitPriceUsd,
    imageUrl,
    cardImageId,
    cardText: typeof raw.card_text === 'string' ? raw.card_text : '',
    subTypes: typeof raw.sub_types === 'string' ? raw.sub_types : '',
  };
}

const CORP_BLOCKED_HOST_RE = /(^|\.)onepiece-cardgame\.com$/i;

/**
 * Ordered browser-safe CDN fallback artwork URLs for a normalized OPTCG card code.
 * Uses Limitless TCG WebP CDN (fast HTTP/2, supports promos & newest sets) and OPTCG API JPEG.
 */
export function getOptcgFallbackImageUrls(cardCode: string): string[] {
  const normalized = normalizeCardCode(cardCode);
  if (!/^(OP|ST|EB|PRB)\d{2}-\d{3}$|^P-\d{3}$/.test(normalized)) {
    return [];
  }
  const setFolder = normalized.startsWith('P-')
    ? 'P'
    : normalized.split('-')[0];
  const encoded = encodeURIComponent(normalized);
  return [
    `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/one-piece/${encodeURIComponent(setFolder)}/${encoded}_EN.webp`,
    `${OPTCG_DIRECT_BASE}/media/static/Card_Images/${encoded}.jpg`,
    `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/one-piece/${encodeURIComponent(setFolder)}/${encoded}_JP.webp`,
  ];
}

/**
 * Derive primary browser-safe CDN artwork URL for cards that don't yet have a stored imageUrl.
 */
export function getOptcgFallbackImageUrl(cardCode: string): string | null {
  return getOptcgFallbackImageUrls(cardCode)[0] ?? null;
}

/**
 * Build an ordered list of candidate image URLs to attempt in <img> tags.
 * Official onepiece-cardgame.com URLs send `Cross-Origin-Resource-Policy: same-site`,
 * which native Android apps ignore but desktop/mobile browsers block, so we translate
 * them directly to browser-safe mirrors while preserving alternate-art suffixes.
 */
export function getCardArtworkCandidates(
  cardCode: string,
  primaryImageUrl?: string | null,
): string[] {
  const candidates: string[] = [];
  const pushUnique = (url: string | null | undefined) => {
    if (!url) return;
    const trimmed = url.trim();
    if (!trimmed || candidates.includes(trimmed)) return;
    candidates.push(trimmed);
  };

  if (primaryImageUrl && primaryImageUrl.trim()) {
    const trimmed = primaryImageUrl.trim();
    try {
      const parsed = new URL(trimmed);
      if (CORP_BLOCKED_HOST_RE.test(parsed.hostname)) {
        // Preserve parallel-art suffix (e.g. OP18-021_p1.png -> OP18-021_p1.jpg on optcgapi)
        const fileStem = parsed.pathname
          .split('/')
          .pop()
          ?.replace(/\.(png|jpe?g|webp)$/i, '');
        if (fileStem && /_p\d+|_r\d+|_aa/i.test(fileStem)) {
          pushUnique(
            `${OPTCG_DIRECT_BASE}/media/static/Card_Images/${encodeURIComponent(fileStem)}.jpg`,
          );
        }
      } else {
        pushUnique(trimmed);
      }
    } catch {
      // Ignore malformed URLs and rely on cardCode fallbacks
    }
  }

  for (const fallback of getOptcgFallbackImageUrls(cardCode)) {
    pushUnique(fallback);
  }

  return candidates;
}

async function fetchDirectOptcgJson(
  apiPath: string,
  signal?: AbortSignal,
): Promise<Array<Record<string, unknown>>> {
  try {
    const res = await fetch(`${OPTCG_DIRECT_BASE}${apiPath}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return [];
    const data: unknown = await res.json();
    if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
    if (data && typeof data === 'object' && !('error' in data)) {
      return [data as Record<string, unknown>];
    }
    return [];
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err;
    return [];
  }
}

function deduplicateRaw(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const key = [
      row.card_set_id ?? row.card_id ?? '',
      row.card_image_id ?? '',
      row.card_name ?? '',
      row.card_image ?? '',
    ].join('|');
    if (!seen.has(key)) {
      seen.add(key);
      out.push(row);
    }
  }
  return out;
}

async function searchDirectOptcgApi(
  trimmed: string,
  signal?: AbortSignal,
): Promise<{
  normalizedCode: string | null;
  mode: 'code' | 'name';
  results: OptcgLookupCard[];
}> {
  const cleaned = trimmed.toUpperCase().replace(/[_\s]+/g, '-');

  // 1. Exact card code (e.g. OP09-093, OP13-004, ST01-001, P-001)
  const codeCandidate = normalizeCardCode(trimmed);
  if (/^(OP|ST|EB|PRB)\d{2}-\d{3}$|^P-\d{3}$/.test(codeCandidate)) {
    const safeCode = encodeURIComponent(codeCandidate);
    const endpoints = codeCandidate.startsWith('ST')
      ? [`/api/decks/card/${safeCode}/`, `/api/sets/card/${safeCode}/`]
      : codeCandidate.startsWith('P-')
        ? [`/api/promos/card/${safeCode}/`, `/api/sets/card/${safeCode}/`]
        : [
            `/api/sets/card/${safeCode}/`,
            `/api/decks/card/${safeCode}/`,
            `/api/promos/card/${safeCode}/`,
          ];
    const batches = await Promise.all(endpoints.map((ep) => fetchDirectOptcgJson(ep, signal)));
    return {
      normalizedCode: codeCandidate,
      mode: 'code',
      results: deduplicateRaw(batches.flat()).slice(0, 60).map(mapRawOptcgCard),
    };
  }

  // 2. Set code (e.g. OP09, OP-09, ST01, EB01)
  const setMatch = cleaned.match(/^(OP|EB|PRB)-?(\d{1,2})$/);
  if (setMatch) {
    const setId = `${setMatch[1]}-${setMatch[2].padStart(2, '0')}`;
    const rows = await fetchDirectOptcgJson(`/api/sets/${encodeURIComponent(setId)}/`, signal);
    return {
      normalizedCode: setId,
      mode: 'code',
      results: deduplicateRaw(rows).slice(0, 60).map(mapRawOptcgCard),
    };
  }
  const deckMatch = cleaned.match(/^ST-?(\d{1,2})$/);
  if (deckMatch) {
    const deckId = `ST-${deckMatch[1].padStart(2, '0')}`;
    const rows = await fetchDirectOptcgJson(`/api/decks/${encodeURIComponent(deckId)}/`, signal);
    return {
      normalizedCode: deckId,
      mode: 'code',
      results: deduplicateRaw(rows).slice(0, 60).map(mapRawOptcgCard),
    };
  }

  // 3. Pure number (e.g. "093", "004") -> fetch catalog and filter suffix
  if (/^\d{1,3}$/.test(trimmed)) {
    const padded = trimmed.padStart(3, '0');
    const allSets = await fetchDirectOptcgJson('/api/allSetCards/', signal);
    const filtered = allSets.filter((c) => {
      const id = String(c.card_set_id ?? c.card_id ?? '').toUpperCase();
      return id.endsWith(`-${padded}`) || id.includes(trimmed);
    });
    return {
      normalizedCode: `-${padded}`,
      mode: 'code',
      results: deduplicateRaw(filtered).slice(0, 60).map(mapRawOptcgCard),
    };
  }

  // 4. Name search across sets, decks, promos
  const safeName = encodeURIComponent(trimmed);
  const [setCards, deckCards, promoCards] = await Promise.all([
    fetchDirectOptcgJson(`/api/sets/filtered/?card_name=${safeName}`, signal),
    fetchDirectOptcgJson(`/api/decks/filtered/?card_name=${safeName}`, signal),
    fetchDirectOptcgJson(`/api/promos/filtered/?card_name=${safeName}`, signal),
  ]);

  return {
    normalizedCode: null,
    mode: 'name',
    results: deduplicateRaw([...setCards, ...deckCards, ...promoCards])
      .slice(0, 60)
      .map(mapRawOptcgCard),
  };
}

export async function searchOptcgApi(
  queryText: string,
  signal?: AbortSignal,
): Promise<{
  normalizedCode: string | null;
  mode: 'code' | 'name';
  results: OptcgLookupCard[];
}> {
  const trimmed = queryText.trim();
  if (!trimmed) {
    return { normalizedCode: null, mode: 'name', results: [] };
  }

  // Try Express server proxy first, then gracefully fall back directly to optcgapi.com (CORS-enabled)
  try {
    const res = await fetch(`/api/optcg/search?q=${encodeURIComponent(trimmed)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });

    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as RawOptcgResponse;
        const results = Array.isArray(data.results) ? data.results.map(mapRawOptcgCard) : [];
        return {
          normalizedCode: data.normalizedCode ?? null,
          mode: data.mode ?? 'name',
          results,
        };
      }
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
    // Fall through to direct OPTCG API call
  }

  return searchDirectOptcgApi(trimmed, signal);
}

/**
 * Look up a single card by reference number (e.g. "OP18-022", "op09 081").
 * Prefers exact cardCode matches, Leader type when requested, and base printing over parallel art.
 */
export async function lookupOptcgCardByCode(
  rawCode: string,
  options?: { preferLeader?: boolean; signal?: AbortSignal },
): Promise<OptcgLookupCard | null> {
  const normalized = normalizeCardCode(rawCode);
  if (!normalized) return null;

  try {
    const data = await searchOptcgApi(normalized, options?.signal);
    if (!data.results.length) return null;

    const exactMatches = data.results.filter(
      (c) => normalizeCardCode(c.cardCode) === normalized,
    );
    const pool = exactMatches.length > 0 ? exactMatches : data.results;

    const sorted = [...pool].sort((a, b) => {
      if (options?.preferLeader) {
        const aLeader = a.cardType === 'Leader' ? 0 : 1;
        const bLeader = b.cardType === 'Leader' ? 0 : 1;
        if (aLeader !== bLeader) return aLeader - bLeader;
      }
      const aAlt = a.parallelArt ? 1 : 0;
      const bAlt = b.parallelArt ? 1 : 0;
      if (aAlt !== bAlt) return aAlt - bAlt;
      const aImg = a.imageUrl ? 0 : 1;
      const bImg = b.imageUrl ? 0 : 1;
      return aImg - bImg;
    });

    return sorted[0] ?? null;
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err;
    return null;
  }
}

