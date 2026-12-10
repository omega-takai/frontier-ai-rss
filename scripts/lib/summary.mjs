import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { shortLabLabel } from './render-feeds.mjs';
import { sanitizePlainText } from './text.mjs';

/**
 * Parse a JSON Feed 1.1 string and extract item IDs/URLs plus oldest item timestamp.
 */
export function parseBaselineJsonFeed(rawJson) {
  if (!rawJson || typeof rawJson !== 'string') return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || !Array.isArray(parsed.items)) return null;

    const keys = [];
    let oldestTimestampMs = Infinity;

    for (const entry of parsed.items) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.id === 'string' && entry.id.trim()) {
        keys.push(entry.id.trim());
      }
      if (typeof entry.url === 'string' && entry.url.trim()) {
        keys.push(entry.url.trim());
      }
      const rawDate = entry.date_modified || entry.date_published;
      if (typeof rawDate === 'string') {
        const ts = Date.parse(rawDate);
        if (Number.isFinite(ts) && ts < oldestTimestampMs) {
          oldestTimestampMs = ts;
        }
      }
    }

    return {
      count: parsed.items.length,
      oldestTimestampMs: Number.isFinite(oldestTimestampMs) ? oldestTimestampMs : null,
      keys,
    };
  } catch {
    return null;
  }
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readLocalBaselineDir(dirPath, labs) {
  const combinedPath = join(dirPath, 'feed.json');
  const combinedRaw = (await fileExists(combinedPath)) ? await readFile(combinedPath, 'utf8').catch(() => null) : null;
  const combinedParsed = parseBaselineJsonFeed(combinedRaw);

  const labEntries = await Promise.all(
    labs.map(async (lab) => {
      const p = join(dirPath, 'feeds', `${lab.id}.json`);
      const raw = (await fileExists(p)) ? await readFile(p, 'utf8').catch(() => null) : null;
      return [lab.id, parseBaselineJsonFeed(raw)];
    })
  );

  return assembleBaseline(combinedParsed, labEntries, 'local');
}

async function fetchRemoteText(url, fetchImpl) {
  try {
    const sep = url.includes('?') ? '&' : '?';
    const bustUrl = `${url}${sep}ts=${Date.now()}`;
    const res = await fetchImpl(bustUrl, {
      headers: {
        Accept: 'application/feed+json, application/json;q=0.9, */*;q=0.1',
        'Cache-Control': 'no-cache',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchRemoteBaseline(siteUrl, labs, fetchImpl) {
  const base = siteUrl.replace(/\/$/, '');
  const [combinedRaw, ...labRaws] = await Promise.all([
    fetchRemoteText(`${base}/feed.json`, fetchImpl),
    ...labs.map((lab) => fetchRemoteText(`${base}/feeds/${lab.id}.json`, fetchImpl)),
  ]);

  const combinedParsed = parseBaselineJsonFeed(combinedRaw);
  const labEntries = labs.map((lab, idx) => [lab.id, parseBaselineJsonFeed(labRaws[idx])]);

  return assembleBaseline(combinedParsed, labEntries, 'remote');
}

function assembleBaseline(combinedParsed, labEntries, source) {
  const knownKeys = new Set();
  const perLab = new Map();
  let loadedFeeds = 0;

  if (combinedParsed) {
    loadedFeeds++;
    for (const k of combinedParsed.keys) knownKeys.add(k);
  }

  for (const [labId, parsed] of labEntries) {
    if (!parsed) continue;
    loadedFeeds++;
    perLab.set(labId, {
      count: parsed.count,
      oldestTimestampMs: parsed.oldestTimestampMs,
    });
    for (const k of parsed.keys) knownKeys.add(k);
  }

  if (loadedFeeds === 0 || knownKeys.size === 0) {
    return { hasBaseline: false, source: 'none', knownKeys, perLab };
  }

  return { hasBaseline: true, source, knownKeys, perLab };
}

/**
 * Load previously published feed items (from an explicit local dir, existing local output dir,
 * or the currently live GitHub Pages JSON Feeds) before overwriting outputs.
 */
export async function loadPreviousBaseline({
  siteUrl,
  labs,
  prevDir = null,
  outDir = null,
  skipRemote = false,
  fetchImpl = fetch,
} = {}) {
  if (prevDir) {
    return readLocalBaselineDir(prevDir, labs);
  }

  if (!process.env.GITHUB_ACTIONS && outDir && (await fileExists(join(outDir, 'feed.json')))) {
    const localBaseline = await readLocalBaselineDir(outDir, labs);
    if (localBaseline.hasBaseline) return localBaseline;
  }

  if (!skipRemote && siteUrl) {
    return fetchRemoteBaseline(siteUrl, labs, fetchImpl);
  }

  return { hasBaseline: false, source: 'none', knownKeys: new Set(), perLab: new Map() };
}

/**
 * Compare current per-lab items against the previous baseline to detect newly added articles.
 * Guards against false positives where an old post shifts into slot #30 at the bottom of a full feed.
 */
export function detectNewItems({ labs, labItemsMap, baseline, maxItemsPerLab = 30 }) {
  const newItemsByLab = new Map();
  if (!baseline || !baseline.hasBaseline) {
    for (const lab of labs) newItemsByLab.set(lab.id, []);
    return { hasBaseline: false, allNewItems: [], newItemsByLab };
  }

  const allById = new Map();

  for (const lab of labs) {
    const items = labItemsMap.get(lab.id) || [];
    const prevLab = baseline.perLab.get(lab.id);
    const labNew = [];

    for (const item of items) {
      if (baseline.knownKeys.has(item.id) || baseline.knownKeys.has(item.url)) {
        continue;
      }
      // Guard: if previous per-lab feed was already full and this item is older than or equal to
      // the oldest item in that previous feed, it slid in at the bottom rather than being newly published.
      if (
        prevLab &&
        prevLab.count >= maxItemsPerLab &&
        Number.isFinite(prevLab.oldestTimestampMs) &&
        item.publishedAt.getTime() <= prevLab.oldestTimestampMs
      ) {
        continue;
      }

      labNew.push(item);
      if (!allById.has(item.id)) {
        allById.set(item.id, item);
      }
    }

    newItemsByLab.set(lab.id, labNew);
  }

  const allNewItems = [...allById.values()].sort((a, b) => {
    const diff = b.publishedAt.getTime() - a.publishedAt.getTime();
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  return { hasBaseline: true, allNewItems, newItemsByLab };
}

/**
 * Build concise GitHub Actions Job Summary Markdown ($GITHUB_STEP_SUMMARY).
 */
export function buildStepSummaryMarkdown({
  siteUrl,
  labs,
  labItemsMap,
  labSourceStatsMap = new Map(),
  combinedItems,
  latestDate,
  diffResult,
  sourceWarnings = [],
}) {
  const base = (siteUrl || '').replace(/\/$/, '');
  const lines = [];

  if (!diffResult || !diffResult.hasBaseline) {
    lines.push(`## 📦 フィード生成完了（統合 ${combinedItems.length} 件）`);
    lines.push('');
    lines.push('比較対象となる前回配信フィードが見つからなかったため、新着記事の差分判定は次回実行時から表示されます。');
  } else if (diffResult.allNewItems.length > 0) {
    lines.push(`## 🆕 新着記事あり（+${diffResult.allNewItems.length}件）`);
    lines.push('');
    for (const item of diffResult.allNewItems) {
      const labBadge = escapeMdText(shortLabLabel(item.labId, item.labName));
      const title = escapeMdLinkText(sanitizePlainText(item.title));
      const url = escapeMdUrl(item.url);
      const ymd = formatYmd(item.publishedAt);
      lines.push(`- **[${labBadge}]** [${title}](${url}) (\`${ymd}\`)`);
    }
  } else {
    lines.push('## ✅ 新着記事なし（前回から変更なし）');
    lines.push('');
    lines.push('前回配信時から新しい記事の追加はありませんでした。');
  }

  lines.push('');
  lines.push('### ラボ別収集サマリー');
  lines.push('');
  lines.push('| AIラボ | 配信件数 | 新着 | 最新記事日 | 収集ステータス |');
  lines.push('| :--- | ---: | ---: | :--- | :--- |');

  for (const lab of labs) {
    const items = labItemsMap.get(lab.id) || [];
    const newCount = diffResult?.hasBaseline ? (diffResult.newItemsByLab.get(lab.id) || []).length : null;
    const newCell = newCount === null ? '—' : newCount > 0 ? `**+${newCount}**` : '0';
    const latestCell = items.length > 0 ? `\`${formatYmd(items[0].publishedAt)}\`` : '—';
    const stats = labSourceStatsMap.get(lab.id);
    const statusCell = formatLabStatus(stats, lab.sources?.length || 0);

    lines.push(`| **${escapeMdTableCell(lab.name)}** | ${items.length}件 | ${newCell} | ${latestCell} | ${statusCell} |`);
  }

  lines.push('');
  const latestOverall = latestDate ? `\`${formatYmd(latestDate)}\`` : '—';
  lines.push(
    `> **統合フィード**: ${combinedItems.length}件（最新記事: ${latestOverall}）` +
      (base ? ` ｜ **公開ページ**: ${base}/` : '')
  );

  if (sourceWarnings.length > 0) {
    lines.push('');
    lines.push(`<details><summary>ソース警告・フォールバック詳細 (${sourceWarnings.length}件)</summary>`);
    lines.push('');
    for (const w of sourceWarnings) {
      lines.push(`- ${escapeMdText(sanitizePlainText(w))}`);
    }
    lines.push('');
    lines.push('</details>');
  }

  lines.push('');
  return lines.join('\n');
}

function formatLabStatus(stats, fallbackTotal) {
  if (!stats) {
    return `✅ 正常 (${fallbackTotal}/${fallbackTotal})`;
  }
  const { ok = 0, total = fallbackTotal, fallback = 0, failed = 0, skipped = 0 } = stats;
  if (failed > 0) {
    return `⚠️ 一部失敗 (${ok}/${total})`;
  }
  if (fallback > 0) {
    return `🔄 フォールバック復旧 (${ok}/${total})`;
  }
  if (skipped > 0) {
    return `↷ 一部スキップ (${ok}/${total})`;
  }
  return `✅ 正常 (${ok}/${total})`;
}

function formatYmd(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
  return date.toISOString().slice(0, 10);
}

function escapeMdLinkText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeMdTableCell(str) {
  return sanitizePlainText(String(str || '')).replace(/\|/g, '\\|');
}

function escapeMdText(str) {
  return String(str || '').replace(/[<>]/g, (ch) => (ch === '<' ? '&lt;' : '&gt;'));
}

function escapeMdUrl(url) {
  return String(url || '')
    .trim()
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}
