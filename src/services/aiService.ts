import type {
  CoachMessage,
  GroundedSource,
  MetaRegionFilter,
  SavedDeck,
  TournamentMetaDeck,
  VaultCard,
} from '../types';
import {
  clampInt,
  clampNumber,
  normalizeCardCode,
  normalizeDeckCardEntryFromFirestore,
  normalizeDeckTier,
} from '../utils/validators';
import { getOptcgFallbackImageUrl } from './optcgService';

export interface MetaDecksResponse {
  region: MetaRegionFilter;
  fetchedAt: string;
  decks: TournamentMetaDeck[];
  sources: GroundedSource[];
}

export async function fetchTournamentMetaDecks(
  region: MetaRegionFilter,
): Promise<MetaDecksResponse> {
  const res = await fetch('/api/meta-decks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ region }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(
        'Tournament Meta API endpoint was not found (404). If hosting on Netlify, redeploy with the updated netlify.toml and netlify/functions folder and set GEMINI_API_KEY in Netlify Environment Variables.',
      );
    }
    throw new Error(
      typeof body?.error === 'string'
        ? body.error
        : `Unable to load tournament decks (${res.status}).`,
    );
  }

  const rawDecks = Array.isArray(body?.decks) ? (body.decks as Array<Record<string, unknown>>) : [];
  const decks: TournamentMetaDeck[] = rawDecks.map((d) => {
    const leaderCode = normalizeCardCode(String(d.leaderCode ?? '')).slice(0, 24);
    const rawCards = Array.isArray(d.cards) ? d.cards : [];
    const cards = rawCards.slice(0, 60).map((entry) => {
      const normalized = normalizeDeckCardEntryFromFirestore(entry);
      return {
        ...normalized,
        imageUrl: normalized.imageUrl ?? getOptcgFallbackImageUrl(normalized.cardCode),
      };
    });

    return {
      deckName: String(d.deckName ?? 'Tournament Deck').slice(0, 120),
      leaderCode: leaderCode || 'OP01-001',
      leaderName: String(d.leaderName ?? leaderCode ?? 'Leader').slice(0, 100),
      colors: String(d.colors ?? 'Red').slice(0, 40),
      tier: normalizeDeckTier(typeof d.tier === 'string' ? d.tier : 'A'),
      tournament: String(d.tournament ?? 'Major Tournament').slice(0, 140),
      placement: String(d.placement ?? 'Top Cut').slice(0, 60),
      formatTag: String(d.formatTag ?? 'Current Meta').slice(0, 40),
      winRatePercent: clampNumber(Number(d.winRatePercent ?? 55), 0, 100, 1),
      metaSharePercent: clampNumber(Number(d.metaSharePercent ?? 5), 0, 100, 1),
      strategy: String(d.strategy ?? '').slice(0, 600),
      keyTechs: Array.isArray(d.keyTechs)
        ? d.keyTechs.map((t) => String(t).slice(0, 120)).slice(0, 4)
        : [],
      cards: cards.map((c) => ({
        ...c,
        quantity: clampInt(c.quantity, 1, 4),
      })),
    };
  });

  const sources: GroundedSource[] = Array.isArray(body?.sources) ? body.sources : [];

  return {
    region,
    fetchedAt: typeof body?.fetchedAt === 'string' ? body.fetchedAt : new Date().toISOString(),
    decks,
    sources,
  };
}

export function buildVaultCoachContext(
  cards: VaultCard[],
  decks: SavedDeck[],
  focusDeck: SavedDeck | null,
  focusMetaDeck: TournamentMetaDeck | null,
  focusCard: VaultCard | null,
): string {
  const lines: string[] = [];

  // 1. Binder summary
  const totalCopies = cards.reduce((s, c) => s + c.quantity, 0);
  const totalValue = cards.reduce((s, c) => s + c.quantity * c.unitPriceUsd, 0);
  const ownedMap = new Map<string, { qty: number; name: string; color: string; type: string }>();

  for (const c of cards) {
    const code = normalizeCardCode(c.cardCode);
    const existing = ownedMap.get(code);
    if (existing) {
      existing.qty += c.quantity;
    } else {
      ownedMap.set(code, {
        qty: c.quantity,
        name: c.cardName,
        color: c.color,
        type: c.cardType,
      });
    }
  }

  lines.push(
    `BINDER SUMMARY: ${totalCopies} total copies, ${ownedMap.size} distinct cards, estimated value $${totalValue.toFixed(2)}.`,
  );

  // Leaders owned
  const ownedLeaders = cards
    .filter((c) => c.cardType === 'Leader')
    .slice(0, 25)
    .map((c) => `${c.cardCode} ${c.cardName} (${c.color})`);
  if (ownedLeaders.length > 0) {
    lines.push(`OWNED LEADERS: ${ownedLeaders.join(', ')}`);
  }

  // Selected Saved Deck deep context
  if (focusDeck) {
    lines.push('');
    lines.push(`FOCUSED SAVED DECK: "${focusDeck.deckName}"`);
    lines.push(
      `Leader: ${focusDeck.leaderCode} ${focusDeck.leaderName} (${focusDeck.colors}) | Tier ${focusDeck.tier} | Format ${focusDeck.formatTag} | Tournament: ${focusDeck.tournament} (${focusDeck.placement})`,
    );
    if (focusDeck.strategy) lines.push(`Notes: ${focusDeck.strategy}`);
    lines.push('Decklist (Required vs Owned in Binder):');
    for (const entry of focusDeck.cards) {
      const code = normalizeCardCode(entry.cardCode);
      const owned = ownedMap.get(code)?.qty ?? 0;
      const displayName =
        entry.cardName && entry.cardName !== code
          ? entry.cardName
          : ownedMap.get(code)?.name || code;
      lines.push(`- ${entry.quantity}x ${code} ${displayName} [Owned: ${owned}]`);
    }

    // Also include owned cards matching this deck's colors as upgrade pool
    const deckColors = focusDeck.colors
      .toLowerCase()
      .split(/[/,\s-]+/)
      .filter(Boolean);
    const colorPool = Array.from(ownedMap.entries())
      .filter(([, info]) =>
        deckColors.some((dc) => info.color.toLowerCase().includes(dc)),
      )
      .slice(0, 80)
      .map(([code, info]) => `${info.qty}x ${code} ${info.name} (${info.type})`);
    if (colorPool.length > 0) {
      lines.push(`OWNED BINDER POOL IN DECK COLORS (${focusDeck.colors}): ${colorPool.join('; ')}`);
    }
  } else if (focusMetaDeck) {
    lines.push('');
    lines.push(`FOCUSED TOURNAMENT META DECK: "${focusMetaDeck.deckName}"`);
    lines.push(
      `Leader: ${focusMetaDeck.leaderCode} ${focusMetaDeck.leaderName} (${focusMetaDeck.colors}) | Tier ${focusMetaDeck.tier} | ${focusMetaDeck.tournament} (${focusMetaDeck.placement})`,
    );
    lines.push(`Strategy: ${focusMetaDeck.strategy}`);
    lines.push('Core Cards (Required vs Owned in Binder):');
    for (const entry of focusMetaDeck.cards) {
      const code = normalizeCardCode(entry.cardCode);
      const owned = ownedMap.get(code)?.qty ?? 0;
      lines.push(`- ${entry.quantity}x ${code} ${entry.cardName} [Owned: ${owned}]`);
    }
  } else if (focusCard) {
    lines.push('');
    lines.push(
      `FOCUSED CARD: ${focusCard.cardCode} ${focusCard.cardName} | ${focusCard.color} ${focusCard.cardType} | Rarity ${focusCard.rarity} | Cost/Life ${focusCard.costOrLife} | Power ${focusCard.power} | Counter ${focusCard.counter} | Owned: ${focusCard.quantity}x | Price: $${focusCard.unitPriceUsd.toFixed(2)}`,
    );
  }

  // Always list saved deck names briefly + top binder cards
  if (decks.length > 0 && !focusDeck) {
    lines.push('');
    lines.push(
      `USER SAVED DECKS (${decks.length}): ${decks
        .slice(0, 15)
        .map((d) => `"${d.deckName}" (${d.leaderCode} ${d.leaderName}, ${d.colors})`)
        .join('; ')}`,
    );
  }

  // Provide top playsets / high-value cards from binder for general recommendations
  if (!focusDeck) {
    const notable = Array.from(ownedMap.entries())
      .sort((a, b) => b[1].qty - a[1].qty)
      .slice(0, 90)
      .map(([code, info]) => `${info.qty}x ${code} ${info.name} (${info.color} ${info.type})`);
    if (notable.length > 0) {
      lines.push('');
      lines.push(`OWNED BINDER HIGHLIGHTS: ${notable.join('; ')}`);
    }
  }

  return lines.join('\n').slice(0, 13500);
}

export async function sendCoachMessage(params: {
  message: string;
  history: CoachMessage[];
  contextSummary: string;
  useWebSearch: boolean;
}): Promise<{ reply: string; sources: GroundedSource[] }> {
  const res = await fetch('/api/coach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      message: params.message,
      history: params.history.slice(-8).map((m) => ({ role: m.role, text: m.text })),
      contextSummary: params.contextSummary,
      useWebSearch: params.useWebSearch,
    }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(
        'Gemini Coach API endpoint was not found (404). If hosting on Netlify, redeploy with the updated netlify.toml and netlify/functions folder and add GEMINI_API_KEY in Netlify Environment Variables.',
      );
    }
    throw new Error(
      typeof body?.error === 'string'
        ? body.error
        : `Gemini Coach request failed (${res.status}).`,
    );
  }

  return {
    reply: String(body?.reply ?? ''),
    sources: Array.isArray(body?.sources) ? body.sources : [],
  };
}
