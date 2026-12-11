# 技術選定ドキュメント (`frontier-ai-rss`)

本ドキュメントでは、`frontier-ai-rss` における各レイヤーの技術選定理由、比較検討した代替案、およびトレードオフの判断基準をまとめます。
システム全体のデータフローやパイプライン構造については [`docs/architecture.md`](./architecture.md) を参照してください。

---

## 1. 技術選定の基本原則

長期にわたって無人・自動で動き続ける RSS アグリゲータを構築するため、以下の4原則を選定基準としています。

1. **ゼロランニングコスト・ゼロインフラ保守**：常時稼働サーバー、外部データベース、有料 API キーを一切持たず、GitHub の無料枠のみで完結すること。
2. **本番ランタイム依存の極小化**：サードパーティ製パッケージの破壊的変更や放置によるビルド停止を防ぐため、標準機能で代替できるものは極力 Node.js / OS 標準機能を使うこと（本番 `dependencies` は `cheerio`・`feed`・純粋JS版 `tailwindcss`（サブ依存0）・`@google/genai` の4パッケージのみ）。
3. **決定論的（Deterministic）かつ Fail-safe であること**：同じ入力に対して常に同一バイト列を出力して CDN の `ETag` / `304 Not Modified` を活かし、障害時は壊れたフィードで上書きせず前回配信を維持すること。
4. **標準仕様への忠実準拠**：RSS 2.0 / Atom 1.0 / JSON Feed 1.1 / OPML 2.0 およびモダン Web 標準（セマンティック HTML・アクセシビリティ・ダークモード）に準拠すること。

---

## 2. 技術スタック全体像

```mermaid
flowchart TB
    subgraph Tooling["開発・品質保証ツールチェイン (Dev / CI)"]
        MISE["mise (ツールバージョン & タスク統一)"]
        PNPM["pnpm 12 (厳格な依存解決)"]
        TSC["TypeScript 7 / tsc --noEmit (静的型検査)"]
        NTEST["node:test + xmllint (単体テスト & XML構文検査)"]
    end

    subgraph Runtime["実行ランタイム (本番 dependencies = 4個のみ)"]
        NODE["Node.js 26 (Native Type Stripping / 標準 fetch)"]
        CHEERIO["cheerio (高速 XML / SSR HTML 解析)"]
        FEED["feed (RSS 2.0 / Atom 1.0 / JSON Feed 生成)"]
        TW["tailwindcss v4 (サブ依存0・インメモリ静的CSS出力)"]
        GENAI["@google/genai (Gemini 3.5 Flash-Lite 差分翻訳)"]
        RSSHUB["diygod/rsshub (Actions Service Container 補助・冗長系)"]
    end

    subgraph Infra["ホスティング & 状態管理 (Serverless / DB-less)"]
        GHA["GitHub Actions (オフピーク定期実行 / 死活監視 / Keepalive)"]
        CACHE["Actions Rolling Cache (OGP 30日 & 翻訳 60日 Prune)"]
        GHP["GitHub Pages Artifact Deploy (静的CDN配信 & 新着/翻訳シード)"]
    end

    Tooling --> Runtime --> Infra
```

| レイヤー | 採用技術 | 主な役割 |
| --- | --- | --- |
| **ランタイム / 言語** | **Node.js 26** + **TypeScript 7** | ビルドレスでの `.ts` 直接実行（Type Stripping）と CI での厳格な静的型検査 |
| **バージョン・パッケージ管理** | **mise** + **pnpm 12** | ローカル / CI 間のランタイム完全一致、高速・厳格なパッケージ管理 |
| **HTTP / HTML・XML 解析** | 標準 **`fetch`** + **`cheerio`** | 指数バックオフ付き取得、セマンティック HTML・Sitemap・RSS/Atom 解析 |
| **収集フォールバック** | **RSSHub**（Docker Service Container） | 公式 RSS 非提供ページの補完、およびプライマリ取得失敗時の二重系フォールバック |
| **記事分類・フィルタ** | **決定論的ルールベース分類器** | API キー不要・ミリ秒単位でのフロンティアモデル記事抽出と PR ノイズ除外 |
| **日本語差分翻訳** | **`@google/genai`** (`gemini-3.5-flash-lite`) | 無料枠 Interactions API による新着分のみの日英バッチ翻訳（障害時は英語原文へ自動退避） |
| **フィード生成・検証** | **`feed`** + **`xmllint` (`libxml2-utils`)** | 日英2言語×XML/JSON 二系統エスケープ分離出力と、C 製 XML パーサによる整形式検証 |
| **Web GUI** | **Tailwind CSS v4 (静的展開) + Vanilla JS** | サブ依存0の `tailwindcss` で `<style>` 出力し、ゼロ FOUC 日英切替・`popover="auto"` 日付ジャンプ・JST `YYYY/MM/DD HH:mm` 表示を提供 |
| **CI/CD・配信・状態管理** | **GitHub Actions** + **GitHub Pages** | Artifact 2ジョブ分離デプロイ、OGP・翻訳ローリングキャッシュ、Step Summary 新着・翻訳サマリ可視化 |

---

## 3. 領域別の選定理由と代替案の比較

### 3.1 実行基盤・ホスティング：GitHub Actions + GitHub Pages（Artifact 方式）

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **GitHub Actions + Pages (Artifact 方式)** | **採用** | 無料・サーバー保守ゼロ。生成（`build`）と配信（`deploy`）を分離でき、途中で異常が起きても公開中のフィードが壊れない。生成物を Git ブランチにコミットしないため履歴も汚れない |
| GitHub Pages（ブランチコミット方式） | 不採用 | 定期実行のたびに `feed.xml` 等の差分コミットが積み上がり、リポジトリサイズ肥大化とコミットログ汚染を招く |
| Cloudflare Workers / Vercel Functions 動的生成 | 不採用 | リクエスト時（または短い Worker 実行制限内）に全21ソース＋OGP画像の取得や RSSHub コンテナ連携を行うには制約が厳しく、キャッシュ層（KV 等）の別途管理も必要になる |
| VPS / Cloud Run + DB | 不採用 | 12時間おきの静的フィード更新に対して常時稼働コスト・OS/DB 保守コストが過剰 |

> **スケジューリング上のトレードオフと検証状況**：GitHub Actions の `on: schedule` はベストエフォートであり、`0 / 6 / 12 / 18 UTC` や毎時 `00` 分での大幅遅延・スキップに加え、cron 変更時のバックエンド再登録漏れやカンマ記法・Workflow ID スタックによる不発も起き得ます。現在は実行回数を抑えつつ根本原因を切り分けるため、**12時間おきオフピーク単一値 cron**（`23 11 * * *` / `23 23 * * *`）＋ `disable → enable` 再登録で検証中です（詳細な実測ログと判定フローは [`docs/schedule-investigation.md`](./schedule-investigation.md) を参照してください）。

---

### 3.2 ランタイム・言語：Node.js 26 ネイティブ TypeScript（ビルドレス）

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **Node.js 26 Native TS + TypeScript 7 (`tsc --noEmit`)** | **採用** | Node 26 標準の Type Stripping により、**トランスパイラ依存ゼロ・ビルド工程ゼロ**で `.ts` を直接実行可能。`strict: true` + `erasableSyntaxOnly: true` で型安全性と本番の軽さを両立できる |
| 素の JavaScript (`.mjs`) | 不採用（移行済） | 初期プロトタイプには最適だが、7段パイプライン・約4,300行規模になると記事オブジェクトや `sources.json` のソース種別ごとの設定契約を静的に保証しづらい |
| TypeScript + `tsx` / `ts-node` / `dist/` ビルド | 不採用 | 実行時トランスパイラ依存やビルド成果物管理が増え、Node メジャー更新時の依存破損リスクが増す |
| Python (`BeautifulSoup` + `feedgen`) | 不採用 | スクレイピング自体は書きやすいが、同エコシステムである RSSHub やモダン Web ツールチェインとの統一性、標準テスト＋型検査の軽快さで Node 26 に軍配が上がる |

---

### 3.3 ツールチェイン・テスト：`mise` + `pnpm` + `node:test`

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **`mise` + `pnpm 12` + `node:test`** | **採用** | `mise.toml` 1つで開発環境と CI の Node/pnpm バージョン・タスクを統一。`pnpm` で幽霊依存を防ぎ、テストも Node 標準 `node:test` を使うことで外部テストフレームワーク依存をゼロに抑制（全テスト約0.2秒） |
| `npm` + `Vitest` / `Jest` | 不採用 | `Vitest` / `Jest` は高機能だがサブ依存が非常に多く、定期メンテナンス時の `dependabot` ノイズやバージョン競合の原因になりやすい |

---

### 3.4 スクレイピング・収集冗長化：`fetch` + `cheerio` + セルフホスト RSSHub

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **標準 `fetch` + `cheerio` + `sitemap.xml` + Actions 内 RSSHub コンテナ** | **採用** | 対象5ラボはすべて公式 RSS または SSR HTML + Sitemap で取得可能。CSS クラス名に依存しないセマンティック抽出で数百ミリ秒で動作し、さらに自分専用 RSSHub コンテナを同一ジョブ内の `127.0.0.1:1200` に立てることでレート制限なしのフォールバック経路を確保できる |
| Playwright / Puppeteer（ヘッドレスブラウザ） | 不採用 | Chromium の導入でジョブ実行時間が数分延びるうえ、JS ハイドレーション待ちタイムアウトや難読化 CSS クラス変更で頻繁に壊れる（非公式 RSS リポジトリが更新停止する最大要因） |
| 公開 `rsshub.app` インスタンスへの直接リクエスト | 不採用 | GitHub Actions の共有 IP 帯からのアクセスが Cloudflare の Bot 防御（`403`）や共有レート制限（`503`）で遮断されやすく、単一障害点になる |

---

### 3.5 記事フィルタリング：ルールベース分類器 vs LLM API

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **3段階重み付けルールベース分類器 (`filter.ts`)** | **採用** | API キー不要・完全無料・数ミリ秒で完結。同じ記事に対して常に同じ判定を返すためフィード出力が決定論的になり、[`data/sources.json`](../data/sources.json) で採否理由を誰でも監査・調整できる |
| LLM API（Gemini / OpenAI / Claude 等）による判定 | 不採用 | シークレット管理・API 課金・レート制限・障害時のリトライ設計が必要になるほか、判定結果の微妙な揺らぎで過去記事が出入りすると RSS リーダー側で重複通知が起きるリスクがある |

---

### 3.6 フィード生成・検証：`feed`（XML/JSON 二系統分離）+ `xmllint`

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **`feed` 二系統インスタンス + 制御文字除去 + `xmllint`** | **採用** | Atom `<title type="html">` / RSS `<description>`（HTML 解釈）と JSON Feed（プレーンテキスト仕様）でエスケープ戦略を分離でき、`<think>` 等の特殊記号を含む技術記事も両形式で正確に表示できる。最終出力を C 実装の `xmllint --noout` で検査するため不正 XML の混入を確実に防げる |
| `feed` 単一インスタンスからの一括出力 | 不採用 | `<` や `&` をエスケープしないと RSS/Atom リーダー上で `<think>` タグが消え、逆にエスケープすると JSON Feed 側に `&lt;think&gt;` が露出してしまう（さらに属性値内の未エスケープ `&` で XML パースエラーが起きるケースがある） |
| テンプレート文字列による XML フルスクラッチ生成 | 不採用 | RFC 822 / RFC 3339 日付整形、CDATA 区切り、名前空間宣言などを自前実装する保守コストに対してメリットが薄い |

---

### 3.7 Web フロントエンド：Tailwind CSS v4 インメモリ静的生成（ビルドレス・CDN非依存）

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **純粋JS版 `tailwindcss` v4 インメモリ生成 + ネイティブ Web 標準 UI** | **採用** | `tailwindcss` v4 コア（**サブ依存 0 個**）の `compile()` で必要なクラスだけを数ミリ秒で `<style>` インライン出力し、さらに `popover="auto"` ＋ CSS Anchor Positioning による Slack 風日付ジャンプ、`light-dark()` + `:has()` + `subgrid`、`<head>` 内 `data-feed-lang` によるゼロ FOUC 日英切替、および JST（`UTC+9`）`YYYY/MM/DD HH:mm` の日付グループ・確認日時・カセット時刻表示を**ビルド工程ゼロ・外部 CDN ゼロ**で実現 |
| Tailwind Play CDN (`@tailwindcss/browser@4`) | 不採用 | `npm` 追加すら不要で手軽だが、実態は「訪問者のブラウザ上で毎回約100KBの JS コンパイラを走らせて動的 CSS 注入する試作用スクリプト」であり、初回描画時の FOUC リスクや `cdn.jsdelivr.net` への外部通信依存が生じる |
| `@tailwindcss/cli` / Vite / PostCSS ビルドパイプライン | 不採用 | ネイティブバイナリ依存や別個の CSS ビルドステップが増え、`node scripts/generate.ts` 単発実行のシンプルさが損なわれる |
| React / Next.js / Astro 等の SSG フレームワーク | 不採用 | フィード購読ハブ2画面（タイムライン＋ラボ別一覧）に対してフロントエンド用のビルドパイプラインと数十個の npm 依存を抱えるのはオーバーエンジニアリングになる |

---

### 3.8 状態管理（DB レス設計）：Actions ローリングキャッシュ & 公開 JSON Feed 活用

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **OGP・翻訳ハッシュキャッシュ + 公開中 JSON Feed 比較／シード** | **採用** | 外部 DB なしで3種類の状態を最適に扱える。① OGP 画像（`.cache/ogp-cache.json`、30日自動 Prune）と ② 翻訳キャッシュ（`.cache/translation-cache.json`、原文 SHA-256 `sourceHash` 付き・60日自動 Prune）を Actions ローリングキャッシュに保存し、キャッシュ揮発時も公開中の `feeds/*.json` と `feeds/*.ja.json` のペアから翻訳済みデータを自動シードして重複 API 呼び出しを回避。さらに ③ Actions Summary の新着差分判定も公開中 `feed.json` / `feeds/*.json` と直接比較（末尾押し出し誤検知ガード付き）するため、キャッシュ7日失効の影響を受けない |
| SQLite / JSON 状態ファイルのリポジトリ自動コミット | 不採用 | 実行ごとにコミットが発生して履歴が汚れ、ブランチ保護ルールや署名コミット運用とも相性が悪い |
| 外部マネージド DB / KV（Upstash, Firestore, S3 等） | 不採用 | アカウント管理・認証情報（Secrets）管理が増え、フォークしてすぐ動かせるポータビリティが損なわれる |

---

### 3.9 翻訳エンジン・多言語配信：`@google/genai` (`gemini-3.5-flash-lite`) 差分翻訳 + 2言語静的出力

| 選択肢 | 判定 | 評価・トレードオフ |
| --- | --- | --- |
| **Gemini API 無料枠 (`gemini-3.5-flash-lite`) + ハッシュキャッシュ** | **採用** | AI モデル固有名詞や技術タグ（`<think>`, `MCP` 等）を保持した高精度な日本語化が可能。Google AI Studio の無料枠（クレカ不要）＋ `.cache/translation-cache.json` の差分翻訳により、新着数件のみを1リクエストで処理。`GEMINI_API_KEY` 未設定・障害時は英語へ自動フォールバック |
| GitHub Models (`models.github.ai`) | 不採用（終了） | `GITHUB_TOKEN` のみで利用可能だったが、2026年7月30日に公式提供が終了済み |
| DeepL Free / Google Cloud Translation API | 不採用 | 現行 DeepL Developer 枠は月次リセットなしの通算100万文字上限、GCP Translation は無料枠でもクレカ登録が必須、かつ最新 AI 固有名詞・技術用語の保持指示が LLM ほど柔軟でない |
| ローカル NMT（FuguMT / LibreTranslate コンテナ） | 不採用 | 外部キー不要だが最新 AI 用語で不自然な直訳が混ざりやすく、モデルダウンロードまたはコンテナ起動コストが増える |
