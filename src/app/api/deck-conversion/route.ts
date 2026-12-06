import { NextRequest, NextResponse } from 'next/server';
import { convertSavedDeck, OfficialDeckError } from '@/server/official-deck';
import { isDeckEdition } from '@/types/deckCard';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const target = req.nextUrl.searchParams.get('target') ?? 'ja';
  if (!code || !/^[a-f0-9]{16}$/.test(code) || !isDeckEdition(target)) {
    return NextResponse.json({errorKey: 'official.error.input'}, {status: 400});
  }
  try {
    return NextResponse.json(await convertSavedDeck(code, target, req.nextUrl.searchParams.get('partial') === '1'));
  } catch (error) {
    if (error instanceof OfficialDeckError) {
      return NextResponse.json({errorKey: error.message, cards: error.cards}, {status: error.status});
    }
    return NextResponse.json({errorKey: 'official.error.generic'}, {status: 502});
  }
}
