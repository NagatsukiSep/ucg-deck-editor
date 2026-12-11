const { test, expect } = require('@playwright/test');

const deckCode = '0000000000000050';
const deckCards = Array.from({ length: 13 }, (_, index) => ({
  id: String(index + 1),
  count: index === 12 ? 2 : 4,
}));
const cardDetails = deckCards.map(({ id }) => ({
  id,
  detail_name: `テストカード ${id}`,
  image_url: '/icon_origin.png',
  feature_value: 'ultra_hero',
  character_name: 'テストヒーロー',
  level: 1,
}));

test('保存済みデッキを複製すると、編集画面を再読み込みしても50枚を引き継ぐ', async ({ page }) => {
  // Some callers include a leading slash that Next.js would redirect.
  await page.route(/\/api\/proxy\/+deck\?/, async route => {
    const code = new URL(route.request().url()).searchParams.get('deck_code');
    expect(code).toBe(deckCode);
    await route.fulfill({
      json: {
        data: { rows: [{ card_data_version: 2, edition: 'ja', deck_cards: JSON.stringify(deckCards) }] },
      },
    });
  });
  await page.route(/\/api\/proxy\/+card_detail\?/, async route => {
    const ids = new URL(route.request().url()).searchParams.get('ids').split(',');
    await route.fulfill({ json: { data: { rows: cardDetails.filter(card => ids.includes(card.id)) } } });
  });
  await page.route(/\/api\/proxy\/+character_options\?/, route =>
    route.fulfill({ json: { data: { rows: [] } } }),
  );
  await page.route('**/api/generate-image', route => route.fulfill({ status: 204 }));
  await page.route('https://va.vercel-scripts.com/**', route => route.abort());

  await page.goto(`/${deckCode}?lang=ja`);
  await page.getByRole('button', { name: 'このデッキからデッキ作成', exact: true }).click();

  const cardCount = page.getByRole('heading', { name: /^カード枚数:/ });
  await expect(cardCount).toHaveText('カード枚数: 50');

  await page.reload();
  await expect(cardCount).toHaveText('カード枚数: 50');
});
