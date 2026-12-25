# Frontier AI RSS Hub

IT・Webエンジニア向けに、主要AIラボ7社の新モデル発表・API更新・リリースノートを日本語要約で自動収集するRSSハブです。研究論文や企業PRなどのカテゴリ（31タグ）を自動除外し、目的別のモデル比較ベンチマーク早見表とあわせて最新動向を素早く追えます。

https://omega-takai.github.io/frontier-ai-rss/

## フィード一覧

| 種別 | 日本語版フィード | 英語版（原文）フィード |
| --- | --- | --- |
| **Web一覧ページ** | [すべてのフィード（日英切替対応）](https://omega-takai.github.io/frontier-ai-rss/) / [ラボ別フィード一覧](https://omega-takai.github.io/frontier-ai-rss/labs/) | — |
| **統合フィード (全ラボ)** | [`feed.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feed.ja.xml) / [`atom.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/atom.ja.xml) / [`feed.ja.json`](https://omega-takai.github.io/frontier-ai-rss/feed.ja.json) | [`feed.xml`](https://omega-takai.github.io/frontier-ai-rss/feed.xml) / [`atom.xml`](https://omega-takai.github.io/frontier-ai-rss/atom.xml) / [`feed.json`](https://omega-takai.github.io/frontier-ai-rss/feed.json) |
| **OPML (一括登録)** | [`feeds.ja.opml`](https://omega-takai.github.io/frontier-ai-rss/feeds.ja.opml) | [`feeds.opml`](https://omega-takai.github.io/frontier-ai-rss/feeds.opml) |
| **OpenAI** | [`feeds/openai.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/openai.ja.xml) | [`feeds/openai.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/openai.xml) |
| **Anthropic** | [`feeds/anthropic.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/anthropic.ja.xml) | [`feeds/anthropic.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/anthropic.xml) |
| **Google DeepMind & Gemini** | [`feeds/google.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/google.ja.xml) | [`feeds/google.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/google.xml) |
| **xAI** | [`feeds/xai.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/xai.ja.xml) | [`feeds/xai.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/xai.xml) |
| **Amazon** | [`feeds/amazon.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/amazon.ja.xml) | [`feeds/amazon.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/amazon.xml) |
| **Meta AI** | [`feeds/meta.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/meta.ja.xml) | [`feeds/meta.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/meta.xml) |
| **Mistral AI** | [`feeds/mistral.ja.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/mistral.ja.xml) | [`feeds/mistral.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/mistral.xml) |

※ 各ラボ別フィードも `.atom.xml` / `.json`（日本語版は `.ja.atom.xml` / `.ja.json`）に対応しています。日本語翻訳には GitHub Actions Secrets の `GEMINI_API_KEY`（Google AI Studio 無料枠 `gemini-3.5-flash-lite`）を使用します。

## 収集対象

取得元と抽出ルール（除外カテゴリ 31 タグ・重要発表 allowlist・モデル廃止通知優先保持・モデル比較ベンチマーク 8 件を含む）は [`data/sources.json`](./data/sources.json) で管理しています（毎日 07:37・18:17 JST に自動更新）。

- **OpenAI**: News / Developers Blog / Release Notes / Cookbook
- **Anthropic**: Newsroom / Claude Changelog / Research / Engineering
- **Google**: DeepMind Blog / Gemini Blog / Google Research Blog / Cloud & Enterprise AI Blog / Workspace Product Announcements / Gemini Apps Release Notes / Gemini API Release Notes
- **xAI**: Grok News (`grok.com/news`) / Grok Product Changelog (`Grok Build` & `Grok Bot`) / SpaceXSI News / Developer Release Notes
- **Amazon**: AWS News Blog (AI) / AWS ML Blog / Amazon Bedrock AgentCore Release Notes
- **Meta AI**: Meta AI Blog / Engineering at Meta (AI Research)
- **Mistral AI**: Mistral AI News RSS

## 開発

アーキテクチャは [`docs/architecture.md`](./docs/architecture.md)、技術選定とトレードオフは [`docs/tech-stack.md`](./docs/tech-stack.md)、定期実行の調査ログは [`docs/schedule-investigation.md`](./docs/schedule-investigation.md) を参照してください。
必要なツール（Node.js 26 / pnpm）は [`mise.toml`](./mise.toml) で定義しています。

```bash
mise install
pnpm install

mise run typecheck      # TypeScript 型チェック
mise run generate       # フィード・OPML・index.html 生成
mise run validate       # XML / 日付 / JSON Feed 検証
mise run test           # ユニットテスト
mise run test-external  # 外部ソース疎通テスト
```
