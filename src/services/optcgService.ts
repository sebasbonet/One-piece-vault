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

  const res = await fetch(`/api/optcg/search?q=${encodeURIComponent(trimmed)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const message =
      typeof errBody?.error === 'string'
        ? errBody.error
        : `OPTCG lookup failed (${res.status})`;
    throw new Error(message);
  }

  const data = (await res.json()) as RawOptcgResponse;
  const results = Array.isArray(data.results) ? data.results.map(mapRawOptcgCard) : [];

  return {
    normalizedCode: data.normalizedCode ?? null,
    mode: data.mode ?? 'name',
    results,
  };
}
