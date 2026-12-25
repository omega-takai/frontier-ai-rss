import * as cheerio from 'cheerio';
import { sanitizePlainText } from '../text.ts';
import type { FeedItem, LabSummary } from '../types.ts';
import { cleanExcerpt, decodeEntities, normalizeUrl, parseDateSafe } from './shared.ts';

function isLowQualitySummary(
  cleanedSummary: string,
  title: string,
  categories: string[]
): boolean {
  const s = cleanedSummary.trim();
  if (!s) return true;
  const sLower = s.toLowerCase();
  if (title && sLower === title.trim().toLowerCase()) return true;
  for (const cat of categories) {
    if (cat && sLower === cat.trim().toLowerCase()) return true;
  }
  return false;
}

/**
 * Parse standard RSS 2.0 or Atom 1.0 XML feeds (OpenAI, Google DeepMind, Google Gemini).
 */
export function parseXmlFeed(
  xmlText: string,
  { baseUrl, lab }: { baseUrl: string; lab: LabSummary }
): FeedItem[] {
  const $ = cheerio.load(xmlText, { xmlMode: true });
  const items: FeedItem[] = [];

  const isAtom = $('feed > entry').length > 0;
  if (isAtom) {
    $('feed > entry').each((_, el) => {
      const $el = $(el);
      const title = decodeEntities($el.find('title').first().text());
      const linkHref =
        $el.find('link[rel="alternate"]').attr('href') ||
        $el.find('link').first().attr('href') ||
        $el.find('id').first().text().trim();
      const url = normalizeUrl(linkHref, baseUrl);
      const dateStr =
        $el.find('published').first().text().trim() ||
        $el.find('updated').first().text().trim();
      const publishedAt = parseDateSafe(dateStr);
      if (!title || !url || !publishedAt) return;

      const rawSummary =
        $el.find('summary').first().text() || $el.find('content').first().text();
      const categories = $el
        .find('category')
        .map((__, c) => decodeEntities($(c).attr('term') || $(c).text().trim()))
        .get()
        .filter(Boolean);
      const cleanedSummary = cleanExcerpt(rawSummary, '');
      const needsEnrichment = isLowQualitySummary(cleanedSummary, title, categories);

      items.push({
        id: url,
        url,
        title,
        summary: needsEnrichment ? `${lab.name}: ${title}` : cleanedSummary,
        needsSummaryEnrichment: needsEnrichment,
        publishedAt,
        categories,
        labId: lab.id,
        labName: lab.name,
      });
    });
    return items;
  }

  $('channel > item').each((_, el) => {
    const $el = $(el);
    const title = decodeEntities($el.find('title').first().text());
    const rawLink =
      $el.find('link').first().text().trim() || $el.find('guid').first().text().trim();
    const url = normalizeUrl(rawLink, baseUrl);
    const dateStr =
      $el.find('pubDate').first().text().trim() ||
      $el.find('dc\\:date').first().text().trim();
    const publishedAt = parseDateSafe(dateStr);
    if (!title || !url || !publishedAt) return;

    const rawDesc = $el.find('description').first().text();
    const categories = $el
      .find('category')
      .map((__, c) => decodeEntities($(c).text()))
      .get()
      .filter(Boolean);
    const cleanedSummary = cleanExcerpt(rawDesc, '');
    const needsEnrichment = isLowQualitySummary(cleanedSummary, title, categories);

    const image =
      $el.find('media\\:thumbnail').attr('url') ||
      $el.find('media\\:content[medium="image"]').attr('url') ||
      null;

    items.push({
      id: url,
      url,
      title,
      summary: needsEnrichment ? `${lab.name}公式ブログ記事「${title}」` : cleanedSummary,
      needsSummaryEnrichment: needsEnrichment,
      publishedAt,
      categories,
      image: image ? normalizeUrl(image, baseUrl) : null,
      labId: lab.id,
      labName: lab.name,
    });
  });

  return items;
}
