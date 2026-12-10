import * as cheerio from 'cheerio';
import { sanitizePlainText } from './text.ts';
import type { FeedItem, LabSummary } from './types.ts';

const MAX_SUMMARY_LENGTH = 280;

/**
 * Normalize whitespace, strip HTML tags, decode double-escaped entities, and remove illegal control chars.
 */
export function decodeEntities(rawText: string | null | undefined): string {
  if (!rawText) return '';
  const cleanedRaw = sanitizePlainText(rawText);
  let text = cheerio.load(`<div>${cleanedRaw}</div>`)('div').text();
  if (text.includes('&#') || /&(?:amp|quot|apos|rsquo|lsquo|ldquo|rdquo|ndash|mdash|lt|gt);/i.test(text)) {
    text = cheerio.load(`<div>${text}</div>`)('div').text();
  }
  return sanitizePlainText(text);
}

export function cleanExcerpt(rawHtmlOrText: string | null | undefined, fallbackText = ''): string {
  if (!rawHtmlOrText) return fallbackText;
  const text = decodeEntities(rawHtmlOrText);
  if (!text) return fallbackText;
  if (text.length <= MAX_SUMMARY_LENGTH) return text;
  return `${text.slice(0, MAX_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

/**
 * Canonicalize an article URL to absolute form without tracking query strings.
 */
export function normalizeUrl(rawUrl: string | null | undefined, baseUrl: string): string | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl.trim(), baseUrl);
    u.searchParams.delete('utm_source');
    u.searchParams.delete('utm_medium');
    u.searchParams.delete('utm_campaign');
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Parse a sitemap.xml into a Map<canonicalPathOrUrl, Date>.
 */
export function parseSitemapDates(xmlText: string): Map<string, Date> {
  const map = new Map<string, Date>();
  if (!xmlText) return map;
  const $ = cheerio.load(xmlText, { xmlMode: true });
  $('url').each((_, el) => {
    const loc = $(el).find('loc').first().text().trim();
    const lastmod = $(el).find('lastmod').first().text().trim();
    if (!loc || !lastmod) return;
    const d = new Date(lastmod);
    if (!Number.isNaN(d.getTime())) {
      map.set(loc.replace(/\/$/, ''), d);
      try {
        const pathname = new URL(loc).pathname.replace(/\/$/, '');
        map.set(pathname, d);
      } catch {
        // ignore invalid URL
      }
    }
  });
  return map;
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
        .map((__, c) => $(c).attr('term') || $(c).text().trim())
        .get()
        .filter(Boolean);

      items.push({
        id: url,
        url,
        title,
        summary: cleanExcerpt(rawSummary, `${lab.name}: ${title}`),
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
    const hasExplicitSummary = Boolean(cleanExcerpt(rawDesc, ''));
    const categories = $el
      .find('category')
      .map((__, c) => sanitizePlainText($(c).text()))
      .get()
      .filter(Boolean);

    const image =
      $el.find('media\\:thumbnail').attr('url') ||
      $el.find('media\\:content[medium="image"]').attr('url') ||
      null;

    items.push({
      id: url,
      url,
      title,
      summary: cleanExcerpt(rawDesc, `${lab.name}公式ブログ記事「${title}」`),
      needsSummaryEnrichment: !hasExplicitSummary,
      publishedAt,
      categories,
      image: image ? normalizeUrl(image, baseUrl) : null,
      labId: lab.id,
      labName: lab.name,
    });
  });

  return items;
}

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

    const defaultCategory = pathPrefix === '/research/' ? ['Research'] : [];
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

export interface ParseGrokPortalOptions {
  baseUrl: string;
  sitemapDates?: Map<string, Date>;
  mode?: 'news' | 'changelog';
  lab: LabSummary;
}

/**
 * Parse Grok official News (`https://grok.com/news`) and Product Changelog (`https://grok.com/product/changelog`),
 * covering Grok Build, Grok Bot, Grok Voice, and major Grok model/product announcements.
 */
export function parseGrokPortalHtml(
  htmlText: string,
  { baseUrl, sitemapDates = new Map(), mode = 'news', lab }: ParseGrokPortalOptions
): FeedItem[] {
  const $ = cheerio.load(htmlText);
  const byUrl = new Map<string, FeedItem>();

  const selector = mode === 'changelog' ? 'a[href*="/changelog#"]' : 'a[href^="/news/"]';

  const upsert = (candidate: FeedItem): void => {
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      return;
    }
    if (
      (existing.needsSummaryEnrichment && !candidate.needsSummaryEnrichment) ||
      (candidate.summary?.length || 0) > (existing.summary?.length || 0)
    ) {
      existing.summary = candidate.summary;
      existing.needsSummaryEnrichment = candidate.needsSummaryEnrichment;
    }
    if ((existing.categories?.length || 0) === 0 && (candidate.categories?.length || 0) > 0) {
      existing.categories = candidate.categories;
    }
  };

  $(selector).each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href');
    if (!href || href === '/news' || href === '/news/') return;

    const url = normalizeUrl(href, baseUrl);
    if (!url) return;
    const pathname = new URL(url).pathname.replace(/\/$/, '');

    let category = '';
    let title = '';
    let summary = '';
    let dateStr = '';

    // Extract inline card image if non-data URL
    const rawImg = $a.find('img[src]').first().attr('src');
    const inlineImage = rawImg && !rawImg.startsWith('data:') ? normalizeUrl(rawImg, baseUrl) : null;

    // Pattern 1: Structured list/changelog row with `<time datetime="...">` and 3-line column span
    const $time = $a.find('time').first();
    if ($time.length > 0) {
      dateStr = $time.attr('datetime') || $time.text().trim();
      const $col = $time.next('span');
      const lines = $col
        .children('span')
        .map((__, s) => sanitizePlainText($(s).text()))
        .get()
        .filter(Boolean);

      if (lines.length >= 2) {
        category = lines[0];
        title = lines[1];
        summary = lines[2] || '';
      }
    }

    // Pattern 2: Grid card with `<h4>` / `<h3>` / `<h2>` and `<p><span>Category</span><span>Date</span></p>`
    if (!title) {
      const heading = sanitizePlainText($a.find('h1, h2, h3, h4').first().text());
      if (heading) {
        title = heading;
        const metaSpans = $a
          .find('p span')
          .map((__, s) => sanitizePlainText($(s).text()))
          .get()
          .filter(Boolean);
        for (const m of metaSpans) {
          if (parseDateSafe(m)) {
            dateStr = dateStr || m;
          } else if (!/^\d+\s*min\s*read$/i.test(m)) {
            category = category || m;
          }
        }
      }
    }

    // Pattern 3: Featured hero card with nested spans (`Category`, `4 Dec 2026`, `3 min read`, `Title`, `Summary`, `Read the post`)
    if (!title) {
      const leafTexts = $a
        .find('span')
        .filter((__, el) => $(el).children('span').length === 0)
        .map((__, el) => sanitizePlainText($(el).text()))
        .get()
        .filter((t) => t && !/^\d+\s*min\s*read$/i.test(t) && !/^read(\s+the\s+post)?$/i.test(t));

      const remaining: string[] = [];
      for (const t of leafTexts) {
        if (!dateStr && parseDateSafe(t) && /\b202\d\b/.test(t)) {
          dateStr = t;
        } else {
          remaining.push(t);
        }
      }
      if (remaining.length >= 2) {
        category = category || remaining[0];
        title = remaining[1];
        summary = remaining[2] || '';
      } else if (remaining.length === 1) {
        title = remaining[0];
      }
    }

    if (!title) return;

    // Prefix versioned changelog kickers (e.g. "Grok Build 2.0.5" + headline -> "Grok Build 2.0.5: <headline>")
    let displayTitle = title;
    let categoryTag = category;
    if (mode === 'changelog' && category) {
      if (!title.toLowerCase().startsWith(category.toLowerCase())) {
        displayTitle = `${category}: ${title}`;
      }
      categoryTag = category.replace(/\s+v?\d+\.\d+(?:\.\d+)?$/i, '').trim() || 'Changelog';
    }

    const publishedAt =
      parseDateSafe(dateStr) ||
      sitemapDates.get(pathname) ||
      sitemapDates.get(url.replace(/\/$/, '')) ||
      null;
    if (!publishedAt) return;

    const cleanSummary = cleanExcerpt(summary, '');
    upsert({
      id: url,
      url,
      title: sanitizePlainText(displayTitle),
      summary: cleanSummary || `${lab.name}: ${sanitizePlainText(displayTitle)}`,
      needsSummaryEnrichment: !cleanSummary,
      publishedAt,
      categories: categoryTag ? [sanitizePlainText(categoryTag)] : ['News'],
      image: inlineImage,
      labId: lab.id,
      labName: lab.name,
    });
  });

  return [...byUrl.values()];
}

export interface ParseXaiNewsOptions {
  baseUrl: string;
  sitemapDates?: Map<string, Date>;
  lab: LabSummary;
}

/**
 * Parse xAI / SpaceXSI news page (`https://spacexsi.com/news`) combined with sitemap dates.
 */
export function parseXaiNewsHtml(
  htmlText: string,
  { baseUrl, sitemapDates = new Map(), lab }: ParseXaiNewsOptions
): FeedItem[] {
  const $ = cheerio.load(htmlText);
  const byUrl = new Map<string, FeedItem>();

  $('a[href^="/news/"]').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href');
    if (!href || href === '/news/' || href === '/news') return;

    const url = normalizeUrl(href, baseUrl);
    if (!url) return;
    const pathname = new URL(url).pathname.replace(/\/$/, '');

    // Extract time if present (`<time datetime="2026-08-26">Aug 26, 2026</time>`)
    const $time = $a.find('time').first();
    const rawTime = $time.attr('datetime') || $time.text().trim();

    let title = '';
    const categories: string[] = [];

    // Case A: Hero button link with `<span class="sr-only">: Introducing Grok 4.7</span>`
    const srOnly = $a.find('.sr-only').text().replace(/^:\s*/, '').replace(/\s+/g, ' ').trim();
    if (srOnly) {
      title = srOnly;
    } else {
      // Case B: Archive row or timeline card with child spans
      const spans = $a
        .children('span')
        .map((__, s) => $(s).text().replace(/\s+/g, ' ').trim())
        .get()
        .filter(Boolean);

      if (spans.length >= 2) {
        // Check if one span contains the date + category and another is the title
        for (const text of spans) {
          if (rawTime && text.includes($time.text().trim())) {
            const cat = text.replace($time.text().trim(), '').trim();
            if (cat && cat.length < 30) categories.push(cat);
          } else if (!isMonthYearOnly(text) && text.toLowerCase() !== 'read post') {
            if (text.length > title.length) title = text;
          }
        }
      }

      if (!title) {
        const rawText = $a.text().replace(/\s+/g, ' ').trim();
        title = rawText.replace(/^Read post\s*:?\s*/i, '').trim();
      }
    }

    if (!title) return;

    // Prefer exact ISO date from `<time datetime>` or sitemap `<lastmod>`, falling back to parsed text date
    const exactTimeDate = $time.attr('datetime') ? parseDateSafe($time.attr('datetime')) : null;
    const sitemapDate = sitemapDates.get(pathname) || sitemapDates.get(url.replace(/\/$/, '')) || null;
    const fallbackTextDate = parseDateSafe(rawTime);
    const publishedAt = exactTimeDate || sitemapDate || fallbackTextDate;
    if (!publishedAt) return;

    const existing = byUrl.get(url);
    if (!existing || title.length > existing.title.length) {
      const cleanTitle = sanitizePlainText(title);
      byUrl.set(url, {
        id: url,
        url,
        title: cleanTitle,
        summary: `${lab.name}公式ニュース: ${cleanTitle}`,
        needsSummaryEnrichment: true,
        publishedAt,
        categories: (categories.length > 0 ? categories : ['News']).map(sanitizePlainText).filter(Boolean),
        labId: lab.id,
        labName: lab.name,
      });
    }
  });

  return [...byUrl.values()];
}

export interface ParseXaiReleaseNotesOptions {
  canonicalBaseUrl: string;
  lab: LabSummary;
  referenceYear?: number;
}

/**
 * Parse Grok / xAI Developer Release Notes (`https://docs.grok.com/developers/release-notes`).
 */
export function parseXaiReleaseNotesHtml(
  htmlText: string,
  { canonicalBaseUrl, lab, referenceYear = 2026 }: ParseXaiReleaseNotesOptions
): FeedItem[] {
  const $ = cheerio.load(htmlText);
  const items: FeedItem[] = [];

  // Infer current/reference year from sitemap or explicit 4-digit year in page if available, defaulting to 2026
  let currentYear = referenceYear;
  let lastMonthIndex: number | null = null;

  $('h2, h3[id]').each((_, el) => {
    const tag = 'tagName' in el ? el.tagName?.toLowerCase() : undefined;
    const $el = $(el);

    if (tag === 'h2') {
      const h2Text = $el.text().replace(/\s+/g, ' ').trim();
      const yearMatch = /\b(202[4-9])\b/.exec(h2Text);
      if (yearMatch) {
        currentYear = Number(yearMatch[1]);
      }
      const mIdx = monthIndexFromName(h2Text);
      if (mIdx !== null) {
        if (lastMonthIndex !== null && mIdx > lastMonthIndex) {
          // Reverse chronological list crossed January -> December boundary
          currentYear -= 1;
        }
        lastMonthIndex = mIdx;
      }
      return;
    }

    const id = $el.attr('id');
    const title = $el.text().replace(/\s+/g, ' ').trim();
    if (!id || !title) return;

    const $container = $el.closest('div').parent();
    const paragraph = $el.closest('div').find('p').first().text().replace(/\s+/g, ' ').trim();

    // Look for sibling date label like "October 14" or "September 21, 2026"
    let dateLabel = '';
    $container.children('div').each((__, child) => {
      const txt = $(child).text().replace(/\s+/g, ' ').trim();
      if (
        /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:,\s*\d{4})?$/i.test(
          txt
        )
      ) {
        dateLabel = txt;
      }
    });

    if (!dateLabel) return;
    const hasYear = /\b\d{4}\b/.test(dateLabel);
    const fullDateStr = hasYear ? `${dateLabel} UTC` : `${dateLabel}, ${currentYear} UTC`;
    const publishedAt = parseDateSafe(fullDateStr);
    if (!publishedAt) return;

    const url = `${canonicalBaseUrl.replace(/#.*$/, '')}#${id}`;
    items.push({
      id: url,
      url,
      title,
      summary: cleanExcerpt(paragraph, `${lab.name} Developer Release Note: ${title}`),
      publishedAt,
      categories: ['Developer Release Notes'],
      labId: lab.id,
      labName: lab.name,
    });
  });

  return items;
}

function isMonthYearOnly(text: string): boolean {
  return /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+202\d$/i.test(text.trim());
}

function monthIndexFromName(text: string): number | null {
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ];
  const lower = text.trim().toLowerCase();
  const idx = months.findIndex((m) => lower.startsWith(m));
  return idx >= 0 ? idx : null;
}

export function parseDateSafe(input: string | null | undefined): Date | null {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;

  // Date-only ISO `YYYY-MM-DD` -> UTC midnight
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // English short date without timezone `Dec 5, 2026` or `4 Dec 2026` -> treat deterministically as UTC midnight
  if (
    /^[A-Z][a-z]{2,8}\s+\d{1,2},\s*\d{4}$/.test(trimmed) ||
    /^\d{1,2}\s+[A-Z][a-z]{2,8}\s+\d{4}$/.test(trimmed)
  ) {
    const d = new Date(`${trimmed} 00:00:00 UTC`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Month + Year `Sep 2026` -> 1st of month UTC
  if (/^[A-Z][a-z]{2,8}\s+\d{4}$/.test(trimmed)) {
    const d = new Date(`1 ${trimmed} 00:00:00 UTC`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}
