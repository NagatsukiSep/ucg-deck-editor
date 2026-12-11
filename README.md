# ucg-deck-editor

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

## デッキ用 MCP

MCP クライアントに Streamable HTTP の接続先 `http://localhost:3000/api/mcp` を登録します。デプロイ先で使う場合は、そのサイトの `/api/mcp` を指定します。デッキの読み書きには、Web 版と同じ TiDB 接続設定を使います。

| ツール | 入力 | 戻り値 |
| --- | --- | --- |
| `get_deck` | `deck_code` に共有デッキコードを指定 | 言語版、カード名、カード番号、絵柄ID、枚数、共有URL。旧データでカード番号がない場合は `null` |
| `create_deck` | `edition`（`ja`、`en`、`ko`。省略時は `ja`）と `cards` を指定 | 作成したデッキコードと共有URL |

`cards` の各要素は `{"code":"カード番号","count":4}` または `{"id":"絵柄ID","count":4}` です。カード番号を指定すると、その言語版で絵柄IDが最小の絵柄を選びます。絵柄を指定したい場合は `id` を使います。合計50枚とカードごとの枚数制限を満たすと、共有デッキとして保存します。マイデッキの一覧はブラウザー内に保存されています。

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Browser tests

For browser tests, install Chromium with `yarn playwright install chromium`, then run `yarn test:e2e`. Playwright starts a local development server and uses fixture data for the deck APIs.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## コントリビュート

バグ修正や機能改善、翻訳、ドキュメントの Pull Request を歓迎します。

1. このリポジトリを fork し、自分の fork を clone します。
2. 作業ブランチで変更します。Node.js 22 で依存関係をインストールし、テストを実行できます。

   ```bash
   corepack yarn install --frozen-lockfile
   node --test tests/*.test.cjs
   ```

3. 作業ブランチを自分の fork に push し、このリポジトリの `main` 宛てに Pull Request を作成します。変更の目的と確認方法を書いてください。

Pull Request では GitHub Actions の `Existing tests` チェックが実行されます。

## ライセンス

このプロジェクトの自作コードは [MIT License](./LICENSE) で公開しています。
カード画像、公式カードデータ、第三者のロゴ・商標などの第三者コンテンツは、この MIT ライセンスの適用範囲外です。それぞれの権利は各権利者に帰属します。
