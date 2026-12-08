import {
  CARD_CONDITIONS,
  CARD_RARITIES,
  CARD_TYPES,
  DECK_TIERS,
  type CardCondition,
  type CardRarity,
  type CardType,
  type DeckCardEntry,
  type DeckTier,
  type SavedDeckInput,
  type VaultCard,
  type VaultCardInput,
} from '../types';

export const DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function normalizeCardCode(raw: string): string {
  const trimmed = raw.trim().toUpperCase().replace(/[_\s]+/g, '-');
  const separatedMatch = trimmed.match(/^(OP|ST|EB|PRB)-?(\d{1,2})-(\d{1,3})$/);
  if (separatedMatch) {
    const prefix = separatedMatch[1];
    const setNum = separatedMatch[2].padStart(2, '0');
    const cardNum = separatedMatch[3].padStart(3, '0');
    return `${prefix}${setNum}-${cardNum}`;
  }
  const compactMatch = trimmed.match(/^(OP|ST|EB|PRB)(\d{2})(\d{3})$/);
  if (compactMatch) {
    return `${compactMatch[1]}${compactMatch[2]}-${compactMatch[3]}`;
  }
  const promoMatch = trimmed.match(/^P-?(\d{1,3})$/);
  if (promoMatch) {
    return `P-${promoMatch[1].padStart(3, '0')}`;
  }
  return trimmed;
}

export function deriveSetCodeFromCardCode(cardCode: string): string {
  const normalized = normalizeCardCode(cardCode);
  const dashIdx = normalized.indexOf('-');
  if (dashIdx > 0) {
    return normalized.slice(0, dashIdx);
  }
  return normalized.slice(0, 20) || 'OP01';
}

export function normalizeCardType(raw?: string | null): CardType {
  if (!raw) return 'Character';
  const lower = raw.trim().toLowerCase();
  if (lower === 'leader') return 'Leader';
  if (lower === 'character') return 'Character';
  if (lower === 'event') return 'Event';
  if (lower === 'stage') return 'Stage';
  if (lower.includes('don')) return 'DON!!';
  return 'Character';
}

export function normalizeCardRarity(raw?: string | null): CardRarity {
  if (!raw) return 'C';
  const upper = raw.trim().toUpperCase();
  if (upper === 'PR' || upper === 'PROMO') return 'P';
  if (upper.startsWith('SP')) return 'SP';
  if (upper === 'LEADER') return 'L';
  if ((CARD_RARITIES as readonly string[]).includes(upper)) {
    return upper as CardRarity;
  }
  return 'C';
}

export function normalizeCondition(raw?: string | null): CardCondition {
  if (raw && (CARD_CONDITIONS as readonly string[]).includes(raw)) {
    return raw as CardCondition;
  }
  return 'NM';
}

export function normalizeDeckTier(raw?: string | null): DeckTier {
  if (raw && (DECK_TIERS as readonly string[]).includes(raw)) {
    return raw as DeckTier;
  }
  return 'A';
}

export function sanitizeDocId(seed: string): string {
  const cleaned = seed
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  if (cleaned.length > 0 && DOC_ID_REGEX.test(cleaned)) {
    return cleaned;
  }
  return `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function generateCardDocId(
  cardCode: string,
  parallelArt: boolean,
  condition: CardCondition,
): string {
  const suffix = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return sanitizeDocId(
    `${normalizeCardCode(cardCode)}_${parallelArt ? 'aa' : 'base'}_${condition}_${suffix}${rand}`,
  );
}

export function generateDeckDocId(leaderCode: string, deckName: string): string {
  const slug = deckName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 32);
  const suffix = Date.now().toString(36);
  return sanitizeDocId(`deck_${normalizeCardCode(leaderCode)}_${slug}_${suffix}`);
}

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function clampNumber(value: number, min: number, max: number, decimals = 2): number {
  if (!Number.isFinite(value)) return min;
  const clamped = Math.max(min, Math.min(max, value));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

export function sanitizeSafeHttpUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const serialized = parsed.toString();
    return serialized.length <= 500 ? serialized : null;
  } catch {
    return null;
  }
}

export function validateCardInput(input: VaultCardInput): {
  valid: boolean;
  errors: string[];
  sanitized: VaultCardInput;
} {
  const errors: string[] = [];

  const cardCode = normalizeCardCode(input.cardCode).slice(0, 24);
  const cardName = input.cardName.trim().slice(0, 120);
  const setCode = (input.setCode.trim() || deriveSetCodeFromCardCode(cardCode)).slice(0, 20);
  const setName = input.setName.trim().slice(0, 100);
  const color = (input.color.trim() || 'Red').slice(0, 40);
  const cardType = CARD_TYPES.includes(input.cardType) ? input.cardType : 'Character';
  const rarity = CARD_RARITIES.includes(input.rarity) ? input.rarity : 'C';
  const condition = CARD_CONDITIONS.includes(input.condition) ? input.condition : 'NM';
  const parallelArt = Boolean(input.parallelArt);
  const quantity = clampInt(Number(input.quantity), 1, 999);
  const unitPriceUsd = clampNumber(Number(input.unitPriceUsd), 0, 100000, 2);
  const costOrLife = clampInt(Number(input.costOrLife), 0, 20);
  const power = clampInt(Number(input.power), 0, 30000);
  const counter = clampInt(Number(input.counter), 0, 10000);

  const trimmedNotes = input.notes ? input.notes.trim().slice(0, 500) : '';
  const notes = trimmedNotes.length > 0 ? trimmedNotes : null;

  const rawImage = input.imageUrl ? input.imageUrl.trim() : '';
  let imageUrl: string | null = null;
  if (rawImage.length > 0) {
    const safeUrl = sanitizeSafeHttpUrl(rawImage);
    if (!safeUrl) {
      errors.push('Image URL must be a valid http(s) URL up to 500 characters.');
    } else {
      imageUrl = safeUrl;
    }
  }

  if (cardCode.length < 1 || cardCode.length > 24) {
    errors.push('Card code is required (1–24 characters).');
  }
  if (cardName.length < 1 || cardName.length > 120) {
    errors.push('Card name is required (1–120 characters).');
  }
  if (setCode.length < 1 || setCode.length > 20) {
    errors.push('Set code is required (1–20 characters).');
  }
  if (color.length < 1 || color.length > 40) {
    errors.push('Color is required (1–40 characters).');
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 999) {
    errors.push('Quantity must be an integer between 1 and 999.');
  }
  if (!Number.isFinite(input.unitPriceUsd) || input.unitPriceUsd < 0 || input.unitPriceUsd > 100000) {
    errors.push('Unit price must be between $0 and $100,000.');
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: {
      cardCode,
      cardName,
      setCode,
      setName,
      color,
      cardType,
      rarity,
      parallelArt,
      condition,
      quantity,
      unitPriceUsd,
      costOrLife,
      power,
      counter,
      notes,
      imageUrl,
    },
  };
}

export function normalizeDeckCardEntryFromFirestore(rawEntry: unknown): DeckCardEntry {
  const rec =
    typeof rawEntry === 'object' && rawEntry !== null
      ? (rawEntry as Record<string, unknown>)
      : {};

  const codeCandidate =
    rec.cardCode ?? rec.code ?? rec.cardId ?? rec.card_set_id ?? rec.id ?? '';
  const nameCandidate = rec.cardName ?? rec.name ?? rec.card_name ?? '';
  const qtyCandidate = rec.quantity ?? rec.count ?? rec.qty ?? 1;
  const typeCandidate = rec.cardType ?? rec.type ?? rec.card_type;
  const costCandidate = rec.cost ?? rec.costOrLife ?? rec.card_cost;
  const colorCandidate = rec.color ?? rec.card_color;
  const imgCandidate = rec.imageUrl ?? rec.card_image;

  const parsedQty = Number(qtyCandidate);
  const parsedCost = costCandidate !== undefined && costCandidate !== null ? Number(costCandidate) : undefined;

  return {
    cardCode: normalizeCardCode(String(codeCandidate || '')),
    cardName: String(nameCandidate || codeCandidate || 'Unknown Card'),
    quantity: Number.isFinite(parsedQty) ? clampInt(parsedQty, 1, 50) : 1,
    cardType: typeof typeCandidate === 'string' ? typeCandidate : undefined,
    cost: parsedCost !== undefined && Number.isFinite(parsedCost) ? clampInt(parsedCost, 0, 20) : undefined,
    color: typeof colorCandidate === 'string' ? colorCandidate : undefined,
    imageUrl: typeof imgCandidate === 'string' ? sanitizeSafeHttpUrl(imgCandidate) : null,
    raw: rec,
  };
}

export function serializeDeckCardEntryForFirestore(entry: DeckCardEntry): Record<string, unknown> {
  // If this entry came from the Android app with custom keys, preserve them while updating canonical fields
  if (entry.raw && Object.keys(entry.raw).length > 0) {
    const next: Record<string, unknown> = { ...entry.raw };
    if ('cardCode' in next) next.cardCode = normalizeCardCode(entry.cardCode).slice(0, 24);
    else if ('code' in next) next.code = normalizeCardCode(entry.cardCode).slice(0, 24);
    else next.cardCode = normalizeCardCode(entry.cardCode).slice(0, 24);

    if ('cardName' in next) next.cardName = entry.cardName.trim().slice(0, 120);
    else if ('name' in next) next.name = entry.cardName.trim().slice(0, 120);
    else next.cardName = entry.cardName.trim().slice(0, 120);

    if ('quantity' in next) next.quantity = clampInt(entry.quantity, 1, 50);
    else if ('count' in next) next.count = clampInt(entry.quantity, 1, 50);
    else next.quantity = clampInt(entry.quantity, 1, 50);

    return next;
  }

  const out: Record<string, unknown> = {
    cardCode: normalizeCardCode(entry.cardCode).slice(0, 24),
    cardName: entry.cardName.trim().slice(0, 120),
    quantity: clampInt(entry.quantity, 1, 50),
  };
  if (entry.cardType) out.cardType = entry.cardType;
  if (entry.cost !== undefined && Number.isFinite(entry.cost)) {
    out.cost = clampInt(entry.cost, 0, 20);
  }
  if (entry.color) out.color = entry.color.slice(0, 40);
  if (entry.imageUrl) {
    const safe = sanitizeSafeHttpUrl(entry.imageUrl);
    if (safe) out.imageUrl = safe;
  }
  return out;
}

export function validateDeckInput(input: SavedDeckInput): {
  valid: boolean;
  errors: string[];
  sanitized: SavedDeckInput;
} {
  const errors: string[] = [];

  const deckName = input.deckName.trim().slice(0, 120);
  const leaderCode = normalizeCardCode(input.leaderCode).slice(0, 24);
  const leaderName = input.leaderName.trim().slice(0, 100);
  const colors = input.colors.trim().slice(0, 40);
  const tier = DECK_TIERS.includes(input.tier) ? input.tier : 'A';
  const tournament = input.tournament.trim().slice(0, 140);
  const placement = input.placement.trim().slice(0, 60);
  const formatTag = input.formatTag.trim().slice(0, 40);
  const winRatePercent = clampNumber(Number(input.winRatePercent), 0, 100, 1);
  const metaSharePercent = clampNumber(Number(input.metaSharePercent), 0, 100, 1);
  const strategy = input.strategy.trim().slice(0, 600);
  const cards = input.cards
    .filter((c) => c.cardCode.trim().length > 0 && c.quantity >= 1)
    .slice(0, 60);

  if (deckName.length < 1) errors.push('Deck name is required (1–120 characters).');
  if (leaderCode.length < 1) errors.push('Leader code is required (1–24 characters).');
  if (leaderName.length < 1) errors.push('Leader name is required (1–100 characters).');
  if (colors.length < 1) errors.push('Colors are required (1–40 characters).');
  if (tournament.length < 1) errors.push('Tournament / source is required (1–140 characters).');
  if (placement.length < 1) errors.push('Placement is required (1–60 characters).');
  if (formatTag.length < 1) errors.push('Format tag is required (1–40 characters).');
  if (input.cards.length > 60) errors.push('A deck can have at most 60 card entries.');

  return {
    valid: errors.length === 0,
    errors,
    sanitized: {
      deckName,
      leaderCode,
      leaderName,
      colors,
      tier,
      tournament,
      placement,
      formatTag,
      winRatePercent,
      metaSharePercent,
      strategy,
      cards,
    },
  };
}

function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  // Protect against spreadsheet formula injection (=, +, -, @)
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildCollectionCsv(cards: VaultCard[]): string {
  const totalCopies = cards.reduce((sum, c) => sum + c.quantity, 0);
  const distinctCodes = new Set(cards.map((c) => normalizeCardCode(c.cardCode)));
  const qtyByCode = new Map<string, number>();
  for (const card of cards) {
    const key = normalizeCardCode(card.cardCode);
    qtyByCode.set(key, (qtyByCode.get(key) ?? 0) + card.quantity);
  }
  let playsets = 0;
  qtyByCode.forEach((qty) => {
    if (qty >= 4) playsets += 1;
  });
  const totalValue = cards.reduce((sum, c) => sum + c.quantity * c.unitPriceUsd, 0);

  const summaryRows = [
    ['Summary Metric', 'Value'],
    ['Exported At', new Date().toISOString()],
    ['Total Copies', totalCopies],
    ['Distinct Cards', distinctCodes.size],
    ['Playsets (4+)', playsets],
    ['Total Collection Value (USD)', totalValue.toFixed(2)],
    [],
  ];

  const headers = [
    'Card Code',
    'Card Name',
    'Set Code',
    'Set Name',
    'Color',
    'Type',
    'Rarity',
    'Parallel Art',
    'Condition',
    'Quantity',
    'Unit Price (USD)',
    'Line Value (USD)',
    'Cost / Life',
    'Power',
    'Counter',
    'Notes',
    'Image URL',
  ];

  const dataRows = cards.map((c) => [
    c.cardCode,
    c.cardName,
    c.setCode,
    c.setName,
    c.color,
    c.cardType,
    c.rarity,
    c.parallelArt ? 'Yes' : 'No',
    c.condition,
    c.quantity,
    c.unitPriceUsd.toFixed(2),
    (c.quantity * c.unitPriceUsd).toFixed(2),
    c.costOrLife,
    c.power,
    c.counter,
    c.notes ?? '',
    c.imageUrl ?? '',
  ]);

  const allRows = [...summaryRows, headers, ...dataRows];
  return allRows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
