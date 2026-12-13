# GitHub Actions `on: schedule` 調査・検証メモ

本ドキュメントでは、[`publish-feeds.yml`](../.github/workflows/publish-feeds.yml)（旧 `update-feed.yml`）の定期実行（`on: schedule`）が想定通りに発火しない事象について、これまでに行った切り分け検証・実測タイムライン・除外できた仮説・および現在進行中の検証項目を記録します。

---

## 1. 検証の目的と前提制約

- **前提**：RSSHub サイドカー起動＋5AIラボ（21ソース）収集・OGP補完・Gemini翻訳を行う重い本番ワークフローは、**12時間おき（1日2回）** 程度で十分であり、むやみに実行回数を増やしたくない。
- **課題**：2026-12-10 午後に `cron` 式を更新して以降、`on: schedule` が1回も発火しなくなった。`keepalive.yml` による `workflow_dispatch` 代理復旧が有効だと「自力の `schedule` 発火」か「Watchdog 発火」かが混ざるため、`keepalive.yml` を一時停止（`disabled_manually`）したうえで原因を1段階ずつ切り分けている。

---

## 2. これまでの実測タイムライン（GitHub API `actions/runs?event=schedule`）

| 期間 | 対象ワークフロー / 設定 | 予定枠数 | 実績 (`event: schedule`) | 観測結果の詳細 |
| --- | --- | ---: | ---: | --- |
| **12/09 07:26 〜 12/10 13:54 JST** | `update-feed.yml` (ID `446165326`)<br>`- cron: '17 */6 * * *'`（カンマなしステップ記法） | 4枠 | **2枠発火**（50%） | ・Run `#48290061972`: `06:17Z` 予定 → `11:18:37Z` 発火（**5時間01分遅延**）<br>・`12:17Z` / `18:17Z` 予定 → **ドロップ（2枠欠損）**<br>・Run `#48460781998`: `00:17Z` 予定 → `02:58:48Z` 発火（**2時間41分遅延**）<br>※この約24時間はワークフロー編集・`disable/enable` なしの連続待機期間があった |
| **12/10 13:54 〜 12/11 11:45 JST** | `update-feed.yml` (ID `446165326`)<br>`- cron: '23 11,23 * * *'`（カンマ記法・再登録未実施） | 2枠 | **0枠発火**（0%） | ・`12/10 20:23 JST`・`12/11 08:23 JST` とも未発火<br>・API の `updated_at` が `12/09 08:00` のまま凍結していた<br>（※同時間帯に他リポジトリ `yamadashy/tech-blog-rss-feed` を API 確認したところ、毎時 14秒〜5分12秒遅延・欠損0で正常稼働しており GitHub 全体障害ではないことを確認） |
| **12/11 11:45 〜 23:08 JST（Step 1）** | `update-feed.yml` (ID `446165326`)<br>`- cron: '23 2,5,8,11,14,17,20,23 * * *'`<br>＋ `disable → enable` 再登録 ＋ `keepalive.yml` 停止 | 3枠 | **0枠発火**（0%） | ・`14:23 JST`（8時間半超）・`17:23 JST`（5時間半超）・`20:23 JST`（2時間半超）の3枠とも未発火<br>・カンマ記法移行後は通算 **0/5 発火**（※途中で `14:26` や `22:59` 等に push / 再登録が発生） |
| **12/11 23:08 〜 12/12 15:13 JST（Step 2・確定）** | ・`update-feed.yml` (ID `446165326`)：カンマなし単一値2行 (`23 11 * * *` / `23 23 * * *`) へ変更・再登録済み<br>・`external-test.yml` (別 ID `446203104`)：作成以来未変更の単一値 `'37 0 * * 6'` | 2枠 | **0枠発火**（0%） | ・`update-feed.yml` `08:23 JST` 枠：15:13 JST 時点で未発火（**+6時間50分経過**）<br>・`external-test.yml` `09:37 JST` 枠：15:13 JST 時点で未発火（**+5時間36分経過**）<br>・過去最大遅延実績（+5時間01分）を超過しても2枠とも未発火（最終 `schedule` 発火から約51時間連続0回）<br>・対照確認：`yamadashy/tech-blog-rss-feed` は同日 `08:00` / `09:26` / `10:12` / `12:09` / `14:07 JST` で正常発火しており GitHub 全体障害ではない<br>※なお `10:47 JST` に `docs/` のみ push あり（ワークフロー定義は非変更） |
| **12/12 15:28 〜 12/13 10:56 JST（Step 3・結果）** | ・`publish-feeds.yml`（旧 `update-feed.yml` をリネームし新 ID `450790801`）：単一値2行 (`20:23` / `08:23 JST`)<br>・`schedule-probe.yml`（新規・`echo` のみ・ID `450790803`）：単一値8行（`16:41` / `19:41` / `22:41` / `01:41` / `04:41` / `07:41` / `10:41` / `13:41 JST`）<br>・`external-test.yml`（ID `446203104`・無変更）<br>・新リポジトリ `schedule-probe-sandbox`（public・SHA-1・同 probe を配置） | 約18枠 | **2枠発火** | ・`external-test.yml`：12/12 `09:37 JST` 枠 → 12/13 `00:04:15 JST` に発火（**約 +14時間27分遅延**）<br>・`schedule-probe.yml`：12/12 `16:41 JST` 枠（`41 7 * * *`）→ 12/13 `08:21:37 JST` に発火（**約 +15時間40分遅延**、Run `#49039660252`）。他の7枠（`19:41`〜`07:41`）は未発火<br>・`publish-feeds.yml`：`20:23` / `08:23 JST` 枠とも未発火<br>・`schedule-probe-sandbox`：作成（12/12 23:04）から約12時間で実行 0 件<br>・12/12 17:05 JST に Renovate のマージ push（`5363358`）あり。以降の push はなし |
| **12/13 11:30 〜 21:02 JST（Step 4・Cloudflare 移行＆最終確認）** | ・Cloudflare Worker `frontier-ai-rss-schedule-trigger`（`workers/schedule-trigger/`、案A: `07:37 / 12:47 JST`）をデプロイ<br>・並行して `frontier-ai-rss` と `schedule-probe-sandbox`（SHA-1）の `on: schedule` を観測 | Cloudflare 1枠＋schedule複数枠 | **Cloudflare 1/1 成功 (+29秒)** | ・Cloudflare Cron（`12:47 JST` 枠）：Run `#49063314023` が **`12:47:29 JST` に `workflow_dispatch` で起動・成功（遅延わずか +29秒）**<br>・一方、`frontier-ai-rss` の `schedule-probe.yml`（`11:20` / `14:22` / `15:38` / `17:09` / `18:46 JST`）および SHA-1 の `schedule-probe-sandbox`（`15:37` / `17:11` / `18:47 JST`）の**両方**で同じ数時間単位の遅延が発生<br>・これにより SHA-256 固有ではなく、GitHub Actions の `on: schedule` キュー自体が新規・低アクティビティ環境に対して大幅遅延を起こす挙動と確定 |

---

## 3. 切り分けで確定した事実（除外できた要因 vs 残る仮説）

### 除外できた要因
1. **Git コミット作成者（Author）の GitHub アカウント紐付け切れではない**
   - `gh api repos/omega-takai/frontier-ai-rss/commits/6d83bb7` 等で `author.login == "omega-takai"` と正しく紐付いていることを確認済み。
2. **デフォルトブランチ未配置・ワークフロー無効化・GitHub 全体障害ではない**
   - すべて `main` ブランチにあり、`actions/workflows` API 上も `state: "active"`。同時間帯の他リポジトリ（`yamadashy/tech-blog-rss-feed`）は正常に `schedule` 発火している。
3. **仮説A（`disable → enable` 再登録漏れ単独）および カンマ記法（C-1）単独では説明できない**
   - カンマなし単一値へ変更・再登録した `update-feed.yml` だけでなく、作成以来一度も編集していない別 ID の [`external-test.yml`](../.github/workflows/external-test.yml)（`09:37 JST`）も +5時間36分経過で未発火となった。

### Step 3 の結果と評価（2026-12-13 10:56 JST 時点）
- **schedule は完全には死んでいない**：新旧の別 Workflow ID（`external-test.yml` と `schedule-probe.yml`）が、それぞれ1回ずつ発火した。リポジトリ全体で `on: schedule` が不動作という最悪形（C-3 の完全不動作）は否定された。
- **ただし実用不能な遅延と間引き**：発火した2枠はどちらも予定から **約14.5〜15.7時間遅れ** で、`schedule-probe.yml` は8枠中1枠のみ、`publish-feeds.yml` は2枠とも未発火。12時間間隔の定期配信には使えない。
- **Workflow ID 起因（C-2）や cron 記法起因（C-1）では説明しにくい**：ID が新旧どちらでも、記法が単一値でも、同程度に大きく遅延・ドロップしている。
- **このリポジトリだけが低優先で扱われている可能性（C-4 の拡張）が最有力**。対照リポジトリ `yamadashy/tech-blog-rss-feed` は同時期に毎時ほぼ遅延なしで発火しており、GitHub 全体の障害ではない。
- **未確定**：新リポジトリ `schedule-probe-sandbox`（SHA-1・Renovate なし）は約12時間経過時点で 0 件。リポジトリ固有か環境（アカウント）側かは切り分け未了。ただし結論（外部 Cron へ移行）には影響しない。
- **観測条件の注意**：12/12 17:05 JST の Renovate マージ push 以降は無プッシュ。観測期間中に push が入ると遅延キューへ影響した可能性は排除できない。

---

## 4. 結論と対応方針

**`on: schedule` は 12 時間おきの本番配信の起動手段として採用しない**。外部の無料タイマー（Cloudflare Workers Cron Triggers）から GitHub REST API の `workflow_dispatch` を呼ぶ構成へ移行する。

- `workflow_dispatch` は、これまでの検証で遅延ほぼゼロ・成功率 100% を確認済み。
- 実装は `workers/schedule-trigger/`（Cloudflare Worker + `wrangler.toml`）に置き、`publish-feeds.yml` を `ref: main` で dispatch する。認証は Fine-grained PAT（対象は本リポジトリのみ・`Actions: write` のみ）を Cloudflare Secret `GITHUB_TOKEN` に登録する。
- 移行手順：Worker を追加してデプロイ → 並行稼働で連続成功を確認 → `publish-feeds.yml` の `on.schedule`、`schedule-probe.yml`、`keepalive.yml` を整理（`on.schedule` を廃止すれば 60 日無活動停止の対象外になる）。
- ロールバック：Worker 側の Cron を止め、`publish-feeds.yml` の `on.schedule` を戻すか、手動 `workflow_dispatch` で配信を維持する。

### 今後の確認項目（すべて完了）
1. **【完了】** `schedule` の発火有無と遅延幅の観測（本ドキュメント第2・3章）。
2. **【完了】** 新リポジトリ `schedule-probe-sandbox`（SHA-1）でも同一の大幅遅延を確認し、SHA-256 固有問題ではないことを切り分け完了（検証用リポジトリは削除）。
3. **【完了】** Cloudflare Worker（`workers/schedule-trigger/`）のデプロイ・`12:47 JST` 初回発火成功（+29秒）を確認し、`publish-feeds.yml` の `on.schedule` および `schedule-probe.yml` / `keepalive.yml` を整理済み。

---

## 5. 判定フロー（確定結果）

```mermaid
flowchart TD
    OBS["Step 3 観測 (12/12 15:28 - 12/13 10:56 JST)"] --> R1{"schedule は発火したか"}
    R1 -->|"2枠のみ (+14.5h / +15.7h 遅延)"| R2{"ID や cron 記法で説明できるか"}
    R2 -->|"No (新旧IDとも同様に遅延・ドロップ)"| JUDGE["このリポジトリでは schedule が実用不能"]
    JUDGE --> ACT["外部 Cron (Cloudflare Workers) から workflow_dispatch へ移行"]
```

### 確認コマンド

```bash
gh api "repos/omega-takai/frontier-ai-rss/actions/runs?event=schedule&per_page=20" \
  --jq '.workflow_runs[] | {id, name, path, created_at, conclusion}'
```
