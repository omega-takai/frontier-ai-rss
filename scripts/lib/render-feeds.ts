import { Feed } from 'feed';
import { escapeHtmlText, escapeXmlAttr, sanitizePlainText } from './text.ts';
import type { FeedItem, LabConfig } from './types.ts';

const EPOCH_FALLBACK = new Date('2026-01-01T00:00:00Z');
const CROSSPOST_DEDUPE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

function normalizeDedupeTitle(title: string): string {
  return sanitizePlainText(title)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function mergeDuplicateFeedItem(target: FeedItem, source: FeedItem): void {
  if (!target.image && source.image) {
    target.image = source.image;
  }
  if (!target.titleJa && source.titleJa) {
    target.titleJa = source.titleJa;
  }
  if (!target.summaryJa && source.summaryJa) {
    target.summaryJa = source.summaryJa;
  }
  if (
    (target.needsSummaryEnrichment && !source.needsSummaryEnrichment) ||
    (!source.needsSummaryEnrichment && (source.summary?.length || 0) > (target.summary?.length || 0))
  ) {
    target.summary = source.summary;
    target.needsSummaryEnrichment = Boolean(source.needsSummaryEnrichment);
    if (source.summaryJa) target.summaryJa = source.summaryJa;
  }
  const mergedCats = new Set([...(target.categories || []), ...(source.categories || [])]);
  target.categories = [...mergedCats];
}

export const MAX_FUTURE_PUBLISH_SKEW_MS = 48 * 60 * 60 * 1000;

/**
 * タイムゾーン差（既定48時間）を超える異常な未来日付かどうかを判定する。
 * 年またぎ推定ミス等の過去記事が clampFuturePublishedAt で「今日の新着」に偽装されるのを防ぐ。
 */
export function isFarFuturePublishedAt(
  date: Date,
  nowMs = Date.now(),
  maxSkewMs = MAX_FUTURE_PUBLISH_SKEW_MS
): boolean {
  return date.getTime() > nowMs + maxSkewMs;
}

/**
 * Prevent feed timestamps in the future from appearing above current releases by clamping to `nowMs`.
 */
export function clampFuturePublishedAt(date: Date, nowMs = Date.now()): Date {
  return date.getTime() > nowMs ? new Date(nowMs) : date;
}

export interface RetentionFilterOptions {
  retentionDays?: number;
  nowMs?: number;
  minFallbackItems?: number;
}

/**
 * Keep items published within the last `retentionDays` days relative to `nowMs`.
 * If none fall within the window and `minFallbackItems > 0`, retain the latest N items so a feed never goes empty.
 */
export function filterItemsByRetention(
  items: FeedItem[],
  { retentionDays, nowMs = Date.now(), minFallbackItems = 0 }: RetentionFilterOptions = {}
): FeedItem[] {
  if (!retentionDays || retentionDays <= 0) return items;
  const cutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  const withinWindow = items.filter((item) => item.publishedAt.getTime() >= cutoffMs);
  if (withinWindow.length > 0 || minFallbackItems <= 0) {
    return withinWindow;
  }
  return [...items]
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())
    .slice(0, minFallbackItems);
}

/**
 * Sort items deterministically: newest first, then URL ascending as tie-breaker.
 * Deduplicates by canonical `id` (URL) and by normalized title within the same lab (within 14 days)
 * to collapse cross-posted blog entries (e.g., `blog.google` + `deepmind.google`).
 */
export function sortAndDedupeItems(
  items: FeedItem[],
  limit = 50,
  maxItemsPerLab?: number,
  nowMs?: number
): FeedItem[] {
  const byId = new Map<string, FeedItem>();
  for (const item of items) {
    const normalizedItem: FeedItem =
      nowMs !== undefined
        ? { ...item, publishedAt: clampFuturePublishedAt(item.publishedAt, nowMs) }
        : { ...item };
    const existing = byId.get(normalizedItem.id);
    if (!existing) {
      byId.set(normalizedItem.id, normalizedItem);
      continue;
    }
    mergeDuplicateFeedItem(existing, normalizedItem);
  }

  const sortedById = [...byId.values()].sort((a, b) => {
    const diff = b.publishedAt.getTime() - a.publishedAt.getTime();
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  // Collapse same-lab cross-posts with identical normalized titles published within 14 days
  const seenByLabTitle = new Map<string, FeedItem[]>();
  const sorted: FeedItem[] = [];
  for (const item of sortedById) {
    const normTitle = normalizeDedupeTitle(item.title);
    if (normTitle.length >= 3) {
      const key = `${item.labId}::${normTitle}`;
      const existingGroup = seenByLabTitle.get(key);
      const match = existingGroup?.find(
        (existing) => Math.abs(existing.publishedAt.getTime() - item.publishedAt.getTime()) <= CROSSPOST_DEDUPE_WINDOW_MS
      );
      if (match) {
        mergeDuplicateFeedItem(match, item);
        continue;
      }
      if (existingGroup) {
        existingGroup.push(item);
      } else {
        seenByLabTitle.set(key, [item]);
      }
    }
    sorted.push(item);
  }

  if (!maxItemsPerLab || maxItemsPerLab <= 0) {
    return sorted.slice(0, limit);
  }

  const counts = new Map<string, number>();
  const balanced: FeedItem[] = [];
  for (const item of sorted) {
    const c = counts.get(item.labId) ?? 0;
    if (c >= maxItemsPerLab) continue;
    counts.set(item.labId, c + 1);
    balanced.push(item);
    if (balanced.length >= limit) break;
  }
  return balanced;
}

export interface BuildFeedOutputsParams {
  title: string;
  description: string;
  siteUrl: string;
  pageLink?: string;
  rssPath: string;
  atomPath: string;
  jsonPath: string;
  language?: string;
  feedLanguage?: 'en' | 'ja';
  items: FeedItem[];
  prefixLabName?: boolean;
}

export interface FeedOutputs {
  rss2: string;
  atom1: string;
  json1: string;
  latestDate: Date;
}

/**
 * Build deterministic RSS 2.0, Atom 1.0, and JSON Feed 1.1 strings from normalized items.
 *
 * Dual-instance design (inspired by yamadashy/tech-blog-rss-feed):
 * - `xmlFeed` (RSS 2.0 & Atom 1.0): Atom emits `<title type="html">` / `<summary type="html">` inside CDATA
 *   and RSS readers treat `<description>` as HTML, so `<`, `>`, `&` in plain-text titles/summaries MUST be
 *   HTML-escaped (preventing tags like `<think>` from disappearing). Attribute URLs (e.g. `<enclosure url>`)
 *   and category labels are XML-attribute-escaped.
 * - `jsonFeed` (JSON Feed 1.1): `title`, `summary`, `image`, and `tags` are native JSON plain strings and MUST
 *   NOT be HTML-entity-escaped, while `content_html` remains valid escaped HTML.
 */
export function buildFeedOutputs({
  title,
  description,
  siteUrl,
  pageLink,
  rssPath,
  atomPath,
  jsonPath,
  feedLanguage = 'en',
  language = feedLanguage === 'ja' ? 'ja' : 'en',
  items,
  prefixLabName = false,
}: BuildFeedOutputsParams): FeedOutputs {
  const base = siteUrl.replace(/\/$/, '');
  const rssUrl = `${base}/${rssPath.replace(/^\//, '')}`;
  const atomUrl = `${base}/${atomPath.replace(/^\//, '')}`;
  const jsonUrl = `${base}/${jsonPath.replace(/^\//, '')}`;
  const canonicalLink = pageLink || `${base}/`;

  const latestDate = items.length > 0 ? items[0].publishedAt : EPOCH_FALLBACK;
  const year = latestDate.getUTCFullYear();

  const createBaseFeed = (): Feed =>
    new Feed({
      title: sanitizePlainText(title),
      description: sanitizePlainText(description),
      id: rssUrl,
      link: canonicalLink,
      language,
      updated: latestDate,
      generator: 'Frontier AI Models RSS Generator (GitHub Actions + Pages)',
      copyright: `Aggregated links & short excerpts (${year}). Original rights belong to respective AI labs.`,
      feedLinks: {
        rss: rssUrl,
        atom: atomUrl,
        json: jsonUrl,
      },
      author: {
        name: 'Frontier AI Models Feed',
        link: `${base}/`,
      },
    });

  const xmlFeed = createBaseFeed();
  const jsonFeed = createBaseFeed();

  for (const item of items) {
    const rawTitle = feedLanguage === 'ja' && item.titleJa ? item.titleJa : item.title;
    const rawSummary = feedLanguage === 'ja' && item.summaryJa ? item.summaryJa : item.summary;
    const cleanTitle = sanitizePlainText(rawTitle);
    const cleanSummary = sanitizePlainText(rawSummary);
    const plainDisplayTitle = prefixLabName
      ? `[${shortLabLabel(item.labId, item.labName)}] ${cleanTitle}`
      : cleanTitle;

    const rawTags = [
      ...new Set([shortLabLabel(item.labId, item.labName), ...(item.matchedTags || []), ...(item.categories || [])]),
    ]
      .map(sanitizePlainText)
      .filter(Boolean)
      .slice(0, 6);

    const xmlSafeCategories = rawTags.map(sanitizeXmlCategoryAttr).filter(Boolean);
    const htmlContent = buildHtmlSummary(item, cleanTitle, cleanSummary, rawTags, feedLanguage);
    const cleanImageUrl = isValidHttpUrl(item.image) ? sanitizePlainText(item.image) : null;

    // 1. XML instance (RSS 2.0 + Atom 1.0)
    xmlFeed.addItem({
      title: escapeHtmlText(plainDisplayTitle),
      id: item.id,
      link: item.url,
      description: escapeHtmlText(cleanSummary),
      content: htmlContent,
      date: item.publishedAt,
      published: item.publishedAt,
      author: [
        {
          name: sanitizeXmlAuthorName(item.labName),
          link: item.labHomepage || item.url,
        },
      ],
      category: xmlSafeCategories.map((name) => ({ name, term: name })),
      ...(cleanImageUrl
        ? {
            image: {
              url: escapeXmlAttr(cleanImageUrl),
              type: inferImageMimeType(cleanImageUrl),
              length: 0,
            },
          }
        : {}),
    });

    // 2. JSON Feed 1.1 instance (plain unescaped strings for title, summary, image, tags)
    jsonFeed.addItem({
      title: plainDisplayTitle,
      id: item.id,
      link: item.url,
      description: cleanSummary,
      content: htmlContent,
      date: item.publishedAt,
      published: item.publishedAt,
      author: [
        {
          name: sanitizePlainText(item.labName),
          link: item.labHomepage || item.url,
        },
      ],
      category: rawTags.map((name) => ({ name, term: name })),
      ...(cleanImageUrl ? { image: cleanImageUrl } : {}),
    });
  }

  const rawAtom = fixBareAmpersandsOutsideCdata(xmlFeed.atom1()).replace(
    `<id>${escapeXmlAttr(rssUrl)}</id>`,
    `<id>${escapeXmlAttr(atomUrl)}</id>`
  );

  return {
    rss2: fixBareAmpersandsOutsideCdata(xmlFeed.rss2()),
    atom1: rawAtom,
    json1: upgradeToJsonFeed11(jsonFeed.json1(), language),
    latestDate,
  };
}

function upgradeToJsonFeed11(rawJson1: string, language: string): string {
  const parsed = JSON.parse(rawJson1) as Record<string, unknown>;
  parsed.version = 'https://jsonfeed.org/version/1.1';
  if (language) {
    parsed.language = language;
  }
  if (parsed.author && typeof parsed.author === 'object' && !parsed.authors) {
    parsed.authors = [parsed.author];
    delete parsed.author;
  }
  if (Array.isArray(parsed.items)) {
    for (const rawItem of parsed.items) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      if (item.author && typeof item.author === 'object' && !item.authors) {
        item.authors = [item.author];
        delete item.author;
      }
      if (!item.date_published && typeof item.date_modified === 'string') {
        item.date_published = item.date_modified;
      }
    }
  }
  return JSON.stringify(parsed, null, 4);
}

export interface BuildOpmlParams {
  siteTitle: string;
  siteUrl: string;
  labs: Pick<LabConfig, 'id' | 'name' | 'homepage'>[];
  updatedDate?: Date;
  feedLanguage?: 'en' | 'ja';
}

/**
 * Build OPML 2.0 subscription bundle for Feedly / Inoreader / NetNewsWire / Folo.
 */
export function buildOpml({ siteTitle, siteUrl, labs, updatedDate, feedLanguage = 'en' }: BuildOpmlParams): string {
  const base = siteUrl.replace(/\/$/, '');
  const rfc822Date = (updatedDate || EPOCH_FALLBACK).toUTCString();
  const isJa = feedLanguage === 'ja';
  const combinedRssUrl = isJa ? `${base}/feed.ja.xml` : `${base}/feed.xml`;
  const combinedLabel = isJa ? `${siteTitle} (All Frontier Labs · 日本語)` : `${siteTitle} (All Frontier Labs)`;
  const opmlTitle = isJa ? `${siteTitle} (日本語) — OPML Subscription List` : `${siteTitle} — OPML Subscription List`;

  const outlines = [
    `      <outline type="rss" text="${escapeXmlAttr(combinedLabel)}" title="${escapeXmlAttr(combinedLabel)}" xmlUrl="${escapeXmlAttr(combinedRssUrl)}" htmlUrl="${escapeXmlAttr(`${base}/`)}" />`,
    ...labs.map((lab) => {
      const label = isJa ? `${lab.name} — Frontier Models (日本語)` : `${lab.name} — Frontier Models`;
      const xmlUrl = isJa ? `${base}/feeds/${lab.id}.ja.xml` : `${base}/feeds/${lab.id}.xml`;
      return `      <outline type="rss" text="${escapeXmlAttr(label)}" title="${escapeXmlAttr(label)}" xmlUrl="${escapeXmlAttr(xmlUrl)}" htmlUrl="${escapeXmlAttr(lab.homepage)}" />`;
    }),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${escapeHtmlText(opmlTitle)}</title>
    <dateModified>${escapeHtmlText(rfc822Date)}</dateModified>
    <docs>http://opml.org/spec2.opml</docs>
  </head>
  <body>
    <outline text="Frontier AI Models" title="Frontier AI Models">
${outlines.join('\n')}
    </outline>
  </body>
</opml>
`;
}

const SHORT_LAB_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google DeepMind',
  xai: 'xAI',
  amazon: 'Amazon',
};

export function shortLabLabel(labId: string, fallbackName: string): string {
  return SHORT_LAB_LABELS[labId] || fallbackName;
}

function buildHtmlSummary(
  item: FeedItem,
  cleanTitle: string,
  cleanSummary: string,
  tags: string[],
  feedLanguage: 'en' | 'ja' = 'en'
): string {
  const safeSummary = escapeHtmlText(cleanSummary);
  const safeUrl = escapeXmlAttr(item.url);
  const safeLab = escapeHtmlText(item.labName);
  const originalTitle = sanitizePlainText(item.title);
  const originalLine =
    feedLanguage === 'ja' && item.titleJa && originalTitle && originalTitle !== cleanTitle
      ? `<p><small>Original: ${escapeHtmlText(originalTitle)}</small></p>`
      : '';
  const imageHtml = isValidHttpUrl(item.image)
    ? `<p><img src="${escapeXmlAttr(item.image)}" alt="${escapeXmlAttr(cleanTitle)}" referrerpolicy="no-referrer" /></p>`
    : '';
  const tagBadges =
    tags.length > 0
      ? `<p><small>Tags: ${tags.map((t) => escapeHtmlText(t)).join(' · ')}</small></p>`
      : '';
  const readLabel = feedLanguage === 'ja' ? `${safeLab} で公式記事を読む →` : `Read official post on ${safeLab} →`;
  return `${imageHtml}${originalLine}<p>${safeSummary}</p>${tagBadges}<p><a href="${safeUrl}">${readLabel}</a></p>`;
}

function sanitizeXmlCategoryAttr(str: string): string {
  return escapeXmlAttr(str);
}

function sanitizeXmlAuthorName(str: string): string {
  return sanitizePlainText(str)
    .replace(/&/g, 'and')
    .replace(/[<>]/g, '')
    .trim();
}

function isValidHttpUrl(value: string | null | undefined): value is string {
  if (!value || typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function inferImageMimeType(urlStr: string): string {
  try {
    const pathname = new URL(urlStr).pathname.toLowerCase();
    if (pathname.endsWith('.png')) return 'image/png';
    if (pathname.endsWith('.webp')) return 'image/webp';
    if (pathname.endsWith('.gif')) return 'image/gif';
    if (pathname.endsWith('.svg')) return 'image/svg+xml';
    if (pathname.endsWith('.avif')) return 'image/avif';
  } catch {
    // ignore URL parse error
  }
  return 'image/jpeg';
}

function fixBareAmpersandsOutsideCdata(xml: string): string {
  return xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, (match) =>
    match.startsWith('<![CDATA[') ? match : '&amp;'
  );
}
