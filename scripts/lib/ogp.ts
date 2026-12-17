import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import * as cheerio from 'cheerio';
import { cleanExcerpt, normalizeUrl, parseDateSafe } from './parsers.ts';
import type { FeedItem, OgpCacheMap, OgpData, OgpEnrichStats } from './types.ts';

const OGP_USER_AGENT =
  'facebookexternalhit/1.1; FrontierAI-RSS-Generator/1.0 (+https://github.com/omega-takai/frontier-ai-rss)';

const HIT_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days for found OGP
const MISS_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours for missing/error OGP

/**
 * Strip URL hash fragment so anchor-based release notes share a single OGP fetch & cache entry.
 */
export function canonicalOgpPageUrl(rawUrl: string): string {
  const u = new URL(rawUrl);
  u.hash = '';
  return u.toString();
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DATE_ENRICH_DRIFT_MS = 3 * DAY_MS;

function isUtcMidnight(date: Date): boolean {
  return (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  );
}

function isPreciseTimestampString(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/T\d{2}:\d{2}/.test(trimmed)) return false;
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) return false;
  const d = parseDateSafe(trimmed);
  return Boolean(d && !isUtcMidnight(d));
}

function collectJsonLdDates(node: unknown, pubList: string[], modList: string[]): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdDates(item, pubList, modList);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (typeof obj.datePublished === 'string') pubList.push(obj.datePublished);
  if (typeof obj.dateModified === 'string') modList.push(obj.dateModified);
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      collectJsonLdDates(val, pubList, modList);
    }
  }
}

function extractPublishedAtFromHtml($: cheerio.CheerioAPI): string | null {
  const pubCandidates: string[] = [];
  const modCandidates: string[] = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html() || $(el).text();
    if (!raw?.trim()) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      collectJsonLdDates(parsed, pubCandidates, modCandidates);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  const metaPubSelectors = [
    'meta[property="article:published_time"]',
    'meta[name="published_time"]',
    'meta[property="og:article:published_time"]',
    'meta[name="pubdate"]',
    'meta[name="publishdate"]',
  ];
  for (const sel of metaPubSelectors) {
    const content = $(sel).attr('content');
    if (content) pubCandidates.push(content);
  }

  const metaModSelectors = [
    'meta[property="article:modified_time"]',
    'meta[name="modified_time"]',
  ];
  for (const sel of metaModSelectors) {
    const content = $(sel).attr('content');
    if (content) modCandidates.push(content);
  }

  for (const raw of pubCandidates) {
    if (isPreciseTimestampString(raw)) {
      const d = parseDateSafe(raw);
      if (d) return d.toISOString();
    }
  }

  const baselinePubDates = pubCandidates
    .map((raw) => parseDateSafe(raw))
    .filter((d): d is Date => Boolean(d));
  if (baselinePubDates.length > 0) {
    for (const rawMod of modCandidates) {
      if (!isPreciseTimestampString(rawMod)) continue;
      const modDate = parseDateSafe(rawMod);
      if (!modDate) continue;
      if (baselinePubDates.some((pub) => Math.abs(modDate.getTime() - pub.getTime()) <= DAY_MS)) {
        return modDate.toISOString();
      }
    }
  }

  let timeFallback: string | null = null;
  $('time[datetime]').each((_, el) => {
    if (timeFallback) return;
    const dt = $(el).attr('datetime');
    if (dt && isPreciseTimestampString(dt)) {
      const d = parseDateSafe(dt);
      if (d) timeFallback = d.toISOString();
    }
  });

  return timeFallback;
}

/**
 * Extract `og:image` / `twitter:image`, `og:description`, and precise `publishedAt`
 * from an HTML document's JSON-LD / meta tags.
 */
export function extractOgpFromHtml(html: string, pageUrl: string): OgpData {
  if (!html) return { image: null, description: null, publishedAt: null };
  const $ = cheerio.load(html);

  const rawImage =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[property="og:image:secure_url"]').attr('content') ||
    $('meta[property="og:image:url"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    $('meta[name="twitter:image:src"]').attr('content') ||
    null;

  const rawDesc =
    $('meta[property="og:description"]').attr('content') ||
    $('meta[name="twitter:description"]').attr('content') ||
    $('meta[name="description"]').attr('content') ||
    null;

  const image = rawImage ? normalizeUrl(rawImage, pageUrl) : null;
  const validImage = image && /^https?:\/\//i.test(image) ? image : null;
  const description = rawDesc ? cleanExcerpt(rawDesc, '') || null : null;
  const publishedAt = extractPublishedAtFromHtml($);

  return { image: validImage, description, publishedAt };
}

/**
 * Returns true if the item is eligible for OGP/JSON-LD publishedAt precision enrichment
 * (single-article URL without hash fragment, and either midnight-UTC fallback or future date).
 */
export function shouldEnrichPublishedAt(item: FeedItem, nowMs = Date.now()): boolean {
  try {
    if (new URL(item.url).hash) return false;
  } catch {
    return false;
  }
  return isUtcMidnight(item.publishedAt) || item.publishedAt.getTime() > nowMs;
}

/**
 * Enrich `item.publishedAt` with a precise timestamp extracted from JSON-LD / meta tags
 * when eligible and within a 3-day window of the feed-listed date (never into the future).
 */
export function applyOgpPublishedAt(
  item: FeedItem,
  ogpPublishedAtIso: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!ogpPublishedAtIso || !shouldEnrichPublishedAt(item, nowMs)) return false;
  const parsed = parseDateSafe(ogpPublishedAtIso);
  if (!parsed) return false;
  const parsedMs = parsed.getTime();
  if (parsedMs > nowMs) return false;
  if (Math.abs(parsedMs - item.publishedAt.getTime()) > MAX_DATE_ENRICH_DRIFT_MS) return false;
  if (parsedMs === item.publishedAt.getTime()) return false;
  item.publishedAt = parsed;
  return true;
}

export interface PruneOgpOptions {
  maxAgeDays?: number;
  nowMs?: number;
}

/**
 * Prune OGP cache entries older than `maxAgeDays` (prevents unbounded GitHub Actions cache growth).
 */
export function pruneOgpCacheEntries(
  entries: OgpCacheMap | null | undefined,
  { maxAgeDays = 30, nowMs = Date.now() }: PruneOgpOptions = {}
): { entries: OgpCacheMap; prunedCount: number } {
  const cutoff = nowMs - maxAgeDays * 24 * 60 * 60 * 1000;
  const next: OgpCacheMap = {};
  let prunedCount = 0;

  for (const [key, val] of Object.entries(entries || {})) {
    if (!val || typeof val.fetchedAt !== 'number' || val.fetchedAt < cutoff) {
      prunedCount += 1;
      continue;
    }
    next[key] = val;
  }

  return { entries: next, prunedCount };
}

async function loadCache(
  cacheFile: string,
  { maxAgeDays = 30, nowMs = Date.now() }: PruneOgpOptions = {}
): Promise<{ entries: OgpCacheMap; prunedCount: number }> {
  try {
    const raw = await readFile(cacheFile, 'utf8');
    const parsed = JSON.parse(raw) as { entries?: OgpCacheMap };
    return pruneOgpCacheEntries(parsed.entries || {}, { maxAgeDays, nowMs });
  } catch {
    return { entries: {}, prunedCount: 0 };
  }
}

async function saveCache(cacheFile: string, entries: OgpCacheMap): Promise<void> {
  await mkdir(dirname(cacheFile), { recursive: true });
  const sortedKeys = Object.keys(entries).sort();
  const ordered: OgpCacheMap = {};
  for (const k of sortedKeys) {
    ordered[k] = entries[k];
  }
  await writeFile(cacheFile, JSON.stringify({ version: 1, entries: ordered }, null, 2), 'utf8');
}

export async function fetchPageOgp(
  pageUrl: string,
  { timeoutMs = 8000 }: { timeoutMs?: number } = {}
): Promise<OgpData> {
  const response = await fetch(pageUrl, {
    headers: {
      'User-Agent': OGP_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('html') && !contentType.includes('xml')) {
    return { image: null, description: null };
  }

  const html = await response.text();
  return extractOgpFromHtml(html, response.url || pageUrl);
}

export interface EnrichOgpOptions {
  cacheFile?: string | null;
  concurrency?: number;
  maxAgeDays?: number;
  timeoutMs?: number;
}

/**
 * Enrich filtered feed items with OGP thumbnail images (and missing descriptions)
 * using a persistent file cache + bounded concurrency pool.
 */
export async function enrichItemsWithOgp(
  items: FeedItem[],
  { cacheFile = null, concurrency = 6, maxAgeDays = 30, timeoutMs = 8000 }: EnrichOgpOptions = {}
): Promise<OgpEnrichStats> {
  const nowMs = Date.now();
  const { entries: cacheEntries, prunedCount } = cacheFile
    ? await loadCache(cacheFile, { maxAgeDays, nowMs })
    : { entries: {} as OgpCacheMap, prunedCount: 0 };

  // Identify unique canonical page URLs that still need OGP lookup
  const targets = new Set<string>();
  for (const item of items) {
    const needsImageOrSummary = !item.image || Boolean(item.needsSummaryEnrichment);
    const needsDate = shouldEnrichPublishedAt(item, nowMs);
    if (!needsImageOrSummary && !needsDate) continue;
    let pageUrl: string;
    try {
      pageUrl = canonicalOgpPageUrl(item.url);
    } catch {
      continue;
    }
    const cached = cacheEntries[pageUrl];
    if (cached && typeof cached.fetchedAt === 'number') {
      const ttl = cached.image ? HIT_TTL_MS : MISS_TTL_MS;
      const missingCachedDate = needsDate && cached.publishedAt === undefined;
      if (!missingCachedDate && nowMs - cached.fetchedAt < ttl) {
        continue;
      }
    }
    targets.add(pageUrl);
  }

  const targetList = [...targets];
  let fetchedCount = 0;
  let errorCount = 0;

  // Bounded concurrency worker pool
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, targetList.length) }, async () => {
    while (cursor < targetList.length) {
      const pageUrl = targetList[cursor++];
      try {
        const ogp = await fetchPageOgp(pageUrl, { timeoutMs });
        cacheEntries[pageUrl] = {
          image: ogp.image,
          description: ogp.description,
          publishedAt: ogp.publishedAt ?? null,
          fetchedAt: Date.now(),
        };
        fetchedCount += 1;
      } catch {
        errorCount += 1;
        // Preserve previous cached image/date if a transient error occurred, otherwise record miss
        if (!cacheEntries[pageUrl]?.image) {
          cacheEntries[pageUrl] = {
            image: null,
            description: null,
            publishedAt: cacheEntries[pageUrl]?.publishedAt ?? null,
            fetchedAt: Date.now(),
          };
        }
      }
    }
  });

  await Promise.all(workers);

  // Apply cached/fetched OGP data to items
  let enrichedImages = 0;
  let enrichedSummaries = 0;
  let enrichedDates = 0;
  for (const item of items) {
    let pageUrl: string;
    try {
      pageUrl = canonicalOgpPageUrl(item.url);
    } catch {
      continue;
    }
    const ogp = cacheEntries[pageUrl];
    if (!ogp) continue;

    if (!item.image && ogp.image) {
      item.image = ogp.image;
      enrichedImages += 1;
    }
    if (item.needsSummaryEnrichment && ogp.description) {
      item.summary = ogp.description;
      item.needsSummaryEnrichment = false;
      enrichedSummaries += 1;
    }
    if (applyOgpPublishedAt(item, ogp.publishedAt, nowMs)) {
      enrichedDates += 1;
    }
  }

  if (cacheFile) {
    await saveCache(cacheFile, cacheEntries);
  }

  return {
    cacheHits: items.length - targetList.length,
    fetchedPages: fetchedCount,
    fetchErrors: errorCount,
    prunedEntries: prunedCount,
    enrichedImages,
    enrichedSummaries,
    enrichedDates,
  };
}
