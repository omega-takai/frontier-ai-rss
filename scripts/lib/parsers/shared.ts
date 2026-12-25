import * as cheerio from 'cheerio';
import { sanitizePlainText } from '../text.ts';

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

export function isMonthYearOnly(text: string): boolean {
  return /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+202\d$/i.test(text.trim());
}

export function monthIndexFromName(text: string): number | null {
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

export function slugifyReleaseNoteTitle(title: string): string {
  const slug = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'item';
}
