import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { catalog, DeckValidationError, legacyDetails, readDeck, saveV2Deck } from '@/server/cards-v2';

const cardCount = z.number().int().min(1).max(50);
const cardEntry = z.union([
  z.object({ code: z.string().trim().min(1).max(100), count: cardCount }).strict(),
  z.object({ id: z.string().regex(/^\d{1,32}$/), count: cardCount }).strict(),
]);

const normalizeCardCode = (code: string) => code.normalize('NFKC').trim().toUpperCase();

function toolResult(data: Record<string, unknown>) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data };
}

function toolError(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true };
}

function createServer(origin: string) {
  const server = new McpServer({ name: 'ucg-deck-editor', version: '1.0.0' });
  const deckUrl = (code: string) => new URL(`/${encodeURIComponent(code)}`, origin).href;

  server.registerTool('get_deck', {
    title: 'Get a UCG deck',
    description: 'Read a shared UCG Deck Editor deck by its deck code, including its edition, cards and quantities.',
    inputSchema: { deck_code: z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/) },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ deck_code }) => {
    try {
      const [deck] = await readDeck(deck_code);
      if (!deck) return toolError(`Deck ${deck_code} was not found.`);

      const version = deck.card_data_version || 1;
      const entries: { id: string | number; count: number }[] = JSON.parse(deck.deck_cards);
      const ids = [...new Set(entries.map(entry => String(entry.id)))];
      const details = version === 2 ? await catalog(deck.edition, ids) : await legacyDetails(ids);
      const byId = new Map(details.map(card => [String(card.id), card]));
      const cards = entries.map(({ id, count }) => {
        const card = byId.get(String(id));
        return { id: String(id), count, code: card?.code ?? null, name: card?.detail_name ?? null };
      });
      return toolResult({ deck_code, url: deckUrl(deck_code), edition: deck.edition, card_data_version: version, cards });
    } catch {
      return toolError('Could not load the deck.');
    }
  });

  server.registerTool('create_deck', {
    title: 'Create a UCG deck',
    description: 'Save a 50-card deck to UCG Deck Editor and return a share code and URL. Specify each entry by printed card code or artwork ID. A card code selects the artwork with the lowest ID in the selected edition.',
    inputSchema: {
      edition: z.enum(['ja', 'en', 'ko']).default('ja'),
      cards: z.array(cardEntry).min(1).max(50),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ edition, cards }) => {
    const total = cards.reduce((sum, card) => sum + card.count, 0);
    if (total !== 50) return toolError(`A deck must contain 50 cards. Received ${total}.`);

    try {
      const artworkByCode = new Map<string, string>();
      if (cards.some(card => 'code' in card)) {
        const artworks = await catalog(edition);
        for (const artwork of artworks.sort((a, b) => Number(a.id) - Number(b.id))) {
          if (!artwork.code) continue;
          const code = normalizeCardCode(artwork.code);
          if (!artworkByCode.has(code)) artworkByCode.set(code, artwork.id);
        }
      }
      const entries = cards.map(card => {
        if ('id' in card) return card;
        const id = artworkByCode.get(normalizeCardCode(card.code));
        if (id === undefined) {
          throw new DeckValidationError(`Card code ${card.code} was not found in edition ${edition}.`);
        }
        return { id, count: card.count };
      });
      const [{ deck_code }] = await saveV2Deck({ edition, card_data_version: 2, deck_cards: JSON.stringify(entries) });
      return toolResult({ deck_code, url: deckUrl(deck_code), edition, card_count: total });
    } catch (error) {
      return toolError(error instanceof DeckValidationError ? error.message : 'Could not save the deck.');
    }
  });

  return server;
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  // Next.js can use the server's listening address in request.url.
  const host = request.headers.get('host') ?? url.host;
  const publicUrl = `${url.protocol}//${host}`;
  if (/[\s/\\?#@]/.test(host) || !URL.canParse(publicUrl)) return new Response('Invalid Host', { status: 400 });

  const origin = new URL(publicUrl).origin;
  const clientOrigin = request.headers.get('origin');
  if (clientOrigin !== null && clientOrigin !== origin) {
    return new Response('Forbidden', { status: 403 });
  }

  const server = createServer(origin);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

export function GET() {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } });
}

export const DELETE = GET;
