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
| **12/12 15:25 JST 〜（Step 3・実施中）** | ・`publish-feeds.yml`（旧 `update-feed.yml` をリネームし新規 Workflow ID 採番）：単一値2行 (`20:23` / `08:23 JST`)<br>・`schedule-probe.yml`（新規・最小 `echo` ワークフロー）：単一値8行（`16:41` / `19:41` / `22:41` / `01:41` / `04:41` / `07:41` / `10:41` / `13:41 JST`） | 観測中 | **観測待ち** | ・1回のコミットでリネームと最小検証ワークフロー追加を完了し、以降は **完全無プッシュ・無操作** で発火有無と遅延幅を観測する |

---

## 3. 切り分けで確定した事実（除外できた要因 vs 残る仮説）

### 除外できた要因
1. **Git コミット作成者（Author）の GitHub アカウント紐付け切れではない**
   - `gh api repos/omega-takai/frontier-ai-rss/commits/6d83bb7` 等で `author.login == "omega-takai"` と正しく紐付いていることを確認済み。
2. **デフォルトブランチ未配置・ワークフロー無効化・GitHub 全体障害ではない**
   - すべて `main` ブランチにあり、`actions/workflows` API 上も `state: "active"`。同時間帯の他リポジトリ（`yamadashy/tech-blog-rss-feed`）は正常に `schedule` 発火している。
3. **仮説A（`disable → enable` 再登録漏れ単独）および カンマ記法（C-1）単独では説明できない**
   - カンマなし単一値へ変更・再登録した `update-feed.yml` だけでなく、作成以来一度も編集していない別 ID の [`external-test.yml`](../.github/workflows/external-test.yml)（`09:37 JST`）も +5時間36分経過で未発火となった。

### Step 3 で最終切り分けする原因候補
- **仮説 C-2（特定 Workflow ID のスタック）**：`update-feed.yml` → [`publish-feeds.yml`](../.github/workflows/publish-feeds.yml) のリネームで新規 Workflow ID を採番して検証。
- **仮説 C-3（リポジトリ単位の `on: schedule` 制約：SHA-256 Git リポジトリ `object_format: sha256` 等）**：最小権限・`echo` のみの完全新規ワークフロー [`schedule-probe.yml`](../.github/workflows/schedule-probe.yml) を3時間おき単一値で動かして検証。
- **仮説 C-4（ワークフロー以外の `push` でも遅延キューがリセットされる／常時 2.5〜5時間遅延する）**：Step 3 反映後は一切 `push` を行わずに複数枠（`16:41` / `19:41` / `20:23` / `22:41 JST` 〜 翌朝 `08:23 JST`）を連続待機して検証。

---

## 4. 今後調査・確認すべき項目（優先順チェックリスト）

1. **【完了】調査項目①：無変更待機後の大幅遅延発火確認（12/12 `15:13 JST`）**
   - `update-feed.yml`（+6h50m）・`external-test.yml`（+5h36m）とも未発火を確認。
2. **【実施中】調査項目②・③：新規 Workflow ID 採番（リネーム）＋ 最小 `echo` ワークフロー（`schedule-probe.yml`）の完全無プッシュ観測**
   - `publish-feeds.yml`（旧 `update-feed.yml` のリネーム）と `schedule-probe.yml`（最小 `echo` 専用・3時間おき単一値8枠）を配置し、以降 **一切 `push` / `disable` / `enable` を行わずに待機** する。
   - **第1確認ポイント（12/12 `22:00 JST` 頃）**：`schedule-probe.yml` の `16:41 JST` 枠（+5h超）・`19:41 JST` 枠（+2h超）、および `publish-feeds.yml` の `20:23 JST` 枠の発火有無を確認する。
   - **最終判定ポイント（12/13 `14:00 JST` 頃・約22時間無プッシュ後）**：`schedule-probe.yml`（計7枠）と `publish-feeds.yml`（`20:23` / `08:23` 計2枠）の実測発火率・遅延時間を確定させる。
3. **【次段階判断】調査項目④：GitHub 内 `on: schedule` 依存からの脱却（外部無料 Cron → `workflow_dispatch`）**
   - 完全無プッシュ待機でも `schedule-probe.yml` を含めて 0回（または実用不能な高ドロップ率）だった場合、リポジトリ単位の `on: schedule` 制約（`C-3`）と確定し、遅延ゼロ・成功率 100% が実証済みの `workflow_dispatch` を Cloudflare Workers Cron または Google Apps Script から12時間おきに1回呼ぶ構成へ移行する。

---

## 5. 次回判定フロー（Step 3）

```mermaid
flowchart TD
    WAIT["完全無プッシュで待機 (12/12 22:00 JST 中間確認 -> 12/13 14:00 JST 最終判定)"] --> Q1{"schedule-probe.yml (echoのみ・新規ID) が発火したか"}

    Q1 -->|"Yes (定時〜数時間遅延で発火)"| Q2{"publish-feeds.yml (リネーム新ID) も発火したか"}
    Q2 -->|"Yes"| SOLVED_C24["原因確定: C-2 (旧IDスタック) または C-4 (pushによるキューリセット) -> probe削除し12h運用へ"]
    Q2 -->|"No"| JOB_FACTOR["要因絞り込み: ワークフロー内容/権限/concurrency/Pages設定差を調査"]

    Q1 -->|"No (22時間・計7枠すべて0回)"| CONFIRMED_C3["原因確定: C-3 (リポジトリ単位で on: schedule 不動作 / SHA-256制約等) -> 調査項目④ (外部無料Cron -> workflow_dispatch) へ移行"]
```

### 確認コマンド

```bash
gh api "repos/omega-takai/frontier-ai-rss/actions/runs?event=schedule&per_page=20" \
  --jq '.workflow_runs[] | {id, name, path, created_at, conclusion}'
```
