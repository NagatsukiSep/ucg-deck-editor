import { catalog, legacyDetails, readDeck, searchCards, saveV2Deck } from "@/server/cards-v2";
import { isDeckEdition } from "@/types/deckCard";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string }> }) {
  const path = (await params).path;
  try {
    const q = req.nextUrl.searchParams;
    if (path === "deck") return NextResponse.json({data:{rows:await readDeck(q.get('deck_code') || '')}});
    if (path === 'card_detail' && q.get('version') !== '2') return NextResponse.json({data:{rows:await legacyDetails((q.get('ids') || '').split(','))}});
    if (q.get('version') === '2') {
      const edition = q.get('edition') ?? 'ja';
      if (!isDeckEdition(edition)) return NextResponse.json({error:'Invalid edition'}, {status:400});
      if (path === 'character_options') {
        const unique = new Map<string, {feature_value: string; character_name: string}>();
        for (const card of await catalog(edition)) {
          if (card.feature_value && card.character_name?.trim()) {
            unique.set(`${card.feature_value}:${card.character_name}`, {feature_value: card.feature_value, character_name: card.character_name});
          }
        }
        return NextResponse.json({data:{rows:[...unique.values()].sort((a,b) => a.character_name.localeCompare(b.character_name, edition))}});
      }
      if (path === 'search' || path === 'search_count') return NextResponse.json({data:{rows:await searchCards(q, path === 'search_count', edition)}});
      if (path === 'card_detail') {
        const ids = new Set((q.get('ids') || '').split(','));
        return NextResponse.json({data:{rows:(await catalog(edition)).filter(c => ids.has(c.id))}});
      }
    }
  } catch { return NextResponse.json({error:'Unable to load cards or deck'}, {status:503}); }

  return NextResponse.json({error:'Not found'}, {status:404});
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string }> }) {
  const path = (await params).path;
  if (path !== 'new_deck') return NextResponse.json({error:'Not found'}, {status:404});

  try {
    const body = await req.json();
    return NextResponse.json({data:{rows:await saveV2Deck(body)}});
  } catch {
    return NextResponse.json({error:'Deck could not be saved'}, {status:400});
  }
}
