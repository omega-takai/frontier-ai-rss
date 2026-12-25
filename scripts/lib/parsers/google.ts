import * as cheerio from 'cheerio';
import { sanitizePlainText } from '../text.ts';
import type { FeedItem, LabSummary } from '../types.ts';
import { cleanExcerpt, decodeEntities, normalizeUrl, parseDateSafe, slugifyReleaseNoteTitle } from './shared.ts';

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

export interface ParseGeminiReleaseNotesOptions {
  canonicalBaseUrl: string;
  lab: LabSummary;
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


export interface ParseGeminiApiChangelogOptions {
  canonicalBaseUrl: string;
  lab: LabSummary;
}

function stripMarkdownInline(md: string): string {
  return sanitizePlainText(
    md
      // Markdown リンク [label](url) -> label
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      // インラインコード・太字・斜体
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\s+/g, ' ')
  );
}

/**
 * Google Gemini API Release Notes (`https://aistudio.google.com/docs/changelog`) を解析する。
 * 標準では Markdown (`## December 18, 2026 {#12-18-2026}` + `* **Title**: ...`) が返るためそれを優先パースし、
 * HTML が返った場合も `h2` + `ul > li` のフォールバックで抽出する。
 */
export function parseGeminiApiChangelog(
  rawText: string,
  { canonicalBaseUrl, lab }: ParseGeminiApiChangelogOptions
): FeedItem[] {
  if (!rawText) return [];
  const baseUrl = canonicalBaseUrl.split('#')[0];
  const items: FeedItem[] = [];
  const seenIds = new Set<string>();

  // HTML レスポンス時のフォールバック
  if (/^\s*<!doctype\s+html|<html\b/i.test(rawText)) {
    const $ = cheerio.load(rawText);
    $('h2').each((_, h2) => {
      const $h2 = $(h2);
      const headingText = sanitizePlainText($h2.text());
      const publishedAt = parseDateSafe(headingText);
      if (!publishedAt) return;
      const dateAnchor = $h2.attr('id')?.trim() || publishedAt.toISOString().slice(0, 10);

      let $cursor = $h2.next();
      let idx = 0;
      while ($cursor.length > 0) {
        const tag = $cursor[0]?.tagName?.toLowerCase();
        if (tag === 'h2' || tag === 'h1') break;
        if (tag === 'ul' || tag === 'ol') {
          $cursor.find('> li').each((__, li) => {
            const $li = $(li);
            const strong = sanitizePlainText($li.find('strong, b').first().text()).replace(/[:：]\s*$/, '');
            const fullText = sanitizePlainText($li.text());
            if (!fullText) return;
            const title = strong || fullText.slice(0, 100);
            const anchor = `${dateAnchor}-${slugifyReleaseNoteTitle(title) || idx}`;
            const url = `${baseUrl}#${anchor}`;
            if (seenIds.has(url)) return;
            seenIds.add(url);
            idx += 1;

            items.push({
              id: url,
              url,
              title: title.toLowerCase().includes('gemini') ? title : `Gemini API: ${title}`,
              summary: cleanExcerpt(fullText, `${lab.name}: ${title}`),
              needsSummaryEnrichment: false,
              publishedAt,
              categories: ['Gemini API', 'Changelog'],
              labId: lab.id,
              labName: lab.name,
            });
          });
        }
        $cursor = $cursor.next();
      }
    });
    return items;
  }

  // Markdown パース (`## Month DD, YYYY {#MM-DD-YYYY}`)
  const sectionRegex = /^##\s+([A-Z][a-z]+\s+\d{1,2},\s*202\d)(?:\s*\{#([^}]+)\})?\s*$/gm;
  const matches = [...rawText.matchAll(sectionRegex)];

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const dateStr = m[1];
    const dateAnchor = (m[2] || '').trim();
    const publishedAt = parseDateSafe(dateStr);
    if (!publishedAt) continue;

    const sectionStart = (m.index ?? 0) + m[0].length;
    const sectionEnd = i + 1 < matches.length ? (matches[i + 1].index ?? rawText.length) : rawText.length;
    const sectionBody = rawText.slice(sectionStart, sectionEnd);

    // トップレベル箇条書き（`* ` または `- ` で始まる行）ごとに分割
    const bulletBlocks = sectionBody
      .split(/\n(?=[*-]\s+)/)
      .map((b) => b.trim())
      .filter((b) => /^[*-]\s+/.test(b));

    let itemIdx = 0;
    for (const block of bulletBlocks) {
      const content = block.replace(/^[*-]\s+/, '').trim();
      if (!content) continue;

      const boldMatch = content.match(/^\*\*([^*]+)\*\*\s*[:：-]?\s*([\s\S]*)$/);
      const rawTitle = boldMatch ? stripMarkdownInline(boldMatch[1]) : stripMarkdownInline(content).slice(0, 100);
      const rawDesc = boldMatch ? stripMarkdownInline(boldMatch[2]) : stripMarkdownInline(content);
      if (!rawTitle) continue;

      const title = rawTitle.toLowerCase().includes('gemini') ? rawTitle : `Gemini API: ${rawTitle}`;
      const baseAnchor = dateAnchor || publishedAt.toISOString().slice(0, 10);
      const slug = slugifyReleaseNoteTitle(rawTitle) || String(itemIdx);
      const url = `${baseUrl}#${baseAnchor}-${slug}`;
      if (seenIds.has(url)) continue;
      seenIds.add(url);
      itemIdx += 1;

      items.push({
        id: url,
        url,
        title,
        summary: cleanExcerpt(rawDesc || rawTitle, `${lab.name}: ${title}`),
        needsSummaryEnrichment: false,
        publishedAt,
        categories: ['Gemini API', 'Changelog'],
        labId: lab.id,
        labName: lab.name,
      });
    }
  }

  return items;
}
