# GitHub Actions `on: schedule` 調査・検証メモ

本ドキュメントでは、[`update-feed.yml`](../.github/workflows/update-feed.yml) の定期実行（`on: schedule`）が想定通りに発火しない事象について、これまでに行った切り分け検証・実測タイムライン・除外できた仮説・今後の判定フローを記録します。

---

## 1. 検証の目的と前提制約

- **前提**：RSSHub サイドカー起動＋5AIラボ（21ソース）収集・OGP補完・Gemini翻訳を行う重い本番ワークフローは、**12時間おき（1日2回）** 程度で十分であり、むやみに実行回数を増やしたくない。
- **課題**：2026-12-10 午後に `cron` 式を更新して以降、`on: schedule` が1回も発火しなくなった。`keepalive.yml` による `workflow_dispatch` 代理復旧が有効だと「自力の `schedule` 発火」か「Watchdog 発火」かが混ざるため、`keepalive.yml` を一時停止したうえで原因を1段階ずつ切り分けている。

---

## 2. これまでの実測タイムライン（GitHub API `actions/runs?event=schedule`）

| 期間 | 対象ワークフロー / 設定 | 予定枠数 | 実績 (`event: schedule`) | 観測結果の詳細 |
| --- | --- | ---: | ---: | --- |
| **12/09 07:26 〜 12/10 13:54 JST** | `update-feed.yml`<br>`- cron: '17 */6 * * *'`（カンマなしステップ記法） | 4枠 | **2枠発火**（50%） | ・Run `#48290061972`: `06:17Z` 予定 → `11:18:37Z` 発火（**5時間01分遅延**）<br>・`12:17Z` / `18:17Z` 予定 → **ドロップ（2枠欠損）**<br>・Run `#48460781998`: `00:17Z` 予定 → `02:58:48Z` 発火（**2時間41分遅延**） |
| **12/10 13:54 〜 12/11 11:45 JST** | `update-feed.yml`<br>`- cron: '23 11,23 * * *'`（カンマ記法・再登録未実施） | 2枠 | **0枠発火**（0%） | ・`12/10 20:23 JST`・`12/11 08:23 JST` とも未発火<br>・API の `updated_at` が `12/09 08:00` のまま凍結していた<br>（※同時間帯に他リポジトリ `yamadashy/tech-blog-rss-feed` を API 確認したところ、毎時 14秒〜5分12秒遅延・欠損0で正常稼働しており GitHub 全体障害ではないことを確認） |
| **12/11 11:45 〜 23:01 JST（Step 1）** | `update-feed.yml`<br>`- cron: '23 2,5,8,11,14,17,20,23 * * *'`<br>＋ CLI で `disable → enable` 再登録済み<br>＋ `keepalive.yml` を一時 `disable` | 3枠 | **0枠発火**（0%） | ・`14:23 JST`（8時間半超経過）・`17:23 JST`（5時間半超経過）・`20:23 JST`（2時間半超経過）のすべてが未発火<br>・カンマ記法移行後は通算 **0/5 発火** |

---

## 3. 切り分けで確定した事実（除外できた要因 vs 残る仮説）

### 除外できた要因
1. **Git コミット作成者（Author）の GitHub アカウント紐付け切れではない**
   - `gh api repos/omega-takai/frontier-ai-rss/commits/6d83bb7` 等で `author.login == "omega-takai"` と正しく紐付いていることを確認済み。
2. **デフォルトブランチ未配置・ワークフロー無効化ではない**
   - `main` ブランチに配置されており、`actions/workflows` API 上でも `state: "active"` であることを確認済み。
3. **仮説A（`disable → enable` 再登録漏れ単独）は主因ではない**
   - `12/11 11:45:57 JST`（および `14:26:45 JST`）に `gh workflow disable → enable` を実行し、`updated_at` が当日へ更新された後も 3枠連続（最大 8時間半超）発火しなかった。
4. **仮説B（数時間規模のキュー遅延のみ）ではない**
   - 旧設定 `'17 */6 * * *'` では最長 5時間01分遅延で発火していたが、14:23 枠は 8時間半以上経過してもキューに現れなかった。

### 残る原因候補（Step 2 で切り分け中）
- **仮説 C-1（最有力）：カンマ区切り `cron` 記法（`11,23` / `2,5,8,...`）のパース不発・相性**
  - `'17 */6 * * *'`（カンマなし）では 2回発火していたのに対し、カンマ区切り記法に変えた直後から 5枠連続で発火ゼロになっている。
- **仮説 C-2：`update-feed.yml`（Workflow ID `446165326`）自体の内部スケジューラ不整合（スタック）**
  - 何らかの理由で既存の Workflow ID の cron フック登録が壊れており、リネームして新規 Workflow ID を採番しない限り復旧しないケース。
- **仮説 C-3（予備）：SHA-256 Git リポジトリ（`object_format: sha256`）特有のプラットフォーム挙動**
  - 本リポジトリは GitHub の SHA-256 形式で作成されており、`actions/checkout@v4` 等と同様に `on: schedule` 側にも未成熟なエッジケースが存在する可能性。

---

## 4. Step 2（案A）の検証設定と判定フロー

現在は「カンマ記法（C-1）」と「Workflow ID スタック（C-2）」を正確に分離するため、**ワークフローファイル名（Workflow ID `446165326`）を変えずに**、12時間おきの単一値 cron を2行へ分割しています（`keepalive.yml` は検証完了まで `disabled_manually` のまま維持）。

```yaml
on:
  schedule:
    - cron: '23 11 * * *' # 20:23 JST (11:23 UTC)
    - cron: '23 23 * * *' # 08:23 JST (23:23 UTC)
```

また、別 Workflow ID（`446203104`）・単一値 cron（`'37 0 * * 6'`）である [`external-test.yml`](../.github/workflows/external-test.yml) が **毎週土曜 `09:37 JST`** に設定されているため、翌朝に2系統を同時に観測できます。

```mermaid
flowchart TD
    NEXT["次の観測枠 (12/12 土)<br/>08:23 JST: update-feed.yml (ID 446165326)<br/>09:37 JST: external-test.yml (ID 446203104)"] --> Q1{"update-feed.yml が<br/>event: schedule で発火?"}

    Q1 -->|"Yes"| SOLVED_C1["原因確定: C-1 (カンマ記法不発)<br/>→ 単一値2行のまま12時間運用で解決"]
    Q1 -->|"No"| Q2{"external-test.yml は<br/>event: schedule で発火?"}

    Q2 -->|"Yes"| SOLVED_C2["原因確定: C-2 (Workflow ID スタック)<br/>→ ワークフローファイルをリネームして新ID採番"]
    Q2 -->|"No"| NEXT_C3["原因候補: C-3 (リポジトリ単位の schedule 制約)<br/>→ テスト用最小新規ワークフロー等で確認 / Watchdog 検討"]
```

### 確認コマンド（次回観測時）

```bash
gh api "repos/omega-takai/frontier-ai-rss/actions/runs?event=schedule&per_page=20" \
  --jq '.workflow_runs[] | {id, name, path, created_at, conclusion}'
```
