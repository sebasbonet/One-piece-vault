import type { CardCondition, VaultCard, VaultCardInput } from '../types';
import { getOptcgFallbackImageUrl } from '../services/optcgService';
import {
  clampInt,
  clampNumber,
  deriveSetCodeFromCardCode,
  normalizeCardCode,
  normalizeCardRarity,
  normalizeCardType,
  normalizeCondition,
  sanitizeSafeHttpUrl,
  validateCardInput,
} from './validators';

export type CollectionImportMode = 'merge_add' | 'merge_overwrite' | 'replace_all';

export interface ParsedImportResult {
  items: VaultCardInput[];
  skippedRows: number;
  warnings: string[];
  detectedFormat: 'csv' | 'json' | 'text';
}

export function cardStackKey(
  cardCode: string,
  parallelArt: boolean,
  condition: CardCondition,
): string {
  return `${normalizeCardCode(cardCode)}::${parallelArt ? '1' : '0'}::${condition}`;
}

/**
 * RFC-4180 compliant CSV parser handling quoted fields, escaped quotes (""),
 * embedded commas/newlines, and UTF-8 BOM.
 */
function parseCsvRows(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function unescapeFormulaPrefix(raw: string): string {
  const trimmed = raw.trim();
  // Undo single leading quote added by csvEscape for formula safety
  if (trimmed.length >= 2 && trimmed[0] === "'" && /^[=+\-@]/.test(trimmed[1])) {
    return trimmed.slice(1);
  }
  return trimmed;
}

function parseBooleanFlag(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw !== 'string') return false;
  const v = raw.trim().toLowerCase();
  return (
    v === 'true' ||
    v === 'yes' ||
    v === 'y' ||
    v === '1' ||
    v === 'alt' ||
    v === 'aa' ||
    v === 'parallel' ||
    v === 'parallel art' ||
    v === 'alternate art' ||
    v === 'manga'
  );
}

function parseConditionLoose(raw: unknown): CardCondition {
  if (typeof raw !== 'string') return 'NM';
  const cleaned = raw.trim();
  const upper = cleaned.toUpperCase();
  if (upper === 'NM' || upper === 'M' || upper.includes('NEAR MINT') || upper === 'MINT') {
    return 'NM';
  }
  if (upper === 'LP' || upper.includes('LIGHT')) return 'LP';
  if (upper === 'MP' || upper.includes('MODERATE')) return 'MP';
  if (upper === 'HP' || upper.includes('HEAVY') || upper.includes('DAMAGED') || upper === 'DMG') {
    return 'HP';
  }
  if (
    upper === 'GRADED' ||
    upper.includes('PSA') ||
    upper.includes('BGS') ||
    upper.includes('CGC') ||
    upper.includes('TAG')
  ) {
    return 'Graded';
  }
  return normalizeCondition(cleaned);
}

function parseMoney(raw: unknown): number {
  if (typeof raw === 'number') return clampNumber(raw, 0, 100000, 2);
  if (typeof raw !== 'string') return 0;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? clampNumber(n, 0, 100000, 2) : 0;
}

function parseIntLoose(raw: unknown, min: number, max: number, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return clampInt(raw, min, max);
  }
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[,\s]/g, '');
  if (!cleaned) return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? clampInt(n, min, max) : fallback;
}

function normalizeHeaderKey(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

const HEADER_ALIASES: Record<keyof VaultCardInput, string[]> = {
  cardCode: ['cardcode', 'code', 'cardsetid', 'cardnumber', 'number', 'cardid', 'sku'],
  cardName: ['cardname', 'name', 'productname', 'title', 'card'],
  setCode: ['setcode', 'setid', 'set', 'expansioncode'],
  setName: ['setname', 'expansion', 'expansionname', 'series'],
  color: ['color', 'colour', 'cardcolor', 'colors'],
  cardType: ['type', 'cardtype', 'category'],
  rarity: ['rarity', 'cardrarity'],
  parallelArt: ['parallelart', 'parallel', 'altart', 'alt', 'alternateart', 'isparallel', 'variant'],
  condition: ['condition', 'cond', 'grade'],
  quantity: ['quantity', 'qty', 'count', 'copies', 'owned', 'amount'],
  unitPriceUsd: ['unitpriceusd', 'unitprice', 'price', 'priceusd', 'marketprice', 'marketpriceusd', 'valueusd'],
  costOrLife: ['costorlife', 'costlife', 'cost', 'life', 'cardcost'],
  power: ['power', 'cardpower'],
  counter: ['counter', 'counteramount'],
  notes: ['notes', 'note', 'comment', 'comments'],
  imageUrl: ['imageurl', 'image', 'cardimage', 'img', 'artworkurl'],
};

function findHeaderRowIndex(rows: string[][]): {
  headerIndex: number;
  columnMap: Partial<Record<keyof VaultCardInput, number>>;
} {
  const maxScan = Math.min(rows.length, 25);

  for (let i = 0; i < maxScan; i++) {
    const row = rows[i];
    if (!row || row.length < 2) continue;

    const normalizedCells = row.map(normalizeHeaderKey);
    const colMap: Partial<Record<keyof VaultCardInput, number>> = {};

    (Object.keys(HEADER_ALIASES) as Array<keyof VaultCardInput>).forEach((field) => {
      const aliases = HEADER_ALIASES[field];
      const idx = normalizedCells.findIndex((cell) => aliases.includes(cell));
      if (idx >= 0) {
        colMap[field] = idx;
      }
    });

    // Must at least have cardCode (or cardName + quantity)
    if (colMap.cardCode !== undefined) {
      return { headerIndex: i, columnMap: colMap };
    }
  }

  return { headerIndex: -1, columnMap: {} };
}

function buildInputFromRecord(
  rec: Partial<Record<keyof VaultCardInput, unknown>>,
  existingByCode: Map<string, VaultCard>,
): VaultCardInput | null {
  const rawCode = typeof rec.cardCode === 'string' ? unescapeFormulaPrefix(rec.cardCode) : String(rec.cardCode ?? '').trim();
  if (!rawCode) return null;

  const cardCode = normalizeCardCode(rawCode).slice(0, 24);
  if (!cardCode) return null;

  const existing = existingByCode.get(cardCode);

  const rawName =
    typeof rec.cardName === 'string' ? unescapeFormulaPrefix(rec.cardName) : String(rec.cardName ?? '').trim();
  const cardName = (rawName || existing?.cardName || cardCode).slice(0, 120);

  const rawSetCode =
    typeof rec.setCode === 'string' ? unescapeFormulaPrefix(rec.setCode) : String(rec.setCode ?? '').trim();
  const setCode = (rawSetCode || existing?.setCode || deriveSetCodeFromCardCode(cardCode)).slice(0, 20);

  const rawSetName =
    typeof rec.setName === 'string' ? unescapeFormulaPrefix(rec.setName) : String(rec.setName ?? '').trim();
  const setName = (rawSetName || existing?.setName || setCode).slice(0, 100);

  const rawColor =
    typeof rec.color === 'string' ? unescapeFormulaPrefix(rec.color) : String(rec.color ?? '').trim();
  const color = (rawColor || existing?.color || 'Red').slice(0, 40);

  const rawType =
    typeof rec.cardType === 'string' ? unescapeFormulaPrefix(rec.cardType) : String(rec.cardType ?? '').trim();
  const cardType = rawType ? normalizeCardType(rawType) : existing?.cardType ?? 'Character';

  const rawRarity =
    typeof rec.rarity === 'string' ? unescapeFormulaPrefix(rec.rarity) : String(rec.rarity ?? '').trim();
  const rarity = rawRarity ? normalizeCardRarity(rawRarity) : existing?.rarity ?? 'C';

  const parallelArt =
    rec.parallelArt !== undefined && rec.parallelArt !== ''
      ? parseBooleanFlag(rec.parallelArt)
      : false;

  const condition =
    rec.condition !== undefined && rec.condition !== ''
      ? parseConditionLoose(rec.condition)
      : 'NM';

  const quantity = parseIntLoose(rec.quantity, 1, 999, 1);

  const unitPriceUsd =
    rec.unitPriceUsd !== undefined && rec.unitPriceUsd !== ''
      ? parseMoney(rec.unitPriceUsd)
      : existing?.unitPriceUsd ?? 0;

  const costOrLife =
    rec.costOrLife !== undefined && rec.costOrLife !== ''
      ? parseIntLoose(rec.costOrLife, 0, 20, existing?.costOrLife ?? 0)
      : existing?.costOrLife ?? 0;

  const power =
    rec.power !== undefined && rec.power !== ''
      ? parseIntLoose(rec.power, 0, 30000, existing?.power ?? 0)
      : existing?.power ?? 0;

  const counter =
    rec.counter !== undefined && rec.counter !== ''
      ? parseIntLoose(rec.counter, 0, 10000, existing?.counter ?? 0)
      : existing?.counter ?? 0;

  const rawNotes =
    typeof rec.notes === 'string' ? unescapeFormulaPrefix(rec.notes) : '';
  const notes = rawNotes.length > 0 ? rawNotes.slice(0, 500) : null;

  const rawImg =
    typeof rec.imageUrl === 'string' ? unescapeFormulaPrefix(rec.imageUrl) : '';
  const imageUrl =
    sanitizeSafeHttpUrl(rawImg) ??
    existing?.imageUrl ??
    sanitizeSafeHttpUrl(getOptcgFallbackImageUrl(cardCode));

  const candidate: VaultCardInput = {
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
  };

  const check = validateCardInput(candidate);
  return check.valid ? check.sanitized : null;
}

function collapseDuplicates(items: VaultCardInput[]): VaultCardInput[] {
  const map = new Map<string, VaultCardInput>();
  for (const item of items) {
    const key = cardStackKey(item.cardCode, item.parallelArt, item.condition);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...item });
    } else {
      map.set(key, {
        ...prev,
        quantity: clampInt(prev.quantity + item.quantity, 1, 999),
        unitPriceUsd: item.unitPriceUsd > 0 ? item.unitPriceUsd : prev.unitPriceUsd,
        imageUrl: prev.imageUrl || item.imageUrl,
        notes: prev.notes || item.notes,
      });
    }
  }
  return Array.from(map.values());
}

function parsePlainTextLines(
  text: string,
  existingByCode: Map<string, VaultCard>,
): ParsedImportResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const items: VaultCardInput[] = [];
  let skippedRows = 0;

  for (const line of lines) {
    // Support "4xOP09-093", "4 OP09-093 Marshall.D.Teach", "OP09-093 x4", "OP09-093"
    const qtyFirst = line.match(/^(\d{1,3})\s*[xX]?\s*([A-Za-z]{1,3}\d{0,2}-?\d{1,3})(?:\s+(.*))?$/);
    const codeFirst = line.match(/^([A-Za-z]{1,3}\d{0,2}-?\d{1,3})(?:\s+[xX]?(\d{1,3}))?(?:\s+(.*))?$/);

    let code = '';
    let qty = 1;
    let name = '';

    if (qtyFirst) {
      qty = parseInt(qtyFirst[1], 10) || 1;
      code = qtyFirst[2];
      name = (qtyFirst[3] || '').trim();
    } else if (codeFirst) {
      code = codeFirst[1];
      qty = codeFirst[2] ? parseInt(codeFirst[2], 10) || 1 : 1;
      name = (codeFirst[3] || '').trim();
    } else {
      skippedRows++;
      continue;
    }

    const built = buildInputFromRecord(
      { cardCode: code, cardName: name, quantity: qty },
      existingByCode,
    );
    if (built) items.push(built);
    else skippedRows++;
  }

  return {
    items: collapseDuplicates(items),
    skippedRows,
    warnings: [],
    detectedFormat: 'text',
  };
}

export function parseCollectionImportText(
  rawText: string,
  fileName: string,
  existingCards: VaultCard[],
): ParsedImportResult {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  const warnings: string[] = [];

  // Index existing cards by cardCode to enrich minimal CSV/text uploads
  const existingByCode = new Map<string, VaultCard>();
  for (const c of existingCards) {
    const code = normalizeCardCode(c.cardCode);
    if (!existingByCode.has(code)) {
      existingByCode.set(code, c);
    }
  }

  if (!trimmed) {
    return {
      items: [],
      skippedRows: 0,
      warnings: ['The uploaded file is empty.'],
      detectedFormat: 'csv',
    };
  }

  const lowerName = fileName.toLowerCase();
  const looksLikeJson =
    lowerName.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{');

  if (looksLikeJson) {
    try {
      const parsed = JSON.parse(trimmed);
      let list: unknown[] = [];
      if (Array.isArray(parsed)) list = parsed;
      else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.cards)) list = obj.cards;
        else if (Array.isArray(obj.collection)) list = obj.collection;
        else if (Array.isArray(obj.items)) list = obj.items;
        else if (Array.isArray(obj.data)) list = obj.data;
      }

      const items: VaultCardInput[] = [];
      let skippedRows = 0;

      for (const entry of list) {
        if (!entry || typeof entry !== 'object') {
          skippedRows++;
          continue;
        }
        const rec = entry as Record<string, unknown>;
        const mapped: Partial<Record<keyof VaultCardInput, unknown>> = {};
        const keyLookup = new Map<string, unknown>();
        for (const [k, v] of Object.entries(rec)) {
          keyLookup.set(normalizeHeaderKey(k), v);
        }

        (Object.keys(HEADER_ALIASES) as Array<keyof VaultCardInput>).forEach((field) => {
          for (const alias of HEADER_ALIASES[field]) {
            if (keyLookup.has(alias)) {
              mapped[field] = keyLookup.get(alias);
              break;
            }
          }
        });

        const built = buildInputFromRecord(mapped, existingByCode);
        if (built) items.push(built);
        else skippedRows++;
      }

      return {
        items: collapseDuplicates(items),
        skippedRows,
        warnings,
        detectedFormat: 'json',
      };
    } catch {
      warnings.push('File looked like JSON but failed JSON parsing; attempting CSV/text fallback.');
    }
  }

  // Try CSV parsing
  const rows = parseCsvRows(trimmed);
  const { headerIndex, columnMap } = findHeaderRowIndex(rows);

  if (headerIndex >= 0 && columnMap.cardCode !== undefined) {
    const items: VaultCardInput[] = [];
    let skippedRows = 0;

    for (let r = headerIndex + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || row.every((cell) => !cell.trim())) continue;

      const mapped: Partial<Record<keyof VaultCardInput, unknown>> = {};
      (Object.keys(columnMap) as Array<keyof VaultCardInput>).forEach((field) => {
        const idx = columnMap[field];
        if (idx !== undefined && idx < row.length) {
          mapped[field] = row[idx];
        }
      });

      const built = buildInputFromRecord(mapped, existingByCode);
      if (built) items.push(built);
      else skippedRows++;
    }

    return {
      items: collapseDuplicates(items),
      skippedRows,
      warnings,
      detectedFormat: 'csv',
    };
  }

  // Fallback to plain-text card list (e.g. "4xOP09-093")
  return parsePlainTextLines(trimmed, existingByCode);
}
