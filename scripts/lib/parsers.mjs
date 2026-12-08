import * as cheerio from 'cheerio';
import { sanitizePlainText } from './text.mjs';

const MAX_SUMMARY_LENGTH = 280;

/**
 * Normalize whitespace, strip HTML tags, decode double-escaped entities, and remove illegal control chars.
 */
export function decodeEntities(rawText) {
  if (!rawText) return '';
  const cleanedRaw = sanitizePlainText(rawText);
  let text = cheerio.load(`<div>${cleanedRaw}</div>`)('div').text();
  if (text.includes('&#') || /&(?:amp|quot|apos|rsquo|lsquo|ldquo|rdquo|ndash|mdash|lt|gt);/i.test(text)) {
    text = cheerio.load(`<div>${text}</div>`)('div').text();
  }
  return sanitizePlainText(text);
}

export function cleanExcerpt(rawHtmlOrText, fallbackText = '') {
  if (!rawHtmlOrText) return fallbackText;
  const text = decodeEntities(rawHtmlOrText);
  if (!text) return fallbackText;
  if (text.length <= MAX_SUMMARY_LENGTH) return text;
  return `${text.slice(0, MAX_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

/**
 * Canonicalize an article URL to absolute form without tracking query strings.
 */
export function normalizeUrl(rawUrl, baseUrl) {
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
export function parseSitemapDates(xmlText) {
  const map = new Map();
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
export function parseXmlFeed(xmlText, { baseUrl, lab }) {
  const $ = cheerio.load(xmlText, { xmlMode: true });
  const items = [];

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

const ANTHROPIC_CATEGORY_SLUGS = new Set([
  '/news/announcements',
  '/news/features',
  '/news/policy',
  '/news/product',
  '/news/safety',
  '/news/security',
  '/news/partnerships',
  '/news/company',
]);

/**
 * Parse Anthropic Newsroom / Research SSR HTML using semantic selectors
 * (`li[data-listing-row]`, `article`, `time`, `h2/h3`, `p`) — avoiding hashed CSS module classes.
 */
export function parseAnthropicHtml(htmlText, { baseUrl, pathPrefix = '/news/', sitemapDates = new Map(), lab }) {
  const $ = cheerio.load(htmlText);
  const byUrl = new Map();

  const isArticlePath = (href) => {
    if (!href || !href.startsWith(pathPrefix)) return false;
    const clean = href.split('?')[0].replace(/\/$/, '');
    if (clean === pathPrefix.replace(/\/$/, '')) return false;
    if (ANTHROPIC_CATEGORY_SLUGS.has(clean)) return false;
    if (clean.startsWith('/research/team/')) return false;
    return true;
  };

  const upsert = (candidate) => {
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      return;
    }
    if (!existing.summary && candidate.summary) existing.summary = candidate.summary;
    if (!existing.publishedAt && candidate.publishedAt) existing.publishedAt = candidate.publishedAt;
    if (existing.categories.length === 0 && candidate.categories.length > 0) {
      existing.categories = candidate.categories;
    }
  };

  // Unified semantic extraction across <article> cards and [data-listing-row] rows
  // Handles both <a><h3>Title</h3><p>Summary</p></a> (/news) and <h3><a href="...">Title</a></h3><p>Summary</p> (/research)
  $('article, [data-listing-row]').each((_, el) => {
    const $block = $(el);
    let articleHref = null;
    let title = '';
    let summary = '';
    const categories = [];

    $block.find(`a[href^="${pathPrefix}"]`).each((__, a) => {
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

/**
 * Parse xAI / SpaceXSI news page (`https://spacexsi.com/news`) combined with sitemap dates.
 */
export function parseXaiNewsHtml(htmlText, { baseUrl, sitemapDates = new Map(), lab }) {
  const $ = cheerio.load(htmlText);
  const byUrl = new Map();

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
    const categories = [];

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

/**
 * Parse Grok / xAI Developer Release Notes (`https://docs.grok.com/developers/release-notes`).
 */
export function parseXaiReleaseNotesHtml(htmlText, { canonicalBaseUrl, lab, referenceYear = 2026 }) {
  const $ = cheerio.load(htmlText);
  const items = [];

  // Infer current/reference year from sitemap or explicit 4-digit year in page if available, defaulting to 2026
  let currentYear = referenceYear;
  let lastMonthIndex = null;

  $('h2, h3[id]').each((_, el) => {
    const tag = el.tagName?.toLowerCase();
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
      if (/^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:,\s*\d{4})?$/i.test(txt)) {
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

function isMonthYearOnly(text) {
  return /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+202\d$/i.test(text.trim());
}

function monthIndexFromName(text) {
  const months = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ];
  const lower = text.trim().toLowerCase();
  const idx = months.findIndex((m) => lower.startsWith(m));
  return idx >= 0 ? idx : null;
}

export function parseDateSafe(input) {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;

  // Date-only ISO `YYYY-MM-DD` -> UTC midnight
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // English short date without timezone `Dec 5, 2026` -> treat deterministically as UTC midnight
  if (/^[A-Z][a-z]{2,8}\s+\d{1,2},\s*\d{4}$/.test(trimmed)) {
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
