import type { Timestamp } from 'firebase/firestore';

export const CARD_TYPES = ['Leader', 'Character', 'Event', 'Stage', 'DON!!'] as const;
export type CardType = (typeof CARD_TYPES)[number];

export const CARD_RARITIES = ['L', 'C', 'UC', 'R', 'SR', 'SEC', 'SP', 'TR', 'P'] as const;
export type CardRarity = (typeof CARD_RARITIES)[number];

export const CARD_CONDITIONS = ['NM', 'LP', 'MP', 'HP', 'Graded'] as const;
export type CardCondition = (typeof CARD_CONDITIONS)[number];

export const DECK_TIERS = ['S', 'A', 'B', 'Rogue'] as const;
export type DeckTier = (typeof DECK_TIERS)[number];

export interface VaultCard {
  id: string;
  userId: string;
  cardCode: string;
  cardName: string;
  setCode: string;
  setName: string;
  color: string;
  cardType: CardType;
  rarity: CardRarity;
  parallelArt: boolean;
  condition: CardCondition;
  quantity: number;
  unitPriceUsd: number;
  costOrLife: number;
  power: number;
  counter: number;
  notes: string | null;
  imageUrl: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VaultCardInput {
  cardCode: string;
  cardName: string;
  setCode: string;
  setName: string;
  color: string;
  cardType: CardType;
  rarity: CardRarity;
  parallelArt: boolean;
  condition: CardCondition;
  quantity: number;
  unitPriceUsd: number;
  costOrLife: number;
  power: number;
  counter: number;
  notes: string | null;
  imageUrl: string | null;
}

export interface DeckCardEntry {
  cardCode: string;
  cardName: string;
  quantity: number;
  cardType?: string;
  cost?: number;
  color?: string;
  imageUrl?: string | null;
  // Preserve any additional keys from Android SavedMetaDeck entries without losing data
  raw?: Record<string, unknown>;
}

export interface SavedDeck {
  id: string;
  userId: string;
  deckName: string;
  leaderCode: string;
  leaderName: string;
  colors: string;
  tier: DeckTier;
  tournament: string;
  placement: string;
  formatTag: string;
  winRatePercent: number;
  metaSharePercent: number;
  strategy: string;
  cards: DeckCardEntry[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SavedDeckInput {
  deckName: string;
  leaderCode: string;
  leaderName: string;
  colors: string;
  tier: DeckTier;
  tournament: string;
  placement: string;
  formatTag: string;
  winRatePercent: number;
  metaSharePercent: number;
  strategy: string;
  cards: DeckCardEntry[];
}

export interface OptcgLookupCard {
  cardCode: string;
  cardName: string;
  setCode: string;
  setName: string;
  color: string;
  cardType: CardType;
  rarity: CardRarity;
  parallelArt: boolean;
  costOrLife: number;
  power: number;
  counter: number;
  marketPriceUsd: number | null;
  inventoryPriceUsd: number | null;
  unitPriceUsd: number;
  imageUrl: string | null;
  cardImageId: string;
  cardText: string;
  subTypes: string;
}

export interface CollectionStats {
  totalCopies: number;
  distinctCards: number;
  playsetsCount: number;
  totalValueUsd: number;
}

export type ActiveTab = 'collection' | 'lookup' | 'decks' | 'tournaments' | 'coach';

export type CollectionSortKey =
  | 'updatedDesc'
  | 'codeAsc'
  | 'valueDesc'
  | 'priceDesc'
  | 'qtyDesc'
  | 'nameAsc';

export interface GroundedSource {
  title: string;
  uri: string;
}

export type MetaRegionFilter = 'global' | 'jp' | 'regionals' | 'rogue';

export interface TournamentMetaDeck {
  deckName: string;
  leaderCode: string;
  leaderName: string;
  colors: string;
  tier: DeckTier;
  tournament: string;
  placement: string;
  formatTag: string;
  winRatePercent: number;
  metaSharePercent: number;
  strategy: string;
  keyTechs: string[];
  cards: DeckCardEntry[];
}

export interface CoachMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  sources?: GroundedSource[];
  timestamp: string;
}

export interface CoachPrefillRequest {
  deckId?: string | null;
  metaDeck?: TournamentMetaDeck | null;
  cardCode?: string | null;
  prompt?: string | null;
}
