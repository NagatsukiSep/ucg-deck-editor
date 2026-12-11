import type { CardDetail, DeckEdition } from "@/types/deckCard";
import { get } from "@/utils/request";

export async function loadSavedDeck(code: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ deck_code: code });
  const [saved] = await get<{ deck_cards: string; card_data_version: number; edition?: DeckEdition }>(
    `/deck?${query}`,
    { signal },
  );
  if (!saved) return null;

  const version = saved.card_data_version || 1;
  const edition = saved.edition ?? "ja";
  const storedCards: { id: string | number; count: number }[] = JSON.parse(saved.deck_cards);
  const counts = new Map(storedCards.map(({ id, count }) => [String(id), count]));
  const cardQuery = new URLSearchParams({
    ids: [...counts.keys()].join(","),
    version: String(version),
    edition,
  });
  const details = await get<CardDetail>(`/card_detail?${cardQuery}`, { signal });
  const byId = new Map(details.map(card => [String(card.id), card]));
  const cards = [...counts].flatMap(([id, count]) => {
    const card = byId.get(id);
    return card ? [{ ...card, count }] : [];
  });
  if (version === 2 && (!cards.length || cards.length !== counts.size)) {
    throw new Error("Missing deck cards");
  }
  return { version, edition, cards };
}
