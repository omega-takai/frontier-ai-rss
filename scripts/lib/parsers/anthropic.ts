import * as cheerio from 'cheerio';
import { sanitizePlainText } from '../text.ts';
import type { FeedItem, LabSummary } from '../types.ts';
import { cleanExcerpt, normalizeUrl, parseDateSafe } from './shared.ts';

const ANTHROPIC_NON_ARTICLE_SLUGS = new Set([
  '/news',
  '/research',
  '/engineering',
  '/science',
  '/press-kit',
  '/company',
  '/news/announcements',
  '/news/features',
  '/news/policy',
  '/news/product',
  '/news/safety',
  '/news/security',
  '/news/partnerships',
  '/news/company',
]);

export interface ParseAnthropicOptions {
  baseUrl: string;
  pathPrefix?: string;
  sitemapDates?: Map<string, Date>;
  lab: LabSummary;
}

/**
 * Parse Anthropic Newsroom / Research / Engineering SSR HTML using semantic selectors
 * (`[data-listing-row]`, `article`, `time`, `h2/h3`, `p`) — avoiding hashed CSS module classes,
 * and supporting root-level flagship model launch URLs (e.g. `/claude-opus-5-5`, `/claude-fable-and-mythos-5-2`).
 */
export function parseAnthropicHtml(
  htmlText: string,
  { baseUrl, pathPrefix = '/news/', sitemapDates = new Map(), lab }: ParseAnthropicOptions
): FeedItem[] {
  const $ = cheerio.load(htmlText);
  const byUrl = new Map<string, FeedItem>();

  const isArticlePath = (href: string): boolean => {
    if (!href || !href.startsWith('/')) return false;
    const clean = href.split('?')[0].split('#')[0].replace(/\/$/, '');
    if (!clean) return false;
    if (ANTHROPIC_NON_ARTICLE_SLUGS.has(clean)) return false;
    if (clean.startsWith('/research/team/') || clean.startsWith('/search')) return false;
    return (
      clean.startsWith(pathPrefix) ||
      clean.startsWith('/claude-') ||
      clean.startsWith('/news/') ||
      clean.startsWith('/research/') ||
      clean.startsWith('/engineering/') ||
      clean.startsWith('/features/') ||
      clean.startsWith('/institute/')
    );
  };

  const upsert = (candidate: FeedItem): void => {
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      return;
    }
    if (!existing.summary && candidate.summary) existing.summary = candidate.summary;
    if (!existing.publishedAt && candidate.publishedAt) existing.publishedAt = candidate.publishedAt;
    if ((existing.categories?.length || 0) === 0 && (candidate.categories?.length || 0) > 0) {
      existing.categories = candidate.categories;
    }
  };

  // Unified semantic extraction across <article> cards and [data-listing-row] rows
  // Handles both <a><h3>Title</h3><p>Summary</p></a> (/news) and <h3><a href="...">Title</a></h3><p>Summary</p> (/research)
  $('article, [data-listing-row]').each((_, el) => {
    const $block = $(el);
    let articleHref: string | null = null;
    let title = '';
    let summary = '';
    const categories: string[] = [];

    $block.find('a[href^="/"]').each((__, a) => {
      const $a = $(a);
      const href = $a.attr('href');
      if (!href) return;
      if (!isArticlePath(href)) {
        const catText = $a.text().replace(/\s+/g, ' ').trim();
        if (catText && catText.length < 40) categories.push(catText);
        return;
      }
      if (!articleHref) articleHref = href;

      const innerHeading = $a.find('h1, h2, h3, h4').first().text().replace(/\s+/g, ' ').trim();
      const parentHeading = $a.closest('h1, h2, h3, h4').length ? $a.text().replace(/\s+/g, ' ').trim() : '';
      const heading = innerHeading || parentHeading;
      if (heading && !title) title = heading;

      const innerPara = $a.find('p').first().text().replace(/\s+/g, ' ').trim();
      if (innerPara && !summary) summary = innerPara;
    });

    if (!summary) {
      // Check non-header paragraphs inside the card/row (e.g., /research meta description)
      $block.find('p').each((__, p) => {
        if (summary) return;
        if ($(p).closest('header').length > 0) return;
        const txt = $(p).text().replace(/\s+/g, ' ').trim();
        if (txt && txt.length >= 25) summary = txt;
      });
    }

    if (!articleHref || !title) return;
    const url = normalizeUrl(articleHref, baseUrl);
    if (!url) return;

    const timeText =
      $block.find('time').first().attr('datetime') || $block.find('time').first().text().trim();
    const pathname = new URL(url).pathname.replace(/\/$/, '');
    const publishedAt = parseDateSafe(timeText) || sitemapDates.get(pathname) || null;
    if (!publishedAt) return;

    let basePath = '';
    try {
      basePath = new URL(baseUrl).pathname.toLowerCase();
    } catch {
      basePath = '';
    }
    const defaultCategory = basePath.startsWith('/engineering')
      ? ['Engineering']
      : basePath.startsWith('/research') || (!basePath && pathPrefix === '/research/')
        ? ['Research']
        : [];
    const rawImg = $block.find('img[src]').first().attr('src');
    const inlineImage = rawImg && !rawImg.startsWith('data:') ? normalizeUrl(rawImg, baseUrl) : null;

    upsert({
      id: url,
      url,
      title: sanitizePlainText(title),
      summary: cleanExcerpt(summary, `${lab.name}: ${title}`),
      needsSummaryEnrichment: !summary,
      publishedAt,
      categories: [...new Set([...defaultCategory, ...categories])].map(sanitizePlainText).filter(Boolean),
      image: inlineImage,
      labId: lab.id,
      labName: lab.name,
    });
  });

  return [...byUrl.values()];
}
