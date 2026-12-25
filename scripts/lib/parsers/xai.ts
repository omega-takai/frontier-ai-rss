import * as cheerio from 'cheerio';
import { sanitizePlainText } from '../text.ts';
import type { FeedItem, LabSummary } from '../types.ts';
import { cleanExcerpt, isMonthYearOnly, monthIndexFromName, normalizeUrl, parseDateSafe } from './shared.ts';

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
