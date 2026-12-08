import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OPTCG_BASE = 'https://optcgapi.com';
const FETCH_TIMEOUT_MS = 10_000;
const CATALOG_CACHE_TTL_MS = 30 * 60 * 1000;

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

interface GroundedSource {
  title: string;
  uri: string;
}

let cachedCatalog: { fetchedAt: number; cards: RawOptcgCard[] } | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Check your key in the Settings > Secrets panel.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractGroundingSources(response: unknown): GroundedSource[] {
  const sources: GroundedSource[] = [];
  const seen = new Set<string>();
  const candidates = (
    response as {
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>;
    }
  )?.candidates;

  const chunks = candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return sources;

  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    if (!uri || seen.has(uri)) continue;
    try {
      const parsed = new URL(uri);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      seen.add(uri);
      sources.push({
        uri: parsed.toString(),
        title: (chunk?.web?.title || parsed.hostname).slice(0, 120),
      });
    } catch {
      // Skip invalid URL
    }
  }
  return sources.slice(0, 10);
}

/**
 * Normalize user input like "op09 093", "op9-93", "st01 001", "p 001", "eb05-047", "prb01-001"
 * into official OPTCG code format (e.g., "OP09-093", "ST01-001", "P-001", "EB05-047").
 */
function tryNormalizeCardCode(input: string): string | null {
  const cleaned = input.trim().toUpperCase().replace(/[_\s]+/g, '-');

  // Hyphen/space separated: OP09-093, OP-09-093, OP9-93, ST01-001, EB05-047, PRB01-001
  const separatedMatch = cleaned.match(/^(OP|ST|EB|PRB)-?(\d{1,2})-(\d{1,3})$/);
  if (separatedMatch) {
    const prefix = separatedMatch[1];
    const setNum = separatedMatch[2].padStart(2, '0');
    const cardNum = separatedMatch[3].padStart(3, '0');
    return `${prefix}${setNum}-${cardNum}`;
  }

  // Compact 5-digit code without hyphen: OP09093 -> OP09-093
  const compactMatch = cleaned.match(/^(OP|ST|EB|PRB)(\d{2})(\d{3})$/);
  if (compactMatch) {
    return `${compactMatch[1]}${compactMatch[2]}-${compactMatch[3]}`;
  }

  // Promo cards: P-001, P001, P-1
  const promoMatch = cleaned.match(/^P-?(\d{1,3})$/);
  if (promoMatch) {
    const cardNum = promoMatch[1].padStart(3, '0');
    return `P-${cardNum}`;
  }

  return null;
}

/**
 * Match set-level queries like "OP09", "OP-09", "ST01", "EB01", "PRB01"
 */
function tryNormalizeSetId(input: string): { apiPath: string; label: string } | null {
  const cleaned = input.trim().toUpperCase().replace(/[_\s]+/g, '-');
  const setMatch = cleaned.match(/^(OP|EB|PRB)-?(\d{1,2})$/);
  if (setMatch) {
    const setId = `${setMatch[1]}-${setMatch[2].padStart(2, '0')}`;
    return { apiPath: `/api/sets/${encodeURIComponent(setId)}/`, label: setId };
  }
  const deckMatch = cleaned.match(/^ST-?(\d{1,2})$/);
  if (deckMatch) {
    const deckId = `ST-${deckMatch[1].padStart(2, '0')}`;
    return { apiPath: `/api/decks/${encodeURIComponent(deckId)}/`, label: deckId };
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

async function getCatalogSnapshot(): Promise<RawOptcgCard[]> {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return cachedCatalog.cards;
  }
  const [setCards, deckCards, promoCards] = await Promise.all([
    fetchOptcgJson('/api/allSetCards/'),
    fetchOptcgJson('/api/allSTCards/'),
    fetchOptcgJson('/api/allPromos/'),
  ]);
  const combined = deduplicateCards([...setCards, ...deckCards, ...promoCards]);
  if (combined.length > 0) {
    cachedCatalog = { fetchedAt: Date.now(), cards: combined };
  }
  return combined;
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

function extractJsonArrayFromText(rawText: string): unknown[] {
  const trimmed = rawText.trim();
  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  const firstBracket = candidate.indexOf('[');
  const lastBracket = candidate.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    const slice = candidate.slice(firstBracket, lastBracket + 1);
    const parsed = JSON.parse(slice);
    if (Array.isArray(parsed)) return parsed;
  }

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const slice = candidate.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(slice) as { decks?: unknown[] };
    if (Array.isArray(parsed?.decks)) return parsed.decks;
  }

  return [];
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // OPTCG API proxy supporting card codes, set codes, numbers, and names
  app.get('/api/optcg/search', async (req: Request, res: Response) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!rawQuery || rawQuery.length > 100) {
      res.status(400).json({ error: 'Provide a search query between 1 and 100 characters.' });
      return;
    }

    const normalizedCode = tryNormalizeCardCode(rawQuery);
    const normalizedSet = tryNormalizeSetId(rawQuery);

    try {
      // 1. Exact card code lookup (e.g. OP09-093, OP13-004, ST01-001, P-001)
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

      // 2. Whole set lookup (e.g. OP09, OP-09, ST01, EB01)
      if (normalizedSet) {
        const setResults = await fetchOptcgJson(normalizedSet.apiPath);
        res.json({
          query: rawQuery,
          normalizedCode: normalizedSet.label,
          mode: 'code',
          results: deduplicateCards(setResults).slice(0, 60),
        });
        return;
      }

      // 3. Pure number or partial numeric code (e.g. "004", "093", "119")
      if (/^\d{1,3}$/.test(rawQuery)) {
        const padded = rawQuery.padStart(3, '0');
        const catalog = await getCatalogSnapshot();
        const matches = catalog.filter((c) => {
          const id = String(c.card_set_id || c.card_id || '').toUpperCase();
          return id.endsWith(`-${padded}`) || id.includes(rawQuery);
        });
        res.json({
          query: rawQuery,
          normalizedCode: `-${padded}`,
          mode: 'code',
          results: matches.slice(0, 60),
        });
        return;
      }

      // 4. Name lookup across sets, starter decks, and promos in parallel
      const safeName = encodeURIComponent(rawQuery);
      const [setCards, deckCards, promoCards] = await Promise.all([
        fetchOptcgJson(`/api/sets/filtered/?card_name=${safeName}`),
        fetchOptcgJson(`/api/decks/filtered/?card_name=${safeName}`),
        fetchOptcgJson(`/api/promos/filtered/?card_name=${safeName}`),
      ]);

      let merged = deduplicateCards([...setCards, ...deckCards, ...promoCards]);

      // Fallback partial search against cached catalog if filtered endpoints return empty
      if (merged.length === 0) {
        const catalog = await getCatalogSnapshot();
        const qLower = rawQuery.toLowerCase();
        const qCompact = qLower.replace(/[-\s_]/g, '');
        merged = catalog.filter((c) => {
          const name = String(c.card_name || '').toLowerCase();
          const code = String(c.card_set_id || c.card_id || '').toLowerCase();
          const codeCompact = code.replace(/[-\s_]/g, '');
          const setName = String(c.set_name || '').toLowerCase();
          return (
            name.includes(qLower) ||
            code.includes(qLower) ||
            codeCompact.includes(qCompact) ||
            setName.includes(qLower)
          );
        });
      }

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

  // Gemini + Google Search Grounding: Latest Big Tournament Meta Decks
  app.post('/api/meta-decks', async (req: Request, res: Response) => {
    const regionRaw = typeof req.body?.region === 'string' ? req.body.region.trim() : 'global';
    const allowedRegions = new Set(['global', 'jp', 'regionals', 'rogue']);
    const region = allowedRegions.has(regionRaw) ? regionRaw : 'global';

    const regionPrompts: Record<string, string> = {
      global:
        'the latest major English / Western One Piece Card Game tournaments (Regionals, Championship Finals, Treasure Cups) from recent weeks',
      jp: 'the latest major Japan / Asia One Piece Card Game tournaments (Flagship Battles, Championship Wave, Area Qualifiers) from recent weeks',
      regionals:
        'recent One Piece Card Game Regional Championships and Treasure Cup top-cut winning decklists',
      rogue:
        'recent surprising rogue and off-meta One Piece Card Game decks that topped major Regionals, Treasure Cups, or Flagship events',
    };

    try {
      const ai = getGeminiClient();
      const prompt = [
        `Search the web for ${regionPrompts[region]}.`,
        'Return 6 distinct, real, currently competitive One Piece TCG tournament top-cut decks based on your search results.',
        'For EACH deck, include real official OPTCG card codes (like OP09-081, OP10-001, OP11-040, OP13-004, ST01-012, EB01-012, etc.) for the leader and 10 to 16 core main-deck cards with realistic playset quantities (1 to 4).',
        'Respond with ONLY a valid JSON array (inside a ```json code block) where each object has these exact keys:',
        '- deckName (string, concise archetype name)',
        '- leaderCode (string, official OPTCG code e.g. OP09-081)',
        '- leaderName (string, official leader character name)',
        '- colors (string, e.g. "Red/Black" or "Blue")',
        '- tier (one of "S", "A", "B", "Rogue")',
        '- tournament (string, specific real tournament name and month/year)',
        '- placement (string, e.g. "1st Place", "Top 4", "Top 8")',
        '- formatTag (string, e.g. "OP-13", "OP-11", "OP-10", "OP-09")',
        '- winRatePercent (number 0-100)',
        '- metaSharePercent (number 0-100)',
        '- strategy (string, 2-3 crisp sentences on gameplan and why it won)',
        '- keyTechs (array of 2-3 short strings naming standout tech cards or matchups)',
        '- cards (array of objects: { cardCode, cardName, quantity, cardType, cost })',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const text = response.text ?? '';
      const parsedDecks = extractJsonArrayFromText(text);
      const sources = extractGroundingSources(response);

      if (parsedDecks.length === 0) {
        res.status(502).json({
          error:
            'Gemini returned an unexpected format for tournament decks. Please try refreshing.',
        });
        return;
      }

      res.json({
        region,
        fetchedAt: new Date().toISOString(),
        decks: parsedDecks.slice(0, 8),
        sources,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to fetch tournament meta decks.';
      const status = message.includes('429') || message.includes('RESOURCE_EXHAUSTED') ? 429 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Gemini TCG Coach: Personalized Coaching on User's Cards & Decks
  app.post('/api/coach', async (req: Request, res: Response) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message || message.length > 2000) {
      res.status(400).json({ error: 'Please enter a coaching question (1–2000 characters).' });
      return;
    }

    const useWebSearch = Boolean(req.body?.useWebSearch);
    const history = Array.isArray(req.body?.history)
      ? (req.body.history as Array<{ role?: string; text?: string }>).slice(-8)
      : [];
    const contextSummary =
      typeof req.body?.contextSummary === 'string'
        ? req.body.contextSummary.slice(0, 14000)
        : '';

    try {
      const ai = getGeminiClient();

      const systemInstruction = [
        'You are Grand Line Coach, an expert competitive One Piece Trading Card Game (OPTCG) deckbuilding and gameplay coach.',
        'You have access to the player’s real synced card binder and saved decks provided in the context below.',
        'Give concise, practical, tournament-grade advice:',
        '- Reference exact card codes (e.g., OP09-093, OP13-004, EB05-047) and distinguish between cards the player ALREADY OWNS vs cards they still need to acquire.',
        '- Evaluate DON!! curve, 2000-counter count (typically 10–14), blockers, searchers, bricks/non-counters, and matchup plans.',
        '- Format responses cleanly with short headings and tight bullet points so they read effortlessly on iPhone Safari and desktop.',
        '- If the user asks about a specific card or deck from a newer set or current meta, use accurate OPTCG rules (DON!! attachment, Leader life, Trigger, Counter step, Rush, Blocker).',
      ].join('\n');

      const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

      if (contextSummary) {
        contents.push({
          role: 'user',
          parts: [
            {
              text: `Here is my live Grand Line Vault collection & deck context for this coaching session:\n\n${contextSummary}`,
            },
          ],
        });
        contents.push({
          role: 'model',
          parts: [
            {
              text: 'Understood. I have reviewed your binder inventory and decklists and will tailor my OPTCG coaching specifically to the cards you own and the decks you are building.',
            },
          ],
        });
      }

      for (const turn of history) {
        if (!turn?.text) continue;
        const role = turn.role === 'model' ? 'model' : 'user';
        contents.push({
          role,
          parts: [{ text: String(turn.text).slice(0, 2000) }],
        });
      }

      contents.push({
        role: 'user',
        parts: [{ text: message }],
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          ...(useWebSearch ? { tools: [{ googleSearch: {} }] } : {}),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const reply = (response.text ?? '').trim();
      if (!reply) {
        res.status(502).json({ error: 'Coach returned an empty response. Please try again.' });
        return;
      }

      const sources = useWebSearch ? extractGroundingSources(response) : [];
      res.json({ reply, sources });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to reach Gemini Coach.';
      const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 500;
      res.status(status).json({ error: msg });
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
