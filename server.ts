import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OPTCG_BASE = 'https://optcgapi.com';
const FETCH_TIMEOUT_MS = 10_000;

interface RawOptcgCard {
  card_set_id?: string | null;
  card_id?: string | null;
  set_id?: string | null;
  set_name?: string | null;
  card_name?: string | null;
  card_color?: string | null;
  card_type?: string | null;
  rarity?: string | null;
  life?: string | number | null;
  card_cost?: string | number | null;
  card_power?: string | number | null;
  counter_amount?: string | number | null;
  market_price?: string | number | null;
  inventory_price?: string | number | null;
  card_image_id?: string | null;
  card_image?: string | null;
  card_text?: string | null;
  sub_types?: string | null;
  attribute?: string | null;
}

/**
 * Normalize user input like "op09 093", "op9-93", "st01 001", "p 001", "eb01 012", "prb01-001"
 * into official OPTCG code format (e.g., "OP09-093", "ST01-001", "P-001", "EB01-012", "PRB01-001").
 */
function tryNormalizeCardCode(input: string): string | null {
  const cleaned = input.trim().toUpperCase().replace(/[_\s]+/g, '-');

  // Match booster sets / starter decks / extra boosters / premium boosters: OP09-093, OP9-93, ST01-001, EB01-001, PRB01-001
  const standardMatch = cleaned.match(/^(OP|ST|EB|PRB)-?(\d{1,2})-?(\d{1,3})$/);
  if (standardMatch) {
    const prefix = standardMatch[1];
    const setNum = standardMatch[2].padStart(2, '0');
    const cardNum = standardMatch[3].padStart(3, '0');
    return `${prefix}${setNum}-${cardNum}`;
  }

  // Match promo cards: P-001, P001, P-1
  const promoMatch = cleaned.match(/^P-?(\d{1,3})$/);
  if (promoMatch) {
    const cardNum = promoMatch[1].padStart(3, '0');
    return `P-${cardNum}`;
  }

  return null;
}

async function fetchOptcgJson(apiPath: string): Promise<RawOptcgCard[]> {
  // Enforce strict origin allowlist against optcgapi.com
  const targetUrl = new URL(apiPath, OPTCG_BASE);
  if (targetUrl.origin !== OPTCG_BASE) {
    return [];
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'GrandLineVault/1.0',
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      return [];
    }

    const data: unknown = await res.json();
    if (Array.isArray(data)) {
      return data as RawOptcgCard[];
    }
    if (data && typeof data === 'object' && !('error' in data)) {
      return [data as RawOptcgCard];
    }
    return [];
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

function deduplicateCards(cards: RawOptcgCard[]): RawOptcgCard[] {
  const seen = new Set<string>();
  const out: RawOptcgCard[] = [];
  for (const card of cards) {
    const key = [
      card.card_set_id || card.card_id || '',
      card.card_image_id || '',
      card.card_name || '',
      card.card_image || '',
    ].join('|');
    if (!seen.has(key)) {
      seen.add(key);
      out.push(card);
    }
  }
  return out;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // OPTCG API proxy for code or name search
  app.get('/api/optcg/search', async (req: Request, res: Response) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!rawQuery || rawQuery.length > 100) {
      res.status(400).json({ error: 'Provide a search query between 1 and 100 characters.' });
      return;
    }

    const normalizedCode = tryNormalizeCardCode(rawQuery);

    try {
      if (normalizedCode) {
        const safeCode = encodeURIComponent(normalizedCode);
        const endpoints: string[] = [];

        if (normalizedCode.startsWith('ST')) {
          endpoints.push(`/api/decks/card/${safeCode}/`, `/api/sets/card/${safeCode}/`);
        } else if (normalizedCode.startsWith('P-')) {
          endpoints.push(`/api/promos/card/${safeCode}/`, `/api/sets/card/${safeCode}/`);
        } else {
          endpoints.push(
            `/api/sets/card/${safeCode}/`,
            `/api/decks/card/${safeCode}/`,
            `/api/promos/card/${safeCode}/`,
          );
        }

        const batches = await Promise.all(endpoints.map((ep) => fetchOptcgJson(ep)));
        const merged = deduplicateCards(batches.flat());

        res.json({
          query: rawQuery,
          normalizedCode,
          mode: 'code',
          results: merged.slice(0, 60),
        });
        return;
      }

      // Name lookup across sets, starter decks, and promos in parallel
      const safeName = encodeURIComponent(rawQuery);
      const [setCards, deckCards, promoCards] = await Promise.all([
        fetchOptcgJson(`/api/sets/filtered/?card_name=${safeName}`),
        fetchOptcgJson(`/api/decks/filtered/?card_name=${safeName}`),
        fetchOptcgJson(`/api/promos/filtered/?card_name=${safeName}`),
      ]);

      const merged = deduplicateCards([...setCards, ...deckCards, ...promoCards]);
      res.json({
        query: rawQuery,
        normalizedCode: null,
        mode: 'name',
        results: merged.slice(0, 60),
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach OPTCG API right now. Please try again.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Grand Line Vault server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
