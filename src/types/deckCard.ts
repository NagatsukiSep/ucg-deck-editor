export const deckEditions = { ja: '日本語', en: 'English (US)', ko: '한국어' } as const;
export type DeckEdition = keyof typeof deckEditions;

export function isDeckEdition(value: unknown): value is DeckEdition {
  return value === 'ja' || value === 'en' || value === 'ko';
}

export type DeckCards = {
  [key: string]: number;
}

export type CardDetail = {
  id: string;
  artworks?: CardDetail[];
  artwork_count?: number;
  rarity?: string;
  management_number?: string;
  code?: string;
  group_key?: string;
  limit_count?: number;
  card_data_version?: number;
  effect?: string;
  subtitle?: string;
  flavor_text?: string;
  pronunciation?: string;
  detail_name: string;
  image_url: string;
  thumbnail_image_url?: string;
  level?: number;
  character_name?: string;
  feature_value?: string;
  count?: number;
  type_value?: string;
};

export type DeckAnalysis = {
  [name: string]: {
    [level: string]: number;
  } | number;
};

export type DeckConversionIssue = {
  code: string;
  name: string;
  count: number;
  reason: 'no_card' | 'no_artwork' | 'unavailable' | 'limit';
  edition: DeckEdition;
};

export type DeckDraft = {
  edition: DeckEdition;
  cards: CardDetail[];
  conversionIssues?: DeckConversionIssue[];
};
