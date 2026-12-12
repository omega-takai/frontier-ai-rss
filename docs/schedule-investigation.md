# GitHub Actions `on: schedule` 調査・検証メモ

本ドキュメントでは、[`update-feed.yml`](../.github/workflows/update-feed.yml) の定期実行（`on: schedule`）が想定通りに発火しない事象について、これまでに行った切り分け検証・実測タイムライン・除外できた仮説・および今後調査すべき項目を記録します。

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
| **12/11 23:08 〜 12/12 10:47 JST（Step 2・案A 中間確認）** | ・`update-feed.yml` (ID `446165326`)：カンマなし単一値2行 (`23 11 * * *` / `23 23 * * *`) へ変更・再登録済み<br>・`external-test.yml` (別 ID `446203104`)：作成以来未変更の単一値 `'37 0 * * 6'` | 2枠 | **0枠発火**<br>（※遅延待ちレンジ内） | ・`update-feed.yml` `08:23 JST` 枠：10:47 JST 時点で未発火（**+2時間24分経過**）<br>・`external-test.yml` `09:37 JST` 枠：10:47 JST 時点で未発火（**+1時間10分経過**）<br>・ただし過去2回の発火実績は **+2時間41分〜+5時間01分遅延** だったため、両枠ともまだ歴史的遅延レンジ（`11:04〜14:38 JST`）の完了前 |

---

## 3. 切り分けで確定した事実（除外できた要因 vs 残る仮説）

### 除外できた要因
1. **Git コミット作成者（Author）の GitHub アカウント紐付け切れではない**
   - `gh api repos/omega-takai/frontier-ai-rss/commits/6d83bb7` 等で `author.login == "omega-takai"` と正しく紐付いていることを確認済み。
2. **デフォルトブランチ未配置・ワークフロー無効化ではない**
   - すべて `main` ブランチにあり、`actions/workflows` API 上も `update-feed.yml` / `external-test.yml` とも `state: "active"` を確認済み。
3. **仮説A（`disable → enable` 再登録漏れ単独）は主因ではない**
   - `12/11 11:45`・`14:26`・`23:08` に `disable → enable` で `updated_at` を更新しても即時〜2時間台では発火しなかった。
4. **カンマ記法または単一 Workflow ID の破損だけでは説明できない兆候が出た**
   - 12/12 朝には、カンマなし単一値で作成以来一度も編集していない別 ID の [`external-test.yml`](../.github/workflows/external-test.yml)（`09:37 JST`）も +1時間10分時点で未発火となっている。

### 残る原因候補（Step 2 後半以降で検証）
- **仮説 C-1：カンマ区切り `cron` 記法（`11,23` / `2,5,8,...`）のパース不発**
- **仮説 C-2：`update-feed.yml`（Workflow ID `446165326`）自体の内部スケジューラ不整合（スタック）**
  - ※ワークフローファイルのリネームによる新 ID 採番はまだ未実施。
- **仮説 C-3：SHA-256 Git リポジトリ（`object_format: sha256`）等によるリポジトリ単位の `on: schedule` プラットフォーム制約**
- **仮説 C-4：このリポジトリでは常時 2.5〜5時間規模の低優先度キュー遅延が発生しており、遅延待機中の `push` や `disable → enable` で待ち状態がリセットされていた**
  - `12/09〜10` は約24時間の無変更待機があったため +2h41m / +5h01m 遅れで発火できたが、`12/11` は数時間おきにプッシュや再登録が入っていた点と整合する。

---

## 4. 今後調査・確認すべき項目（優先順チェックリスト）

これ以降の検証でワークフロー側の無駄打ちとキューリセットを防ぐため、以下の順で確認を進めます。

1. **【調査項目①・最優先】無変更待機後の大幅遅延発火の有無確認（12/12 `15:00 JST` 以降）**
   - `.github/workflows/**` への変更や `disable → enable` を一切行わず、今朝の2枠（`08:23` `update-feed.yml` と `09:37` `external-test.yml`）について過去の最大遅延幅（+5時間01分＝`14:38 JST`）を通過した後に発火したかを確認する。
   - これにより `C-4`（常時遅延仕様）か、`C-2`（特定 ID スタック）か、`C-3`（リポジトリ全体不発）かを切り分けられる。
2. **【調査項目②・未実施】ワークフローファイルのリネームによる新規 Workflow ID 採番**
   - 調査項目①で `external-test.yml`（ID `446203104`）のみ発火し `update-feed.yml`（ID `446165326`）だけ不発だった場合（または `15:00` を待たずにリセットを試す場合）に、`update-feed.yml` を別ファイル名（例：`publish-feeds.yml`）へリネームして新規 Workflow ID を採番し、`C-2` を検証・解消する（※公開 RSS URL には影響しない）。
3. **【調査項目③】SHA-256 Git リポジトリ（`object_format: sha256`）単位の `schedule` 制限有無の確認**
   - 別 Workflow ID である `external-test.yml` を含め、6時間以上経過しても両方 0回だった場合、リポジトリ全体として `on: schedule` が機能していない／極端に間引かれている可能性（`C-3`）を確定させる（必要なら別最小テストワークフロー等でも検証）。
4. **【調査項目④】GitHub 内 `on: schedule` 依存からの脱却可否（外部無料 Cron → `workflow_dispatch`）の検討**
   - リポジトリ全体で `on: schedule` が動かない場合、同じ `on: schedule` に依存する `keepalive.yml` の Watchdog も起動できない。そのため、すでに遅延ゼロ・成功率 100% が実証されている `workflow_dispatch` を Google Apps Script や Cloudflare Workers Cron 等の無料タイマーから12時間おきに1回呼ぶ構成へ切り替えるべきかを最終判断する。

---

## 5. 次回判定フロー

```mermaid
flowchart TD
    NEXT["12/12 15:00 JST 以降に再確認 (08:23 update-feed / 09:37 external-test)"] --> Q1{"update-feed.yml が event schedule で発火したか"}

    Q1 -->|"Yes (2.5〜5h遅延)"| SOLVED_C4["原因確定: C-1/C-4 (カンマ排除＋常時2.5〜5h遅延仕様) -> 12時間単一値2行で継続"]
    Q1 -->|"No"| Q2{"external-test.yml のみ発火したか"}

    Q2 -->|"Yes"| SOLVED_C2["原因確定: C-2 (Workflow ID 446165326 スタック) -> 調査項目② (リネーム) へ"]
    Q2 -->|"No (両方未発火)"| NEXT_C3["原因候補: C-3 (リポジトリ単位の schedule 制約) -> 調査項目③④ (外部無料Cron等) へ"]
```

### 確認コマンド（15:00 JST 以降の観測用）

```bash
gh api "repos/omega-takai/frontier-ai-rss/actions/runs?event=schedule&per_page=20" \
  --jq '.workflow_runs[] | {id, name, path, created_at, conclusion}'
```
