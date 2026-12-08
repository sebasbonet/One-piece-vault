import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const OPTCG_BASE = 'https://optcgapi.com';
const FETCH_TIMEOUT_MS = 10_000;
const CATALOG_CACHE_TTL_MS = 30 * 60 * 1000;

export interface RawOptcgCard {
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

export interface GroundedSource {
  title: string;
  uri: string;
}

export interface HandlerResult {
  status: number;
  body: Record<string, unknown>;
}

let cachedCatalog: { fetchedAt: number; cards: RawOptcgCard[] } | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your hosting environment variables (Netlify Site configuration → Environment variables, or AI Studio Settings → Secrets).',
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

function formatGeminiError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error);

  // Unwrap nested JSON error messages returned by the SDK
  let parsedMessage = raw;
  let parsedCode = 500;
  try {
    const obj = JSON.parse(raw) as { error?: { code?: number; message?: string; status?: string } };
    if (obj?.error?.message) {
      parsedMessage = obj.error.message;
    }
    if (typeof obj?.error?.code === 'number') {
      parsedCode = obj.error.code;
    }
  } catch {
    // Plain error string
  }

  if (parsedCode === 429 || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message:
        'Gemini API quota limit reached. Please wait a moment and try again, or check your key in Settings > Secrets.',
    };
  }
  if (parsedCode === 403 || parsedCode === 401 || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message:
        'Gemini API key was rejected. Verify GEMINI_API_KEY in your environment variables or Settings > Secrets.',
    };
  }
  if (parsedCode === 503 || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return {
      status: 503,
      message:
        'Gemini is experiencing temporary high demand right now. Please try again in a few seconds.',
    };
  }
  return {
    status: parsedCode >= 400 && parsedCode < 600 ? parsedCode : 500,
    message: parsedMessage || 'Unable to complete Gemini request.',
  };
}

function isTransientError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error);
  return (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('ECONNRESET')
  );
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: unknown;
    systemInstruction?: string;
    useGoogleSearch?: boolean;
  },
) {
  const baseConfig: Record<string, unknown> = {};
  if (params.systemInstruction) {
    baseConfig.systemInstruction = params.systemInstruction;
  }
  if (params.useGoogleSearch) {
    baseConfig.tools = [{ googleSearch: {} }];
  }

  const attempts: Array<{ model: string; thinking?: ThinkingLevel; delayMs: number }> = [
    { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, delayMs: 0 },
    { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, delayMs: 1200 },
    { model: 'gemini-3.1-flash-lite', delayMs: 600 },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await sleep(attempt.delayMs);
    }
    try {
      const config = attempt.thinking
        ? { ...baseConfig, thinkingConfig: { thinkingLevel: attempt.thinking } }
        : { ...baseConfig };

      return await ai.models.generateContent({
        model: attempt.model,
        contents: params.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config,
      });
    } catch (err) {
      lastError = err;
      if (!isTransientError(err)) {
        throw err;
      }
    }
  }

  throw lastError;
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

function tryNormalizeCardCode(input: string): string | null {
  const cleaned = input.trim().toUpperCase().replace(/[_\s]+/g, '-');

  const separatedMatch = cleaned.match(/^(OP|ST|EB|PRB)-?(\d{1,2})-(\d{1,3})$/);
  if (separatedMatch) {
    const prefix = separatedMatch[1];
    const setNum = separatedMatch[2].padStart(2, '0');
    const cardNum = separatedMatch[3].padStart(3, '0');
    return `${prefix}${setNum}-${cardNum}`;
  }

  const compactMatch = cleaned.match(/^(OP|ST|EB|PRB)(\d{2})(\d{3})$/);
  if (compactMatch) {
    return `${compactMatch[1]}${compactMatch[2]}-${compactMatch[3]}`;
  }

  const promoMatch = cleaned.match(/^P-?(\d{1,3})$/);
  if (promoMatch) {
    const cardNum = promoMatch[1].padStart(3, '0');
    return `P-${cardNum}`;
  }

  return null;
}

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

    if (!res.ok) return [];

    const data: unknown = await res.json();
    if (Array.isArray(data)) return data as RawOptcgCard[];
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

function extractJsonArrayFromText(rawText: string): unknown[] {
  const trimmed = rawText.trim();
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

export async function handleOptcgSearch(rawQueryInput: string): Promise<HandlerResult> {
  const rawQuery = rawQueryInput.trim();
  if (!rawQuery || rawQuery.length > 100) {
    return {
      status: 400,
      body: { error: 'Provide a search query between 1 and 100 characters.' },
    };
  }

  const normalizedSet = tryNormalizeSetId(rawQuery);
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

      return {
        status: 200,
        body: {
          query: rawQuery,
          normalizedCode,
          mode: 'code',
          results: merged.slice(0, 60),
        },
      };
    }

    if (normalizedSet) {
      const setResults = await fetchOptcgJson(normalizedSet.apiPath);
      return {
        status: 200,
        body: {
          query: rawQuery,
          normalizedCode: normalizedSet.label,
          mode: 'code',
          results: deduplicateCards(setResults).slice(0, 60),
        },
      };
    }

    if (/^\d{1,3}$/.test(rawQuery)) {
      const padded = rawQuery.padStart(3, '0');
      const catalog = await getCatalogSnapshot();
      const matches = catalog.filter((c) => {
        const id = String(c.card_set_id || c.card_id || '').toUpperCase();
        return id.endsWith(`-${padded}`) || id.includes(rawQuery);
      });
      return {
        status: 200,
        body: {
          query: rawQuery,
          normalizedCode: `-${padded}`,
          mode: 'code',
          results: matches.slice(0, 60),
        },
      };
    }

    const safeName = encodeURIComponent(rawQuery);
    const [setCards, deckCards, promoCards] = await Promise.all([
      fetchOptcgJson(`/api/sets/filtered/?card_name=${safeName}`),
      fetchOptcgJson(`/api/decks/filtered/?card_name=${safeName}`),
      fetchOptcgJson(`/api/promos/filtered/?card_name=${safeName}`),
    ]);

    let merged = deduplicateCards([...setCards, ...deckCards, ...promoCards]);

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

    return {
      status: 200,
      body: {
        query: rawQuery,
        normalizedCode: null,
        mode: 'name',
        results: merged.slice(0, 60),
      },
    };
  } catch {
    return {
      status: 502,
      body: { error: 'Unable to reach OPTCG API right now. Please try again.' },
    };
  }
}

export async function handleMetaDecks(inputBody: Record<string, unknown>): Promise<HandlerResult> {
  const regionRaw = typeof inputBody?.region === 'string' ? inputBody.region.trim() : 'global';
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

    const response = await generateWithFallback(ai, {
      contents: prompt,
      useGoogleSearch: true,
    });

    const text = response.text ?? '';
    const parsedDecks = extractJsonArrayFromText(text);
    const sources = extractGroundingSources(response);

    if (parsedDecks.length === 0) {
      return {
        status: 502,
        body: {
          error:
            'Gemini returned an unexpected format for tournament decks. Please try refreshing.',
        },
      };
    }

    return {
      status: 200,
      body: {
        region,
        fetchedAt: new Date().toISOString(),
        decks: parsedDecks.slice(0, 8),
        sources,
      },
    };
  } catch (error) {
    const formatted = formatGeminiError(error);
    return {
      status: formatted.status,
      body: { error: formatted.message },
    };
  }
}

export async function handleCoach(inputBody: Record<string, unknown>): Promise<HandlerResult> {
  const message = typeof inputBody?.message === 'string' ? inputBody.message.trim() : '';
  if (!message || message.length > 2000) {
    return {
      status: 400,
      body: { error: 'Please enter a coaching question (1–2000 characters).' },
    };
  }

  const useWebSearch = Boolean(inputBody?.useWebSearch);
  const history = Array.isArray(inputBody?.history)
    ? (inputBody.history as Array<{ role?: string; text?: string }>).slice(-8)
    : [];
  const contextSummary =
    typeof inputBody?.contextSummary === 'string' ? inputBody.contextSummary.slice(0, 14000) : '';

  try {
    const ai = getGeminiClient();

    const systemInstruction = [
      'You are Grand Line Coach, an expert competitive One Piece Trading Card Game (OPTCG) deckbuilding and gameplay coach.',
      'You have access to the player’s real synced card binder and saved decks provided in the context below.',
      'Give concise, practical, tournament-grade advice:',
      '- Reference exact card codes (e.g., OP09-093, OP13-004, EB05-047) and distinguish between cards the player ALREADY OWNS vs cards they still need to acquire.',
      '- Evaluate DON!! curve, 2000-counter count (typically 10–14), blockers, searchers, bricks/non-counters, and matchup plans.',
      '- Format responses cleanly with short headings and tight bullet points so they read effortlessly on iPhone Safari and desktop.',
      '- Use accurate OPTCG rules (DON!! attachment, Leader life, Trigger, Counter step, Rush, Blocker).',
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

    const response = await generateWithFallback(ai, {
      contents,
      systemInstruction,
      useGoogleSearch: useWebSearch,
    });

    const reply = (response.text ?? '').trim();
    if (!reply) {
      return {
        status: 502,
        body: { error: 'Coach returned an empty response. Please try again.' },
      };
    }

    const sources = useWebSearch ? extractGroundingSources(response) : [];
    return {
      status: 200,
      body: { reply, sources },
    };
  } catch (error) {
    const formatted = formatGeminiError(error);
    return {
      status: formatted.status,
      body: { error: formatted.message },
    };
  }
}
