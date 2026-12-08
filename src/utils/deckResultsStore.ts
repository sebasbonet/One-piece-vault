import type { SavedDeck, VaultCard } from '../types';
import { TOURNAMENT_STORAGE_KEY, type StoredTournamentDataset } from './tournamentJsonParser';
import { normalizeCardCode } from './validators';

export type MatchOutcome = 'win' | 'loss' | 'draw';

export interface DeckMatchEntry {
  id: string;
  opponentLeader: string;
  opponentLeaderCode?: string | null;
  result: MatchOutcome;
}

export interface DeckTournamentSession {
  id: string;
  date: string; // YYYY-MM-DD
  eventDescription: string; // Tournament / shop name
  matches: DeckMatchEntry[];
  createdAt: string;
}

export type UserDeckResultsMap = Record<string, DeckTournamentSession[]>;

export interface DeckWinRatioStats {
  wins: number;
  losses: number;
  draws: number;
  totalMatches: number;
  totalEvents: number;
  winRatePercent: number | null; // null when 0 matches
}

export interface OpponentMatchupSummary {
  key: string;
  opponentLeader: string;
  opponentLeaderCode: string | null;
  wins: number;
  losses: number;
  draws: number;
  total: number;
  winRatePercent: number;
}

export interface LeaderSuggestion {
  code: string;
  name: string;
  label: string;
  color?: string;
}

const STORAGE_PREFIX = 'glv_deck_results_v1_';

function getStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId || 'guest'}`;
}

export function loadUserDeckResults(userId: string): UserDeckResultsMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as UserDeckResultsMap;
  } catch {
    return {};
  }
}

export function saveUserDeckResults(userId: string, map: UserDeckResultsMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function computeDeckWinRatio(sessions: DeckTournamentSession[]): DeckWinRatioStats {
  let wins = 0;
  let losses = 0;
  let draws = 0;

  for (const session of sessions) {
    for (const m of session.matches) {
      if (m.result === 'win') wins++;
      else if (m.result === 'loss') losses++;
      else if (m.result === 'draw') draws++;
    }
  }

  const totalMatches = wins + losses + draws;
  const winRatePercent =
    totalMatches > 0 ? Number(((wins / totalMatches) * 100).toFixed(1)) : null;

  return {
    wins,
    losses,
    draws,
    totalMatches,
    totalEvents: sessions.length,
    winRatePercent,
  };
}

export function computeMatchupBreakdown(
  sessions: DeckTournamentSession[],
): OpponentMatchupSummary[] {
  const map = new Map<
    string,
    {
      opponentLeader: string;
      opponentLeaderCode: string | null;
      wins: number;
      losses: number;
      draws: number;
    }
  >();

  for (const session of sessions) {
    for (const m of session.matches) {
      const code = m.opponentLeaderCode ? normalizeCardCode(m.opponentLeaderCode) : null;
      const cleanName = m.opponentLeader.trim() || code || 'Unknown Leader';
      const key = code || cleanName.toLowerCase();

      const existing = map.get(key) ?? {
        opponentLeader: cleanName,
        opponentLeaderCode: code,
        wins: 0,
        losses: 0,
        draws: 0,
      };
      if (!existing.opponentLeaderCode && code) {
        existing.opponentLeaderCode = code;
      }
      if (m.result === 'win') existing.wins++;
      else if (m.result === 'loss') existing.losses++;
      else if (m.result === 'draw') existing.draws++;
      map.set(key, existing);
    }
  }

  return Array.from(map.entries())
    .map(([key, v]) => {
      const total = v.wins + v.losses + v.draws;
      return {
        key,
        opponentLeader: v.opponentLeader,
        opponentLeaderCode: v.opponentLeaderCode,
        wins: v.wins,
        losses: v.losses,
        draws: v.draws,
        total,
        winRatePercent: total > 0 ? Number(((v.wins / total) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.total - a.total || b.winRatePercent - a.winRatePercent);
}

const POPULAR_LEADERS: Array<{ code: string; name: string; color: string }> = [
  { code: 'OP18-021', name: 'GP Franky', color: 'Green/Purple' },
  { code: 'OP17-039', name: 'Rocks D. Xebec', color: 'Blue' },
  { code: 'OP09-042', name: 'Buggy', color: 'Blue' },
  { code: 'OP18-079', name: 'BY Spandam', color: 'Black/Yellow' },
  { code: 'OP13-001', name: 'RG Monkey D. Luffy', color: 'Red/Green' },
  { code: 'OP14-001', name: 'Trafalgar Law', color: 'Red' },
  { code: 'OP18-060', name: 'PB Saint Gunko', color: 'Purple/Black' },
  { code: 'ST10-002', name: 'RP Monkey D. Luffy', color: 'Red/Purple' },
  { code: 'OP13-004', name: 'RB Sabo', color: 'Red/Black' },
  { code: 'OP14-041', name: 'UY Boa Hancock', color: 'Blue/Yellow' },
  { code: 'OP10-003', name: 'RP Sugar', color: 'Red/Purple' },
  { code: 'OP15-058', name: 'Enel (Purple)', color: 'Purple' },
  { code: 'OP05-098', name: 'Enel (Yellow)', color: 'Yellow' },
  { code: 'ST30-001', name: 'RG Luffy & Ace', color: 'Red/Green' },
  { code: 'OP18-022', name: 'Green Monkey D. Luffy', color: 'Green' },
  { code: 'OP09-081', name: 'Marshall.D.Teach', color: 'Black' },
  { code: 'OP09-001', name: 'Shanks', color: 'Red' },
  { code: 'OP09-061', name: 'Purple Monkey D. Luffy', color: 'Purple' },
  { code: 'OP01-060', name: 'Blue Donquixote Doflamingo', color: 'Blue' },
  { code: 'OP07-079', name: 'Rob Lucci', color: 'Black' },
  { code: 'EB05-010', name: 'GY Nico Robin', color: 'Green/Yellow' },
];

export function buildLeaderSuggestions(
  ownedCards: VaultCard[],
  savedDecks: SavedDeck[],
): LeaderSuggestion[] {
  const byCode = new Map<string, LeaderSuggestion>();

  const add = (codeRaw: string, nameRaw: string, color?: string) => {
    const code = normalizeCardCode(codeRaw);
    const name = nameRaw.trim();
    if (!code || !name) return;
    if (!byCode.has(code)) {
      byCode.set(code, {
        code,
        name,
        color,
        label: `${name} (${code})`,
      });
    }
  };

  // 1. Leaders from uploaded tournament JSON dataset (if any)
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(TOURNAMENT_STORAGE_KEY);
      if (raw) {
        const ds = JSON.parse(raw) as StoredTournamentDataset;
        if (Array.isArray(ds?.decks)) {
          for (const d of ds.decks) {
            add(d.leaderCode, d.deckName || d.leaderName, d.colors);
          }
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  // 2. Leaders from user's saved decks
  for (const d of savedDecks) {
    add(d.leaderCode, d.leaderName || d.deckName, d.colors);
  }

  // 3. Leaders from user's owned binder cards
  for (const c of ownedCards) {
    if (c.cardType === 'Leader') {
      add(c.cardCode, c.cardName, c.color);
    }
  }

  // 4. Popular meta leaders fallback
  for (const l of POPULAR_LEADERS) {
    add(l.code, l.name, l.color);
  }

  return Array.from(byCode.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function createSessionId(): string {
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createMatchId(): string {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
