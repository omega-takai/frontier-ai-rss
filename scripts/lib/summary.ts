import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { shortLabLabel } from './render-feeds.ts';
import { sanitizePlainText } from './text.ts';
import type {
  BaselineInfo,
  DiffResult,
  FeedItem,
  LabBaselineStats,
  LabSourceStats,
  TranslationStats,
} from './types.ts';

export interface ParsedBaselineFeed {
  count: number;
  oldestTimestampMs: number | null;
  keys: string[];
}

export interface SummaryLabInfo {
  id: string;
  name: string;
  sources?: unknown[];
}

export interface FetchLikeResponse {
  ok: boolean;
  status?: number;
  text(): Promise<string>;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<FetchLikeResponse>;

/**
 * Parse a JSON Feed 1.1 string and extract item IDs/URLs plus oldest item timestamp.
 */
export function parseBaselineJsonFeed(rawJson: string | null | undefined): ParsedBaselineFeed | null {
  if (!rawJson || typeof rawJson !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') return null;
    const items = (parsed as { items?: unknown }).items;
    if (!Array.isArray(items)) return null;

    const keys: string[] = [];
    let oldestTimestampMs = Infinity;

    for (const entry of items) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      if (typeof e.id === 'string' && e.id.trim()) {
        keys.push(e.id.trim());
      }
      if (typeof e.url === 'string' && e.url.trim()) {
        keys.push(e.url.trim());
      }
      const rawDate = typeof e.date_modified === 'string' ? e.date_modified : e.date_published;
      if (typeof rawDate === 'string') {
        const ts = Date.parse(rawDate);
        if (Number.isFinite(ts) && ts < oldestTimestampMs) {
          oldestTimestampMs = ts;
        }
      }
    }

    return {
      count: items.length,
      oldestTimestampMs: Number.isFinite(oldestTimestampMs) ? oldestTimestampMs : null,
      keys,
    };
  } catch {
    return null;
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readLocalBaselineDir(dirPath: string, labs: SummaryLabInfo[]): Promise<BaselineInfo> {
  const combinedPath = join(dirPath, 'feed.json');
  const combinedRaw = (await fileExists(combinedPath))
    ? await readFile(combinedPath, 'utf8').catch(() => null)
    : null;
  const combinedParsed = parseBaselineJsonFeed(combinedRaw);

  const labEntries: [string, ParsedBaselineFeed | null][] = await Promise.all(
    labs.map(async (lab): Promise<[string, ParsedBaselineFeed | null]> => {
      const p = join(dirPath, 'feeds', `${lab.id}.json`);
      const raw = (await fileExists(p)) ? await readFile(p, 'utf8').catch(() => null) : null;
      return [lab.id, parseBaselineJsonFeed(raw)];
    })
  );

  return assembleBaseline(combinedParsed, labEntries, 'local');
}

async function fetchRemoteText(url: string, fetchImpl: FetchLike): Promise<string | null> {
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

async function fetchRemoteBaseline(
  siteUrl: string,
  labs: SummaryLabInfo[],
  fetchImpl: FetchLike
): Promise<BaselineInfo> {
  const base = siteUrl.replace(/\/$/, '');
  const [combinedRaw, ...labRaws] = await Promise.all([
    fetchRemoteText(`${base}/feed.json`, fetchImpl),
    ...labs.map((lab) => fetchRemoteText(`${base}/feeds/${lab.id}.json`, fetchImpl)),
  ]);

  const combinedParsed = parseBaselineJsonFeed(combinedRaw);
  const labEntries: [string, ParsedBaselineFeed | null][] = labs.map((lab, idx) => [
    lab.id,
    parseBaselineJsonFeed(labRaws[idx]),
  ]);

  return assembleBaseline(combinedParsed, labEntries, 'remote');
}

function assembleBaseline(
  combinedParsed: ParsedBaselineFeed | null,
  labEntries: [string, ParsedBaselineFeed | null][],
  source: 'local' | 'remote'
): BaselineInfo {
  const knownKeys = new Set<string>();
  const perLab = new Map<string, LabBaselineStats>();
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

export interface LoadPreviousBaselineOptions {
  siteUrl?: string;
  labs: SummaryLabInfo[];
  prevDir?: string | null;
  outDir?: string | null;
  skipRemote?: boolean;
  fetchImpl?: FetchLike;
}

export async function restoreLabItemsFromBaseline(
  lab: { id: string; name: string; homepage?: string },
  {
    siteUrl,
    prevDir = null,
    outDir = null,
    skipRemote = false,
    fetchImpl = fetch,
  }: {
    siteUrl?: string;
    prevDir?: string | null;
    outDir?: string | null;
    skipRemote?: boolean;
    fetchImpl?: FetchLike;
  } = {}
): Promise<FeedItem[]> {
  const localDir = prevDir || (!process.env.GITHUB_ACTIONS && outDir ? outDir : null);
  let enRaw: string | null = null;
  let jaRaw: string | null = null;

  if (localDir) {
    const enPath = join(localDir, 'feeds', `${lab.id}.json`);
    const jaPath = join(localDir, 'feeds', `${lab.id}.ja.json`);
    if (await fileExists(enPath)) {
      enRaw = await readFile(enPath, 'utf8').catch(() => null);
    }
    if (await fileExists(jaPath)) {
      jaRaw = await readFile(jaPath, 'utf8').catch(() => null);
    }
  }

  if (!enRaw && !skipRemote && siteUrl) {
    const base = siteUrl.replace(/\/$/, '');
    [enRaw, jaRaw] = await Promise.all([
      fetchRemoteText(`${base}/feeds/${lab.id}.json`, fetchImpl),
      fetchRemoteText(`${base}/feeds/${lab.id}.ja.json`, fetchImpl),
    ]);
  }

  if (!enRaw) return [];

  try {
    const enParsed = JSON.parse(enRaw) as { items?: Array<Record<string, unknown>> };
    if (!Array.isArray(enParsed.items)) return [];

    const jaById = new Map<string, { titleJa?: string; summaryJa?: string }>();
    if (jaRaw) {
      try {
        const jaParsed = JSON.parse(jaRaw) as { items?: Array<Record<string, unknown>> };
        for (const ji of jaParsed.items || []) {
          const jid = typeof ji.id === 'string' ? ji.id.trim() : '';
          if (!jid) continue;
          jaById.set(jid, {
            titleJa: typeof ji.title === 'string' ? sanitizePlainText(ji.title) : undefined,
            summaryJa: typeof ji.summary === 'string' ? sanitizePlainText(ji.summary) : undefined,
          });
        }
      } catch {
        // Ignore malformed Japanese baseline
      }
    }

    const restored: FeedItem[] = [];
    for (const entry of enParsed.items) {
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      const url = typeof entry.url === 'string' ? entry.url.trim() : id;
      const title = typeof entry.title === 'string' ? sanitizePlainText(entry.title) : '';
      const summary = typeof entry.summary === 'string' ? sanitizePlainText(entry.summary) : title;
      const rawDate = typeof entry.date_published === 'string' ? entry.date_published : entry.date_modified;
      const parsedDateMs = typeof rawDate === 'string' ? Date.parse(rawDate) : NaN;
      if (!id || !/^https?:\/\//i.test(url) || !title || !Number.isFinite(parsedDateMs)) continue;

      const ja = jaById.get(id);
      restored.push({
        id,
        url,
        title,
        summary,
        ...(ja?.titleJa && ja.titleJa !== title ? { titleJa: ja.titleJa } : {}),
        ...(ja?.summaryJa && ja.summaryJa !== summary ? { summaryJa: ja.summaryJa } : {}),
        publishedAt: new Date(parsedDateMs),
        categories: Array.isArray(entry.tags)
          ? entry.tags.filter((t): t is string => typeof t === 'string')
          : [],
        image: typeof entry.image === 'string' ? entry.image : null,
        labId: lab.id,
        labName: lab.name,
        labHomepage: lab.homepage,
      });
    }
    return restored;
  } catch {
    return [];
  }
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
}: LoadPreviousBaselineOptions): Promise<BaselineInfo> {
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

export interface DetectNewItemsOptions {
  labs: SummaryLabInfo[];
  labItemsMap: Map<string, FeedItem[]>;
  baseline: BaselineInfo | null | undefined;
  maxItemsPerLab?: number;
}

/**
 * Compare current per-lab items against the previous baseline to detect newly added articles.
 * Guards against false positives where an old post shifts into slot #30 at the bottom of a full feed.
 */
export function detectNewItems({
  labs,
  labItemsMap,
  baseline,
  maxItemsPerLab = 30,
}: DetectNewItemsOptions): DiffResult {
  const newItemsByLab = new Map<string, FeedItem[]>();
  if (!baseline || !baseline.hasBaseline) {
    for (const lab of labs) newItemsByLab.set(lab.id, []);
    return { hasBaseline: false, allNewItems: [], newItemsByLab };
  }

  const allById = new Map<string, FeedItem>();

  for (const lab of labs) {
    const items = labItemsMap.get(lab.id) || [];
    const prevLab = baseline.perLab.get(lab.id);
    const labNew: FeedItem[] = [];

    for (const item of items) {
      if (baseline.knownKeys.has(item.id) || baseline.knownKeys.has(item.url)) {
        continue;
      }
      // Guard: if previous per-lab feed was already full and this item is older than or equal to
      // the oldest item in that previous feed, it slid in at the bottom rather than being newly published.
      if (
        prevLab &&
        prevLab.count >= maxItemsPerLab &&
        prevLab.oldestTimestampMs !== null &&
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

export interface BuildStepSummaryParams {
  siteUrl?: string;
  labs: SummaryLabInfo[];
  labItemsMap: Map<string, FeedItem[]>;
  labSourceStatsMap?: Map<string, LabSourceStats>;
  combinedItems: FeedItem[];
  latestDate?: Date;
  diffResult?: DiffResult | null;
  sourceWarnings?: string[];
  translationStats?: TranslationStats | null;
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
  translationStats = null,
}: BuildStepSummaryParams): string {
  const base = (siteUrl || '').replace(/\/$/, '');
  const lines: string[] = [];

  if (!diffResult || !diffResult.hasBaseline) {
    lines.push(`## 📦 フィード生成完了（統合 ${combinedItems.length} 件）`);
    lines.push('');
    lines.push('比較対象となる前回配信フィードが見つからなかったため、新着記事の差分判定は次回実行時から表示されます。');
  } else if (diffResult.allNewItems.length > 0) {
    lines.push(`## 🆕 新着記事あり（+${diffResult.allNewItems.length}件）`);
    lines.push('');
    for (const item of diffResult.allNewItems) {
      const labBadge = escapeMdText(shortLabLabel(item.labId, item.labName));
      const titleText =
        item.titleJa && item.titleJa !== item.title ? `${item.titleJa} (${item.title})` : item.title;
      const title = escapeMdLinkText(sanitizePlainText(titleText));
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

  if (translationStats) {
    const modelLabel = escapeMdText(translationStats.model);
    if (!translationStats.enabled) {
      lines.push(
        `> **日本語翻訳**: キャッシュ利用 ${translationStats.cacheHits}件（\`GEMINI_API_KEY\` 未設定のため未翻訳分は英語フォールバック）`
      );
    } else {
      lines.push(
        `> **日本語翻訳 (\`${modelLabel}\`)**: 新規翻訳 ${translationStats.translatedCount}件 / キャッシュ ${translationStats.cacheHits}件` +
          (translationStats.errorCount > 0 ? ` / 失敗バッチ（英語フォールバック） ${translationStats.errorCount}件` : '')
      );
    }
  }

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

function formatLabStatus(stats: LabSourceStats | undefined, fallbackTotal: number): string {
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

function formatYmd(date: Date | undefined): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
  return date.toISOString().slice(0, 10);
}

function escapeMdLinkText(str: string): string {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeMdTableCell(str: string): string {
  return sanitizePlainText(String(str || '')).replace(/\|/g, '\\|');
}

function escapeMdText(str: string): string {
  return String(str || '').replace(/[<>]/g, (ch) => (ch === '<' ? '&lt;' : '&gt;'));
}

function escapeMdUrl(url: string): string {
  return String(url || '')
    .trim()
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}
