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
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      u.searchParams.delete(key);
    }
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

export interface ParseGoogleWorkspaceBlogOptions {
  baseUrl: string;
  sitemapDates?: Map<string, Date>;
  lab: LabSummary;
}

type WorkspaceCandidateItem = Omit<FeedItem, 'publishedAt'> & { publishedAt: Date | null };

function isWorkspaceArticleUrl(urlStr: string, baseHost: string): boolean {
  try {
    const u = new URL(urlStr);
    if (u.hostname !== baseHost && u.hostname !== 'workspace.google.com') return false;
    const segments = u.pathname.split('/').filter(Boolean);
    // Article pages sit under `/blog/<category>/<slug>`; exclude index/channel pages and search routes
    if (segments[0] !== 'blog' || segments.length < 3) return false;
    return segments[1] !== 'search';
  } catch {
    return false;
  }
}

/**
 * Extract top-level `data: [...]` JSON arrays from Google `AF_initDataCallback(...)` script blocks
 * using a balanced-bracket scanner so brackets inside headlines/descriptions cannot truncate payloads.
 */
function extractAfInitDataArrays(scriptText: string): unknown[] {
  const parsedArrays: unknown[] = [];
  let cursor = 0;

  while (cursor < scriptText.length) {
    const cbIdx = scriptText.indexOf('AF_initDataCallback(', cursor);
    if (cbIdx < 0) break;

    const rest = scriptText.slice(cbIdx);
    const dataMatch = /\bdata\s*:\s*\[/.exec(rest);
    if (!dataMatch) {
      cursor = cbIdx + 'AF_initDataCallback('.length;
      continue;
    }

    const arrayStart = cbIdx + dataMatch.index + dataMatch[0].length - 1;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let arrayEnd = -1;

    for (let i = arrayStart; i < scriptText.length; i++) {
      const ch = scriptText[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '[') {
        depth += 1;
      } else if (ch === ']') {
        depth -= 1;
        if (depth === 0) {
          arrayEnd = i + 1;
          break;
        }
      }
    }

    if (arrayEnd > arrayStart) {
      try {
        parsedArrays.push(JSON.parse(scriptText.slice(arrayStart, arrayEnd)));
      } catch {
        // Ignore malformed callback data and continue scanning
      }
      cursor = arrayEnd;
    } else {
      cursor = arrayStart + 1;
    }
  }

  return parsedArrays;
}

/**
 * Parse Google Workspace Blog SSR pages (`https://workspace.google.com/blog/product-announcements`).
 * Extracts structured `AF_initDataCallback` payloads (including Unix timestamps) and falls back
 * to semantic `<a href*="/blog/">` + `<time>` DOM cards without relying on hashed CSS class names.
 */
export function parseGoogleWorkspaceBlogHtml(
  htmlText: string,
  { baseUrl, sitemapDates = new Map(), lab }: ParseGoogleWorkspaceBlogOptions
): FeedItem[] {
  const $ = cheerio.load(htmlText);
  const byUrl = new Map<string, WorkspaceCandidateItem>();
  const baseHost = new URL(baseUrl).hostname;

  const upsert = (candidate: WorkspaceCandidateItem): void => {
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      return;
    }
    if (!existing.publishedAt && candidate.publishedAt) {
      existing.publishedAt = candidate.publishedAt;
    }
    if (!existing.image && candidate.image) {
      existing.image = candidate.image;
    }
    if (
      (existing.needsSummaryEnrichment && !candidate.needsSummaryEnrichment) ||
      (candidate.summary.length > existing.summary.length && !candidate.needsSummaryEnrichment)
    ) {
      existing.summary = candidate.summary;
      existing.needsSummaryEnrichment = candidate.needsSummaryEnrichment;
    }
    const mergedCats = new Set([...(existing.categories || []), ...(candidate.categories || [])]);
    existing.categories = [...mergedCats];
  };

  // 1. Structured `AF_initDataCallback` tuples (provides exact publish timestamps)
  $('script').each((_, s) => {
    const scriptText = $(s).html() || '';
    if (!scriptText.includes('AF_initDataCallback')) return;

    const payloads = extractAfInitDataArrays(scriptText);
    const walk = (node: unknown): void => {
      if (!Array.isArray(node)) return;

      if (
        node.length >= 9 &&
        typeof node[0] === 'string' &&
        typeof node[1] === 'string' &&
        node[1].trim().length > 0 &&
        typeof node[7] === 'string'
      ) {
        const url = normalizeUrl(node[7], baseUrl);
        if (url && isWorkspaceArticleUrl(url, baseHost)) {
          const pathname = new URL(url).pathname.replace(/\/$/, '');
          const rawTimestamp = Array.isArray(node[8]) && typeof node[8][0] === 'number' ? node[8][0] : null;
          let publishedAt: Date | null = null;
          if (rawTimestamp !== null && Number.isFinite(rawTimestamp) && rawTimestamp > 0) {
            const ms = rawTimestamp > 1e11 ? rawTimestamp : rawTimestamp * 1000;
            const d = new Date(ms);
            if (!Number.isNaN(d.getTime())) publishedAt = d;
          }
          if (!publishedAt) {
            publishedAt = sitemapDates.get(pathname) || sitemapDates.get(url.replace(/\/$/, '')) || null;
          }

          const category = sanitizePlainText(node[0]);
          const title = sanitizePlainText(node[1]);
          const subtitle = typeof node[2] === 'string' ? cleanExcerpt(node[2], '') : '';
          const rawImg = Array.isArray(node[3])
            ? node[3].find(
                (entry): entry is string =>
                  typeof entry === 'string' &&
                  entry.trim().length > 0 &&
                  !/\s/.test(entry.trim()) &&
                  !entry.trim().startsWith('data:')
              ) || null
            : null;
          const image = rawImg ? normalizeUrl(rawImg, baseUrl) : null;

          upsert({
            id: url,
            url,
            title,
            summary: subtitle || `Google Workspace Blog: ${title}`,
            needsSummaryEnrichment: !subtitle,
            publishedAt,
            categories: category ? [category] : ['Workspace'],
            image,
            labId: lab.id,
            labName: lab.name,
          });
          return;
        }
      }

      for (const child of node) {
        walk(child);
      }
    };

    for (const payload of payloads) {
      walk(payload);
    }
  });

  // 2. Semantic DOM fallback (`a[href*="/blog/"]` with headings / `<time>` / `[track-type="tag"]`)
  $('a[href*="/blog/"]').each((_, a) => {
    const $a = $(a);
    const url = normalizeUrl($a.attr('href'), baseUrl);
    if (!url || !isWorkspaceArticleUrl(url, baseHost)) return;

    const existing = byUrl.get(url);
    if (existing?.publishedAt) return;

    const title = sanitizePlainText($a.find('h1, h2, h3, h4, h5, h6').first().text());
    if (!title) return;

    const pathname = new URL(url).pathname.replace(/\/$/, '');
    const timeText = $a.find('time').first().attr('datetime') || $a.find('time').first().text().trim();
    const publishedAt =
      parseDateSafe(timeText) ||
      sitemapDates.get(pathname) ||
      sitemapDates.get(url.replace(/\/$/, '')) ||
      null;

    const category = sanitizePlainText($a.find('[track-type="tag"]').first().text());
    const rawImg = $a.find('img[src]').first().attr('src');
    const image = rawImg && !rawImg.startsWith('data:') ? normalizeUrl(rawImg, baseUrl) : null;

    upsert({
      id: url,
      url,
      title,
      summary: `Google Workspace Blog: ${title}`,
      needsSummaryEnrichment: true,
      publishedAt,
      categories: category ? [category] : ['Workspace'],
      image,
      labId: lab.id,
      labName: lab.name,
    });
  });

  return [...byUrl.values()].filter(
    (item): item is FeedItem => item.publishedAt instanceof Date && !Number.isNaN(item.publishedAt.getTime())
  );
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

export interface ParseGeminiReleaseNotesOptions {
  canonicalBaseUrl: string;
  lab: LabSummary;
}

function slugifyReleaseNoteTitle(title: string): string {
  const slug = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return slug || 'item';
}

/**
 * Parse Gemini Apps Release Notes (`https://gemini.google/release-notes/?hl=en`).
 */
export function parseGeminiReleaseNotesHtml(
  htmlText: string,
  { canonicalBaseUrl, lab }: ParseGeminiReleaseNotesOptions
): FeedItem[] {
  const $ = cheerio.load(htmlText);
  const items: FeedItem[] = [];
  const base = canonicalBaseUrl.replace(/#.*$/, '');
  const seenFragments = new Map<string, number>();

  $('h2').each((_, el) => {
    const $h2 = $(el);
    const dateMatch = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec($h2.text().trim());
    if (!dateMatch) return;

    const [, yyyy, mm, dd] = dateMatch;
    const datePrefix = `${yyyy}-${mm}-${dd}`;
    const publishedAt = parseDateSafe(`${datePrefix}T00:00:00Z`);
    if (!publishedAt) return;

    $h2
      .parent()
      .find('h3')
      .each((__, h3El) => {
        const $h3 = $(h3El);
        const title = decodeEntities($h3.text());
        if (!title) return;

        const paragraphs = $h3
          .parent()
          .find('p')
          .map((___, pEl) => decodeEntities($(pEl).text()).replace(/^(?:What|内容)\s*[:：]\s*/i, '').trim())
          .get()
          .filter(Boolean);
        const body = paragraphs.join(' ');

        const baseFragment = `${datePrefix}-${slugifyReleaseNoteTitle(title)}`;
        const prevCount = seenFragments.get(baseFragment) ?? 0;
        seenFragments.set(baseFragment, prevCount + 1);
        const fragment = prevCount === 0 ? baseFragment : `${baseFragment}-${prevCount + 1}`;
        const url = `${base}#${fragment}`;

        items.push({
          id: url,
          url,
          title,
          summary: cleanExcerpt(body, `${lab.name} Release Note: ${title}`),
          publishedAt,
          categories: ['Release Notes'],
          labId: lab.id,
          labName: lab.name,
        });
      });
  });

  return items;
}
