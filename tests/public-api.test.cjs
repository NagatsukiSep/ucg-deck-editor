const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, mocks) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true},
  });
  const exports = {};
  const denyFetch = () => assert.fail('Unexpected upstream request');
  new Function('exports', 'require', 'fetch', outputText)(
    exports, id => Object.hasOwn(mocks, id) ? mocks[id] : require(id), denyFetch,
  );
  return exports;
}

test('public proxy serves known operations and refuses unknown ones before reading a body', async () => {
  const proxy = load('app/api/proxy/[path]/route.ts', {
    'next/server': {NextResponse: {json: (body, init) => ({body, status: init?.status ?? 200})}},
    '@/types/deckCard': {isDeckEdition: edition => edition === 'ko'},
    '@/server/cards-v2': {
      readDeck: async code => [{code}],
      legacyDetails: async ids => ids,
      searchCards: async (q, count, edition) => [{count, edition}],
      saveV2Deck: async () => [{deck_code: 'saved'}],
    },
  });
  const params = operation => ({params: Promise.resolve({path: operation})});
  const request = (query = '') => ({
    nextUrl: new URL('https://example.invalid/api/proxy/test?' + query),
    json: async () => ({card_data_version: 2}),
  });

  assert.equal((await proxy.GET(request(), params('unknown'))).status, 404);
  assert.equal((await proxy.POST({json: () => assert.fail('Read body for unknown operation')}, params('unknown'))).status, 404);
  assert.deepEqual((await proxy.GET(request('deck_code=demo'), params('deck'))).body.data.rows, [{code: 'demo'}]);
  assert.deepEqual((await proxy.GET(request('ids=1,2'), params('card_detail'))).body.data.rows, ['1', '2']);
  assert.deepEqual((await proxy.GET(request('version=2&edition=ko'), params('search_count'))).body.data.rows, [{count: true, edition: 'ko'}]);
  assert.equal((await proxy.POST(request(), params('new_deck'))).status, 200);
});

test('image generation rejects invalid entries and limits before retrieving any images', async () => {
  const { isCardImageUrl } = load('server/card-images.ts', {axios: {}, sharp: {}});
  const {default: generate} = load('pages/api/generate-image.ts', {
    sharp: () => assert.fail('Unexpected image processing'),
    '@/server/card-images': {isCardImageUrl, cardImage: () => assert.fail('Unexpected card image retrieval')},
  });
  const valid = {imagePath: 'https://img.ultraman-cardgame.com/sample.png', count: 1, isScene: false};
  for (const body of [
    null,
    {images: []},
    {images: [valid, {...valid, imagePath: 'sample.png'}]},
    {images: [{...valid, imagePath: 'https://example.invalid/sample.png'}]},
    {images: [{...valid, count: '1'}]},
    {images: [{...valid, isScene: null}]},
    {images: [{...valid, count: 0}]},
    {images: [{...valid, count: 50}, valid]},
    {images: Array(51).fill(valid)},
  ]) {
    const result = {status(code) { this.code = code; return this; }, json() { return this; }};
    await generate({method: 'POST', body}, result);
    assert.equal(result.code, 400);
  }
});
