# Frontier AI Models RSS

主要AIラボの新モデル発表・APIアップデート・研究記事を自動収集して配信するRSSフィードです。

https://omega-takai.github.io/frontier-ai-rss/

## フィード一覧

| 種別 | URL |
| --- | --- |
| **Web一覧ページ** | [すべてのフィード](https://omega-takai.github.io/frontier-ai-rss/) / [ラボ別フィード一覧](https://omega-takai.github.io/frontier-ai-rss/labs/) |
| **統合フィード (全ラボ)** | [`feed.xml`](https://omega-takai.github.io/frontier-ai-rss/feed.xml) / [`atom.xml`](https://omega-takai.github.io/frontier-ai-rss/atom.xml) / [`feed.json`](https://omega-takai.github.io/frontier-ai-rss/feed.json) |
| **OPML (一括登録)** | [`feeds.opml`](https://omega-takai.github.io/frontier-ai-rss/feeds.opml) |
| **OpenAI** | [`feeds/openai.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/openai.xml) |
| **Anthropic** | [`feeds/anthropic.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/anthropic.xml) |
| **Google DeepMind & Gemini** | [`feeds/google.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/google.xml) |
| **xAI** | [`feeds/xai.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/xai.xml) |
| **Amazon** | [`feeds/amazon.xml`](https://omega-takai.github.io/frontier-ai-rss/feeds/amazon.xml) |

※ 各ラボ別フィードも `.atom.xml` / `.json` に対応しています。

## 収集対象

取得元と抽出ルールは [`data/sources.json`](./data/sources.json) で管理しています（3時間おきに自動更新）。

- **OpenAI**: News / Developers Blog / Cookbook / ChatGPT Release Notes
- **Anthropic**: Newsroom / Research / Engineering / Frontier Red Team
- **Google**: DeepMind Blog / Gemini Blog / Google Research Blog / CEO & Cloud AI Blog / Workspace Product Announcements
- **xAI**: Grok News (`grok.com/news`) / Grok Product Changelog (`Grok Build` & `Grok Bot`) / SpaceXSI News / Developer Release Notes
- **Amazon**: Amazon Science / AWS News Blog (AI) / AWS ML Blog

## 開発

アーキテクチャは [`docs/architecture.md`](./docs/architecture.md)、技術選定とトレードオフは [`docs/tech-stack.md`](./docs/tech-stack.md) を参照してください。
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
