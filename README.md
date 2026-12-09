# Frontier AI Models RSS Feed (`frontier-ai-rss`)

主要フロンティアAIラボの新モデル発表・APIリリース・最先端研究記事を自動収集し、**GitHub Actions + GitHub Pages** で無料・サーバーレス配信する静的RSSフィード生成リポジトリです。

APIキー（LLM課金）不要のルールベース抽出により、導入事例（Customer Stories）やIPO・人事などの一般コーポレートPRを除外し、**フロンティアモデル・機能アップデート・安全性/アライメント研究**に絞って配信します。

## 収集対象ラボ

| ラボ ID | 対象 | 取得元（`robots.txt` 準拠 ＋ Actions 内 RSSHub サイドカー連携） |
| --- | --- | --- |
| `openai` | **OpenAI** | 公式News RSS (`openai.com/news/rss.xml`) + Developers Blog RSS (`developers.openai.com/rss.xml`) + OpenAI Cookbook (RSSHub `/openai/cookbook`) + ChatGPT Release Notes (RSSHub `/openai/chatgpt/release-notes`) |
| `anthropic` | **Anthropic** | Newsroom (`anthropic.com/news`) + Research (`anthropic.com/research`) + Engineering (`anthropic.com/engineering`) + Frontier Red Team (`anthropic.com/research/team/frontier-red-team`) + `sitemap.xml`（RSSHub 自動フォールバック付き） |
| `google` | **Google DeepMind & Gemini** | DeepMind公式RSS (`deepmind.google/blog/rss.xml`) + Gemini公式RSS (`blog.google/products/gemini/rss/`) + Google Research公式RSS (`research.google/blog/rss/`) |
| `xai` | **xAI (Grok / SpaceXSI)** | 公式News (`spacexsi.com/news` + `sitemap.xml`) + Developer Release Notes (`docs.x.ai/developers/release-notes`) |
| `amazon` | **Amazon (Nova / AWS AI / Science)** | Amazon Science公式RSS (`amazon.science/index.rss`) + AWS News Blog AI + AWS ML Blog (Frontier Models) |

## 生成されるファイル（`public/`）

- **統合フィード（全ラボ横断・最大50件）**
  - `public/feed.xml` (RSS 2.0)
  - `public/atom.xml` (Atom 1.0)
  - `public/feed.json` (JSON Feed 1.1)
- **ラボ別フィード（各最大30件）**
  - `public/feeds/{openai,anthropic,google,xai,amazon}.xml` (RSS 2.0)
  - `public/feeds/{openai,anthropic,google,xai,amazon}.atom.xml` (Atom 1.0)
  - `public/feeds/{openai,anthropic,google,xai,amazon}.json` (JSON Feed 1.1)
- **一括購読・Webカタログ**
  - `public/feeds.opml` (Feedly / Inoreader / NetNewsWire / Folo 等への一括インポート用 OPML 2.0)
  - `public/index.html` (RSS autodiscovery 対応・ダークモード対応のフィード一覧＆最新記事プレビュー画面)

## 設計のポイント

1. **決定的出力（Deterministic Build）と Conditional GET 対応**
   - `lastBuildDate` / `updated` を実行時刻ではなく「最新記事の公開日時」に固定しているため、記事に変更がなければ同一バイト列となり、GitHub Pages の `ETag` / `304 Not Modified` が有効に機能します。
2. **XML / JSON Feed のエスケープ分離と不正制御文字の完全除去**
   - RSS 2.0 / Atom 1.0（HTML解釈される CDATA）と JSON Feed 1.1（プレーンテキスト）で `Feed` インスタンスを2系統に分離し、`<think>` のようなタグ記法や `&` を含む記事タイトルでも双方のリーダーで文字化け・タグ消失なく表示します。
   - XML パースエラーの原因となる制御文字（`U+0000`〜`U+001F` 等）や不正サロゲートを自動除去・検証します。
3. **OGP アイキャッチ画像のローリングキャッシュ付き自動取得**
   - 公式 RSS に画像が含まれない記事（OpenAI・Anthropic・xAI 等）でも OGP 画像（`og:image` / `twitter:image`）と不足説明文（`og:description`）を並列取得してフィード（`<enclosure>` / `image` / `content_html`）と Web 一覧に反映します。
   - `.cache/ogp-cache.json` と GitHub Actions のローリングキャッシュ＋30日超エントリ自動掃除（Prune）により、2回目以降は新着記事のみ取得して高速に完了します。
4. **GitHub Actions 内セルフホスト RSSHub サイドカー連携と二重系フォールバック**
   - 公開 RSSHub インスタンスの Cloudflare `403` やレート制限 `503` を避けるため、GitHub Actions ジョブ実行中だけ `services:` で自分専用の `diygod/rsshub:latest` コンテナを `http://127.0.0.1:1200` に起動します（常駐サーバー代ゼロ、AGPL-3.0 プロセス分離）。
   - 公式 RSS がない `OpenAI Cookbook` や `ChatGPT Release Notes` を収集するほか、直接パーサ側で万一 DOM 変更（0件化・エラー）が発生した際の **自動フォールバック経路（`rsshubFallbackRoute`）** としても機能します（ローカルで Docker 未起動時は RSSHub 専用ルートのみ自動スキップし、ローカル開発もそのまま動作します。Docker 環境がある場合は [`docker-compose.yml`](./docker-compose.yml) でローカル起動も可能）。
5. **壊れたフィードを配信しないガード機構と外部死活監視（`external-test`）の分離**
   - サイト構造変更などで記事が異常減少した場合はジョブを失敗させ、前回の正常な公開フィードを保護します。
   - コード品質を検証する内部ユニットテスト（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)）と、各AIラボの RSS / HTML 構造変更を監視する外部テスト（[`.github/workflows/external-test.yml`](./.github/workflows/external-test.yml)）を分離。外部テスト失敗時は PR への自動コメントや GitHub Issue の自動起票（復旧時は自動クローズ）を行います。
6. **著作権・負荷への配慮**
   - タイトル＋元記事URL＋短い抜粋（最大280文字）のみを配信し、全文転載を行いません。
   - ポーリングは6時間おき（毎時0分の混雑を避けた `17 */6 * * *`）、指数バックオフ付きリトライで対象サーバーへの負荷を最小限に抑えています。

## ローカル実行方法（`mise` + `pnpm`）

ツールバージョン（Node.js / pnpm）は [`mise.toml`](./mise.toml) で管理しています。

```bash
# mise で Node.js / pnpm を有効化して依存パッケージを導入
mise install
pnpm install

# ライブ取得して public/ にフィード一式を生成（mise run generate でも実行可）
pnpm run generate

# xmllint + スキーマ・日付・JSON Feed バリデーション（mise run validate でも実行可）
pnpm run validate

# 内部ユニットテスト実行（mise run test でも実行可）
pnpm run test:internal

# 外部ソース死活・構造監視テスト実行（mise run test-external でも実行可）
pnpm run test:external
```

## GitHub Pages 無料ホスティング手順（パターンA-1：公式 artifact 方式）

1. GitHub 上で新規 **パブリックリポジトリ**（例：`frontier-ai-rss`）を作成し、このディレクトリを `main` ブランチへ push します。
2. リポジトリの **Settings → Pages → Build and deployment** を開き、**Source** を **`GitHub Actions`** に変更します。
3. **Actions** タブから `Update Frontier AI RSS Feeds (Pages Artifact)` を開き、**Run workflow** で初回手動実行します。
   - `actions/configure-pages` が公開URL（`https://<user>.github.io/<repo>` または設定済みカスタムドメイン）を自動検出し、`SITE_URL` に反映するため URL の手書き修正は不要です。
4. デプロイ完了後、`https://omega-takai.github.io/frontier-ai-rss/` にアクセスすると一覧ページが、`https://omega-takai.github.io/frontier-ai-rss/feed.xml` で統合RSSフィードが購読可能になります。

### 60日無活動自動停止への対策

パブリックリポジトリでは60日間リポジトリ活動がないと `schedule` ワークフローが自動無効化されます。本リポジトリでは以下の対策を組み込み済みです。
- **自動タイマー延長（[`.github/workflows/keepalive.yml`](./.github/workflows/keepalive.yml)）**：毎月1日・15日に GitHub CLI（`gh workflow enable`）経由で `update-feed.yml` と `keepalive.yml` の有効状態をリフレッシュし、ダミーコミットで Git 履歴を汚さずに60日タイマーをリセットします。
- **外部死活監視（任意）**：**Settings → Secrets and variables → Actions → Variables** に `HEARTBEAT_URL`（healthchecks.io 等の Ping URL）を登録しておくと、万が一の定期実行ドロップ・停止時にも通知を受け取れます。

## カスタマイズ

対象ラボの追加や抽出キーワード・除外ルールの調整は [`data/sources.json`](./data/sources.json) を編集するだけで反映されます。
