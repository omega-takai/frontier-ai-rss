import * as cheerio from 'cheerio';
import { sanitizePlainText } from '../text.ts';
import type { FeedItem, LabSummary } from '../types.ts';
import { cleanExcerpt, normalizeUrl, parseDateSafe } from './shared.ts';

const META_DATE_REGEX =
  /(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s*\d{4}\b/i;

/**
 * Parse Meta AI Blog HTML (`https://ai.meta.com/blog/`).
 * Each article card emits multiple anchors pointing to the same `/blog/<slug>/` URL:
 * one wrapping the media/badge/date container and one carrying the clean article title.
 */
export function parseMetaAiBlogHtml(
  html: string,
  {
    baseUrl,
    sitemapDates = new Map<string, Date>(),
    lab,
  }: { baseUrl: string; sitemapDates?: Map<string, Date>; lab: LabSummary }
): FeedItem[] {
  const $ = cheerio.load(html);
  const grouped = new Map<
    string,
    {
      title: string;
      publishedAt: Date | null;
      categories: Set<string>;
    }
  >();

  $('a[href]').each((_, el) => {
    const rawHref = $(el).attr('href');
    if (!rawHref) return;
    const url = normalizeUrl(rawHref, baseUrl);
    if (!url) return;

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.hostname !== 'ai.meta.com') return;
    const cleanPath = parsed.pathname.replace(/\/$/, '');
    if (!/^\/blog\/[a-z0-9-]+$/i.test(cleanPath)) return;

    const anchorText = sanitizePlainText($(el).text());
    const parentText = sanitizePlainText($(el).parent().text());
    const existing = grouped.get(url) ?? {
      title: '',
      publishedAt: sitemapDates.get(cleanPath) || sitemapDates.get(url.replace(/\/$/, '')) || null,
      categories: new Set<string>(),
    };

    if (
      anchorText &&
      !/^featured$/i.test(anchorText) &&
      !/^read more$/i.test(anchorText) &&
      anchorText.length > existing.title.length
    ) {
      existing.title = anchorText;
    }

    if (!existing.publishedAt) {
      const dateMatch = parentText.match(META_DATE_REGEX);
      if (dateMatch) {
        existing.publishedAt = parseDateSafe(dateMatch[0]);
      }
    }

    if (/open source/i.test(parentText)) existing.categories.add('Open Source');
    if (/\bresearch\b/i.test(parentText)) existing.categories.add('Research');

    grouped.set(url, existing);
  });

  const items: FeedItem[] = [];
  for (const [url, entry] of grouped.entries()) {
    if (!entry.title || !entry.publishedAt) continue;
    items.push({
      id: url,
      url,
      title: entry.title,
      summary: `${lab.name} official announcement.`,
      needsSummaryEnrichment: true,
      publishedAt: entry.publishedAt,
      categories: [...entry.categories],
      labId: lab.id,
      labName: lab.name,
      image: null,
    });
  }

  return items;
}
