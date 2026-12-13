import { Feed } from 'feed';
import { escapeHtmlText, escapeXmlAttr, sanitizePlainText } from './text.ts';
import type { FeedItem, LabConfig } from './types.ts';

const EPOCH_FALLBACK = new Date('2026-01-01T00:00:00Z');

/**
 * Sort items deterministically: newest first, then URL ascending as tie-breaker.
 */
export function sortAndDedupeItems(
  items: FeedItem[],
  limit = 50,
  maxItemsPerLab?: number
): FeedItem[] {
  const byId = new Map<string, FeedItem>();
  for (const item of items) {
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, { ...item });
      continue;
    }
    if (!existing.image && item.image) {
      existing.image = item.image;
    }
    if (!existing.titleJa && item.titleJa) {
      existing.titleJa = item.titleJa;
    }
    if (!existing.summaryJa && item.summaryJa) {
      existing.summaryJa = item.summaryJa;
    }
    if (
      (existing.needsSummaryEnrichment && !item.needsSummaryEnrichment) ||
      (item.summary?.length || 0) > (existing.summary?.length || 0)
    ) {
      existing.summary = item.summary;
      existing.needsSummaryEnrichment = Boolean(item.needsSummaryEnrichment);
      if (item.summaryJa) existing.summaryJa = item.summaryJa;
    }
    const mergedCats = new Set([...(existing.categories || []), ...(item.categories || [])]);
    existing.categories = [...mergedCats];
  }

  const sorted = [...byId.values()].sort((a, b) => {
    const diff = b.publishedAt.getTime() - a.publishedAt.getTime();
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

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

  return {
    rss2: fixBareAmpersandsOutsideCdata(xmlFeed.rss2()),
    atom1: fixBareAmpersandsOutsideCdata(xmlFeed.atom1()),
    json1: jsonFeed.json1(),
    latestDate,
  };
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
