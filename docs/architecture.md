# アーキテクチャ設計 (`frontier-ai-rss`)

本ドキュメントでは、`frontier-ai-rss` のシステム構成、データ収集・フォールバック戦略、フィード生成パイプライン、および運用監視ワークフローの設計を説明します。各技術の選定理由と代替案のトレードオフについては [`docs/tech-stack.md`](./tech-stack.md)、`on: schedule` の切り分け検証ログは [`docs/schedule-investigation.md`](./schedule-investigation.md) を参照してください。

---

## 1. 全体システム構成

動的サーバーや外部データベースを持たず、**生成（GitHub Actions）** と **配信（GitHub Pages）** を静的ファイル（XML / JSON / OPML / HTML）で疎結合につなぐサーバーレス構成を採用しています。

- 生成や検証の途中で障害が起きてもジョブが失敗してデプロイが止まるため、**公開中の前回フィードが壊れたり空になったりしない**（Fail-safe）構造です。
- GitHub Pages へのデプロイには公式の Artifact 方式（`actions/upload-pages-artifact` + `actions/deploy-pages`）を採用しており、生成物で `main` ブランチの Git 履歴を汚しません。また `build` ジョブと `deploy` ジョブ（`needs: build`）に分離することで、同一ジョブ内の Artifact メタデータ反映ラグによるデプロイ失敗を防止しています。

```mermaid
flowchart TD
    subgraph Triggers["トリガー"]
        T1["定期実行 cron (12時間おき)"]
        T2["コード・定義変更 push"]
        T3["手動実行 workflow_dispatch"]
    end

    subgraph Sources["外部データソース (5 AI Labs)"]
        S1["公式 RSS 2.0 / Atom (OpenAI, Google, Amazon)"]
        S2["公式 HTML + Sitemap (Anthropic, xAI, Google Workspace)"]
    end

    subgraph Runner["GitHub Actions (ubuntu-latest / Node 26 Native TS)"]
        RSSHUB["サイドカー diygod/rsshub (:1200)"]
        COLLECT["収集・二重系フォールバック (collect.ts)"]
        FILTER["ルールベース抽出・重複排除 (filter.ts)"]
        CACHE[("キャッシュ (.cache/ogp & translation)")]
        OGP["OGP画像・要約補完 (ogp.ts)"]
        TRANS["日本語差分翻訳 (translate.ts / Gemini 3.5 Flash-Lite)"]
        RENDER["日英2言語 & XML/JSON分離レンダラ (render-feeds.ts)"]
        VALID["品質ゲート (0件ガード / 制御文字 / xmllint)"]
    end

    subgraph Hosting["GitHub Pages (静的CDN配信)"]
        PAGES["feed(.ja).xml / atom(.ja).xml / feed(.ja).json / feeds(.ja).opml / index.html / labs/"]
    end

    subgraph Clients["購読クライアント"]
        READER["RSSリーダー / Slack (ETag / 304 Conditional GET)"]
        BROWSER["Webブラウザ (日英切替 / 日付ジャンプ / ラボ別フィルタ)"]
    end

    Triggers --> COLLECT
    S1 --> COLLECT
    S2 --> COLLECT
    S1 -.-> RSSHUB
    S2 -.-> RSSHUB
    RSSHUB -->|"専用ルート & 障害時フォールバック"| COLLECT
    COLLECT --> FILTER
    FILTER --> OGP
    CACHE <-->|"復元 / Prune / 保存"| OGP
    OGP --> TRANS
    CACHE <-->|"差分キャッシュ照合"| TRANS
    TRANS --> RENDER
    RENDER --> VALID
    VALID -->|"検証通過時のみArtifact公開"| PAGES
    PAGES --> READER
    PAGES --> BROWSER
```

---

## 2. データ収集と二重系フォールバック設計

公開 RSSHub インスタンス（`rsshub.app` 等）は Cloudflare のボット制限（`403`）や共有レート制限（`503`）を受けやすいため、**GitHub Actions ジョブ実行中のみ `services:` で自分専用の `diygod/rsshub:latest` コンテナをローカル起動（`http://127.0.0.1:1200`）** しています。

これにより常駐サーバー費用ゼロ・AGPL-3.0 とのプロセス分離を保ったまま、以下の3パターンを統合しています。

1. **直接 RSS 取得（`type: "rss"`）**：公式 RSS が提供されているソースを最速で取得。
2. **セマンティック HTML + Sitemap 解析（`anthropic-html`, `xai-*`, `google-workspace-blog-html`）**：CSS Modules のハッシュクラスに依存せず、`<article>`・`<time>`・`[data-listing-row]`・`AF_initDataCallback` 等の意味的構造と `sitemap.xml` の `<lastmod>` を組み合わせて抽出。
3. **RSSHub 専用ルート & 自動フォールバック（`type: "rsshub"` / `rsshubFallbackRoute`）**：Astro シリアライズ等で直接解析が煩雑なサイト（OpenAI Cookbook 等）の取得に加え、プライマリ取得がエラーまたは `0件` になった際の自動バックアップ経路として機能。

```mermaid
flowchart LR
    START(["ソース取得開始"]) --> TYPE{"source.type"}

    TYPE -->|"rss / *-html"| PRIMARY["プライマリ直接取得 (公式RSS / HTML)"]
    TYPE -->|"rsshub"| SIDECAR_CHECK{"RSSHubサイドカー起動中?"}

    PRIMARY --> OK{"1件以上抽出?"}
    OK -->|"Yes"| OUT(["正規化アイテム返却"])
    OK -->|"No (エラー or 0件)"| HAS_FB{"rsshubFallbackRoute あり?"}

    HAS_FB -->|"Yes"| FB_FETCH["自分専用RSSHub (:1200) フォールバック取得"]
    HAS_FB -->|"No"| ERR(["エラー送出 / ソース警告"])
    FB_FETCH --> FB_OK{"取得成功?"}
    FB_OK -->|"Yes"| OUT
    FB_OK -->|"No"| ERR

    SIDECAR_CHECK -->|"Yes (CI本番 / Docker)"| RH_FETCH["自分専用RSSHub (:1200) ルート取得"]
    SIDECAR_CHECK -->|"No & RSSHUB_REQUIRED=1"| ERR
    SIDECAR_CHECK -->|"No (ローカルDockerなし)"| SKIP(["自動スキップして続行"])
    RH_FETCH --> OUT
```

### 2.1 外部構造・外部基盤への依存最小化（壊れにくいスクレイピング設計）

非公式 RSS ジェネレータが長期運用でサイレント停止する最大の原因は「壊れやすい対象への強い依存」です。本プロジェクトでは以下の4つの依存を意図的に排除・局所化しています。

| 排除した依存 | よくある故障パターン | 本プロジェクトの設計 |
| --- | --- | --- |
| **CSS クラス名への依存** | Next.js / CSS Modules 等のサイト改修でクラス名（例：`PublicationList` → 難読化ハッシュ `bxgyUW_row`）が変わり、セレクタ待機タイムアウトや0件化で停止する | **CSS クラス名を一切参照せず**、Anthropic/xAI はセマンティック要素（`<article>`、`<h2>`〜`<h4>`、`<time>`、`a[href]`）と `sitemap.xml`（`<lastmod>`）、Google Workspace Blog は SSR 内蔵の `AF_initDataCallback` 構造化データ＋`a[href*="/blog/"]` フォールバックで抽出。さらに `utm_source`〜`utm_term` のトラッキング引数も自動除去 |
| **ヘッドレスブラウザ・トランスパイラ依存** | Playwright / Chromium の毎回インストールでビルドが重くなったり、`tsx` / `ts-node` 等の実行時トランスパイラ依存が Node 更新時に壊れる | SSR HTML と XML を標準 `fetch` + `cheerio` のみで高速解析（`100〜700ms`）。TypeScript も **Node.js 26 標準の Type Stripping（ビルドレス直接実行）** を採用し、本番ランタイム依存を `feed`・`cheerio`・`tailwindcss`（サブ依存0）・`@google/genai`（翻訳キー未設定時も英語フォールバックで単独動作）の4パッケージのみに限定 |
| **公開プロキシ（`rsshub.app` 等）依存** | GitHub Actions のデータセンター IP が Cloudflare に `403` ブロックされたり、共有インスタンスの混雑（`503`）に巻き込まれて単一障害点になる | ジョブ内の `services:` で自分専用コンテナを `127.0.0.1:1200` に一時起動。さらにローカル開発時は Docker 未導入でも自動スキップして動作 |
| **単一経路・無監視への依存** | 抽出結果が0件になっても気づかず空フィードを配信したり、数ヶ月間エラー放置になる | ① `rsshubFallbackRoute` 自動切り替え → ② 異常減少時のデプロイ中止ガード（前回フィード保護） → ③ `external-test.yml` による障害 Issue 自動起票の3段防御 |

---

## 3. フィード生成パイプラインの内部設計

収集された生アイテムは、以下の5段階を経て静的ファイルへ変換されます。

```mermaid
flowchart LR
    RAW["生アイテム群"] --> SCORE["1. フロンティア関連度スコアリング"]
    SCORE --> DEDUPE["2. URL正規化 & 重複排除ソート"]
    DEDUPE --> OGP_STEP["3. OGP並列補完 + キャッシュ"]
    OGP_STEP --> TRANS_STEP["4. Gemini 3.5 Flash-Lite 差分日本語翻訳"]
    TRANS_STEP --> SPLIT{"5. 日英・出力形式別シリアライズ"}

    SPLIT -->|"xmlFeed (HTMLエスケープ済)"| XML_OUT["RSS 2.0 / Atom 1.0 (en + .ja)"]
    SPLIT -->|"jsonFeed (プレーン文字列)"| JSON_OUT["JSON Feed 1.1 (en + .ja)"]
    SPLIT -->|"Web / 購読バンドル"| WEB_OUT["index.html (日英切替UI) / feeds(.ja).opml"]
```

### 3.1 APIキー不要のルールベース抽出 (`filter.ts`)
- **ハード除外**：導入事例（`/business/customer-stories/`、`Customer Solutions` カテゴリ）、IPO・S-1 等の財務発表、人事発表、EOL 告知、週次雑多まとめ（`AWS Weekly Roundup:`）を除外。
- **重み付けスコアリング**：フロンティアモデル名（`GPT`, `Codex`, `Claude`, `Gemini`, `Genie`, `Grok`, `Amazon Nova`, `Chronos` 等）、機能・API シグナル、安全性・アライメント研究語を加点し、リリース動詞を伴わない一般提携 PR を減点して `minScore` 以上のみを採用します。なお `needsSummaryEnrichment: true`（OGP 要約補完待ちで仮要約が入っている状態）の記事は、仮要約中のラボ名（`Google DeepMind & Gemini` 等）による誤加点を防ぐため本文判定対象から除外しています。

### 3.2 OGP ローリングキャッシュと自動掃除 (`ogp.ts`)
- 公式 RSS にアイキャッチ画像や `<description>` が欠けている記事に対し、対象ページの `og:image` / `twitter:image` および `og:description` を取得して補完します。
- `#` フラグメントを除いたページ URL 単位でキャッシュするため、同一ページ内の複数リリースノート見出しに対してリクエストは1回しか発生しません。
- GitHub Actions のキャッシュは同一キーを上書きできないため、`key: ${{ runner.os }}-ogp-${{ github.run_id }}` と `restore-keys: ${{ runner.os }}-ogp-` によるローリングキャッシュを採用し、起動時に **30日を超えた古いエントリを自動削除（Prune）** して肥大化を防ぎます。

### 3.3 差分日本語翻訳 + Web GUI 言語切替 (`translate.ts`, `render-html.ts`)
- **無料枠 Gemini API 差分翻訳**：`@google/genai` SDK の Interactions API（`gemini-3.5-flash-lite`・`store: false`・Structured JSON Output）を用い、新着または OGP 補完で原文が更新された記事だけを20件単位でバッチ翻訳します。
- **ローリングキャッシュ＋公開フィードシード**：`.cache/translation-cache.json`（`sourceHash` 付き・60日自動 Prune）に加え、キャッシュ揮発時も公開中の `feeds/*.json` と `feeds/*.ja.json` から翻訳済みデータを自動復元するため重複 API 呼び出しが発生しません。`GEMINI_API_KEY` 未設定時や `429` 発生時は英語原文へ自動フォールバックし、ビルドを止めません。
- **日英両系統配信と GUI 切替**：英語版（`feed.xml` / `feeds/<lab>.xml`）を後方互換で維持しつつ日本語版（`feed.ja.xml` / `feeds/<lab>.ja.xml`、本文 `content_html` には `Original: <英語原題>` を併記）を同時出力し、Web UI ヘッダの `[日本語 | English]` ボタンで画面表示言語と購読・コピー用 RSS URL をゼロ FOUC で連動切り替えします。

### 3.4 XML / JSON エスケープ分離と決定的出力 (`text.ts`, `render-feeds.ts`)
- **エスケープ分離**：Atom の `<title type="html">` や RSS の `<description>` はリーダー側で HTML として解釈されるため、`<think>` のようなタグ記法をエスケープしないとタグごと消えてしまいます。一方 JSON Feed の `title` / `summary` はプレーンテキスト仕様のため、XML 用と JSON 用で `Feed` インスタンスを分離生成しています。
- **制御文字除去**：XML 1.0 で不正となる制御文字（`U+0000`〜`U+001F` の制御コード、`U+007F`〜`U+009F`）および孤立サロゲートをサニタイズし、`validate.ts` と `xmllint --noout` で二重検査します。
- **決定的ビルド（Deterministic Output）**：フィードの `lastBuildDate` / `updated` を実行時刻ではなく「最新記事の公開日時」に固定しています。記事に変化がなければバイト列が完全一致し、CDN の `ETag` / `304 Not Modified` が有効に機能します。

### 3.5 Web GUI・UX 設計 (`render-html.ts`)
- **2画面構成**：`/`（全ラボ統合タイムライン）と `/labs/`（CSS `subgrid` を用いたラボ別購読ディレクトリ）を静的に生成し、共通ヘッダから行き来できます。
- **ゼロ FOUC 日英切替**：`<head>` 内の同期インラインスクリプトで `localStorage`（`frontier-ai-feed-lang`）を読み取って `<html data-feed-lang="ja|en">` を設定し、CSS `:root[data-feed-lang]` ルールで即座に表示言語を分岐します（別タブ間も `storage` イベントで同期）。切り替えに伴い購読 URL・コピー値・OPML ダウンロード対象（`.ja.*` ⇔ 英語版）も一括連動します。
- **Slack 風の日付ジャンプ UI**：スティッキーな日付見出しピルから単一の `popover="auto"`（CSS Anchor Positioning＋非対応ブラウザ向け `fixed` 座標フォールバック付き）を開き、任意の日付・最新／最古へスムーズスクロールできます。AI ラボ別フィルタの件数表示とも動的に同期します。
- **JST (`UTC+9`) 日時統一と確認日時表示**：Web UI の日付セクション分割・ヘッダの `確認日時`（実行時点）・`最新記事日時`・各記事カセット上の時刻表記はすべて日本時間の `YYYY/MM/DD HH:mm` に統一しています（一方、XML/JSON フィード本体の `<updated>` は `latestDate` 固定のままにして決定的出力と ETag を維持しています）。

---

## 4. ワークフロー構成と自動運用・監視

責務ごとに4つの GitHub Actions ワークフローを分離しています。

| ワークフロー | 実行タイミング | 役割 |
| --- | --- | --- |
| [`publish-feeds.yml`](../.github/workflows/publish-feeds.yml) | 12時間おき (`23 11 * * *` / `23 23 * * *`) / `main` 更新時 / 手動 | RSSHub サイドカー起動、`.cache` 復元、日英2言語フィード生成・新着差分＆翻訳サマリの `$GITHUB_STEP_SUMMARY` 出力、`xmllint` 検証、`build` → `deploy` 分離デプロイ |
| [`ci.yml`](../.github/workflows/ci.yml) | `push` / `pull_request` | `tsc --noEmit` による厳格な型チェックと、外部通信に依存しない高速な内部ユニットテスト |
| [`external-test.yml`](../.github/workflows/external-test.yml) | 毎週土曜 `09:37 JST` / PR 時 / 手動 | 全5ラボ・全21ソース＋フォールバック経路の実疎通・DOM/RSS 構造検査、PR コメント・Step Summary・障害 Issue 自動連携 |
| [`keepalive.yml`](../.github/workflows/keepalive.yml) | 12時間おき (`43 4,16 * * *`) / ワークフロー変更時 / 手動（※現在 `schedule` 切り分け検証のため一時停止中） | 60日無活動タイマー延長、YAML変更時の `disable → enable` スケジューラ強制再登録、および8時間以上未発火時の `workflow_dispatch` 自動復旧（Watchdog） |
| [`schedule-probe.yml`](../.github/workflows/schedule-probe.yml) | 3時間おき単一値オフピーク (`41 1/4/7/10/13/16/19/22 * * *`) / 手動（※検証用） | 最小権限・`echo` のみで `on: schedule` の発火有無と遅延時間を観測するための切り分け専用ワークフロー |

> **検証中の運用ステータス**：現在は [`docs/schedule-investigation.md`](./schedule-investigation.md) に基づき、`on: schedule` 単体の発火挙動を切り分けるため GitHub CLI から `keepalive.yml` のみを一時停止（`disabled_manually`）しています。またフィード生成完了時には [`summary.ts`](../scripts/lib/summary.ts) が公開中 JSON Feed と新着差分比較（末尾30件押し出しによる誤検知ガード付き）および翻訳件数を Actions Job Summary へ出力します。

### cron スケジュールの混雑・ドロップ回避・自動復旧設計（3層防御）

GitHub Actions の `on: schedule` は共有キュー上のベストエフォート実行であり、`0, 6, 12, 18 UTC` や毎時 `00, 30` 分の集中遅延・ドロップ、および cron 式編集時のバックエンド再登録漏れが起きやすいため、外部サービスを使わずに以下の3層で対策しています。

1. **第1層：12時間おきオフピーク単一値 cron (`23 11 * * *` / `23 23 * * *`)**
   - 世界のバッチが殺到する `0, 6, 12, 18 UTC` と毎時 `00, 30` 分を外した JST `20:23 / 08:23` の1日2回とし、カンマ記法を避けた単一値2行で定義しています（`on: schedule` の切り分け検証ログ・判定フローは [`docs/schedule-investigation.md`](./schedule-investigation.md) を参照）。
2. **第2層：ワークフロー変更時の強制再登録 (`disable → enable`)**
   - `publish-feeds.yml` や `external-test.yml` の変更が `main` へプッシュされた際、`keepalive.yml` が自動で `gh workflow disable` → `gh workflow enable` を実行し、GitHub 内部スケジューラへ新しい cron 式を確実に再登録します。
3. **第3層：`GITHUB_TOKEN` 例外規定を活かした自己修復 Watchdog (`keepalive.yml`)**
   - `keepalive.yml` が別系統のオフピーク（`43 4,16 * * *` ＝ `13:43 / 01:43 JST`）で `publish-feeds.yml` の最終実行時刻を監視し、**8時間以上未発火**の場合は自動で `disable → enable` 再登録 ＋ `gh workflow run publish-feeds.yml --ref main`（`GITHUB_TOKEN` でも許可される `workflow_dispatch` 例外）を発火して即時復旧します。

### 外部ソース死活監視のセルフヒーリング動作 (`external-test.yml`)

```mermaid
sequenceDiagram
    participant Cron as GitHub Actions (週次 / PR)
    participant Test as check-sources.ts
    participant Sites as 各AIラボ公式サイト & RSSHub
    participant Report as report-external-test.ts
    participant GH as GitHub PR / Issues

    Cron->>Test: 外部疎通・構造チェック実行
    Test->>Sites: 21ソース取得 + OGP確認 + フォールバック検証
    Sites-->>Test: HTTPレスポンス (XML / HTML)
    Test-->>Report: external-test-report.json 出力

    alt Pull Request 実行時
        Report->>GH: 結果サマリ表をPRコメントに投稿・更新
    else 定期実行で障害 (1件以上失敗) 検知時
        Report->>GH: アラート Issue を自動起票 (既存があれば本文更新)
    else 定期実行で全件正常 & 既存アラート Issue あり
        Report->>GH: 復旧コメントを投稿して Issue を自動クローズ
    end
```

---

## 5. ディレクトリ構成

```text
frontier-ai-rss/
├─ .github/
│  ├─ actions/
│  │  ├─ ensure-xmllint/        # xmllint導入 (AWSランナー用Ubuntuミラー補完付き)
│  │  ├─ restore-ogp-cache/     # .cache (OGP & 翻訳キャッシュ) ローリング復元
│  │  ├─ save-ogp-cache/        # .cache (OGP & 翻訳キャッシュ) ローリング保存
│  │  └─ wait-for-rsshub/       # RSSHubサイドカー起動待機
│  └─ workflows/
│     ├─ publish-feeds.yml      # フィード定期生成 & Pages公開 (旧 update-feed.yml)
│     ├─ ci.yml                 # 内部ユニットテスト
│     ├─ external-test.yml      # 外部ソース死活監視 & Issue/PR通知
│     ├─ keepalive.yml          # 60日無活動停止の自動防止
│     └─ schedule-probe.yml     # on: schedule 切り分け検証用 (echo のみ)
├─ data/
│  └─ sources.json              # 対象AIラボ・取得元・抽出ルール定義
├─ docs/
│  ├─ architecture.md           # アーキテクチャ設計書（本ファイル）
│  ├─ schedule-investigation.md # on: schedule 定期実行の不発調査・検証メモ
│  └─ tech-stack.md             # 技術選定・代替案トレードオフ設計書
├─ scripts/
│  ├─ generate.ts               # フィード・OPML・HTML生成エントリポイント
│  ├─ validate.ts               # 制御文字・xmllint・日付・JSON Feed検証
│  ├─ report-external-test.ts   # 外部テスト結果のPRコメント/Issue/Summary連携
│  └─ lib/
│     ├─ collect.ts             # 取得オーケストレーション & 自動フォールバック
│     ├─ filter.ts              # ルールベース関連度スコアリング
│     ├─ http.ts                # 指数バックオフ付きHTTPクライアント
│     ├─ ogp.ts                 # キャッシュ・Prune付きOGP補完
│     ├─ parsers.ts             # RSS/Atom・各ラボHTML・Sitemapパーサ
│     ├─ render-feeds.ts        # 日英2言語・XML/JSON分離フィード・OPML生成
│     ├─ render-html.ts         # 日英切替・日付ジャンプ・JST時刻対応Web UI生成
│     ├─ rsshub.ts              # セルフホストRSSHubクライアント
│     ├─ summary.ts             # 前回配信フィードとの新着差分判定 & Actions Step Summary生成
│     ├─ text.ts                # 制御文字除去・XML/HTMLエスケープ
│     ├─ translate.ts           # Gemini 3.5 Flash-Lite 差分日本語翻訳 & キャッシュ
│     └─ types.ts               # 判別共用体による共通型定義 & sources.json バリデータ
├─ tests/
│  ├─ feeds.test.ts             # 内部ユニットテスト
│  └─ external/
│     └─ check-sources.ts       # 外部ソース死活・構造検査スクリプト
├─ docker-compose.yml           # ローカル検証用RSSHubコンテナ定義
├─ mise.toml                    # Node.js 26 / pnpm バージョン & タスク定義
├─ pnpm-workspace.yaml          # pnpm ビルドスクリプト許可制御 (`allowBuilds`)
├─ tsconfig.json                # Node 26 ネイティブTS実行向け厳格型チェック設定
└─ package.json
```
