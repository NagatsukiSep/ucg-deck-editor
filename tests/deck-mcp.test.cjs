const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

function load(file, mocks = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  new Function('exports', 'require', outputText)(exports, id => Object.hasOwn(mocks, id) ? mocks[id] : require(id));
  return exports;
}

test('MCP client can discover tools, read legacy decks and create a shareable regional deck', async () => {
  const decks = new Map([['legacy', { card_data_version: 1, deck_cards: [{ id: 24, count: 4 }] }]]);
  const makeArtwork = (id, code) => ({ id, code, detail: { name: code }, listing: { limitCount: 4 } });
  const artworks = [makeArtwork(99, 'BP-1'), ...Array.from({ length: 13 }, (_, i) => makeArtwork(i + 1, `BP-${i + 1}`))];
  const db = {
    async execute(sql, args) {
      if (sql.startsWith('SELECT deck_cards')) return [[decks.get(args[0])].filter(Boolean)];
      if (sql.startsWith('INSERT INTO decks')) {
        decks.set(args[0], { deck_cards: args[1], card_data_version: 2 });
        return [{}];
      }
      if (sql.includes('FROM cards_v2_regional')) {
        assert.equal(args[0], 'en');
        return [args.length === 1 ? artworks : artworks.filter(card => args.includes(String(card.id)))];
      }
      if (sql.includes('FROM cards WHERE')) return [[{ id: 24, detail_name: 'Legacy card' }]];
      assert.fail(`Unexpected query ${sql}`);
    },
  };
  const cards = load('server/cards-v2.ts', {
    'mysql2/promise': { createPool: () => db },
    '@/types/deckCard': load('types/deckCard.ts'),
  });
  const route = load('app/api/mcp/route.ts', { '@/server/cards-v2': cards });
  const url = new URL('https://example.invalid/api/mcp');
  const internalUrl = new URL('https://localhost:3000/api/mcp');
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (input, init) => {
      assert.equal(String(input), url.href);
      const headers = new Headers(init.headers);
      headers.set('host', url.host);
      headers.set('origin', url.origin);
      const request = new Request(internalUrl, { ...init, headers });
      return route[request.method](request);
    },
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });

  try {
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['get_deck', 'create_deck']);
    const call = (name, args) => client.callTool({ name, arguments: args });
    const legacy = await call('get_deck', { deck_code: 'legacy' });
    assert.deepEqual(legacy.structuredContent.cards, [{ id: '24', count: 4, code: null, name: 'Legacy card' }]);
    assert.equal((await call('get_deck', { deck_code: 'missing' })).isError, true);

    const entries = Array.from({ length: 13 }, (_, i) => ({ code: `bp-${i + 1}`, count: i === 12 ? 2 : 4 }));
    const missingCard = await call('create_deck', { edition: 'en', cards: [{ code: 'unknown', count: 4 }, ...entries.slice(1)] });
    assert.equal(missingCard.isError, true);
    assert.match(missingCard.content[0].text, /not found/);
    const tooManyCopies = await call('create_deck', { edition: 'en', cards: [{ id: '99', count: 2 }, ...entries.slice(0, -1)] });
    assert.equal(tooManyCopies.isError, true);
    assert.match(tooManyCopies.content[0].text, /limit is 4/);
    assert.equal(decks.size, 1);

    const created = await call('create_deck', { edition: 'en', cards: entries });
    assert.equal(created.structuredContent.card_count, 50);
    const { deck_code } = created.structuredContent;
    assert.equal(created.structuredContent.url, `https://example.invalid/${deck_code}`);
    const loaded = await call('get_deck', { deck_code });
    assert.equal(loaded.structuredContent.edition, 'en');
    assert.deepEqual(loaded.structuredContent.cards[0], { id: '1', count: 4, code: 'BP-1', name: 'BP-1' });
    assert.equal(loaded.structuredContent.cards.length, 13);

    const crossOrigin = new Request(url, { method: 'POST', headers: { origin: 'https://other.invalid' } });
    assert.equal((await route.POST(crossOrigin)).status, 403);
  } finally {
    await client.close();
  }
});
