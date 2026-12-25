import * as cheerio from 'cheerio';
import { sanitizePlainText } from '../text.ts';
import type { FeedItem, LabSummary } from '../types.ts';
import { cleanExcerpt, parseDateSafe, slugifyReleaseNoteTitle } from './shared.ts';

export interface ParseAwsReleaseNotesOptions {
  canonicalBaseUrl: string;
  lab: LabSummary;
  defaultCategories?: string[];
}

const EXPLICIT_DATE_RE =
  /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s*202\d\b/i;

/**
 * AWS Docs のリリースノート HTML（例: Amazon Bedrock AgentCore Release Notes）を解析する。
 * `<h2>Month YYYY</h2>` の配下にある `<h3>` 見出しと直後の `<p>` 本文からアイテムを抽出する。
 */
export function parseAwsReleaseNotesHtml(
  htmlText: string,
  {
    canonicalBaseUrl,
    lab,
    defaultCategories = ['Amazon Bedrock', 'AgentCore'],
  }: ParseAwsReleaseNotesOptions
): FeedItem[] {
  if (!htmlText) return [];
  const $ = cheerio.load(htmlText);
  const baseUrl = canonicalBaseUrl.split('#')[0];
  const items: FeedItem[] = [];
  const seenIds = new Set<string>();

  let currentMonthDate: Date | null = null;
  let monthItemOffset = 0;

  $('h2, h3').each((_, el) => {
    const $el = $(el);
    const tag = el.tagName.toLowerCase();
    const text = sanitizePlainText($el.text());
    if (!text) return;

    if (tag === 'h2') {
      const parsed = parseDateSafe(text);
      if (parsed) {
        currentMonthDate = parsed;
        monthItemOffset = 0;
      }
      return;
    }

    if (!currentMonthDate) return;

    // 次の見出し（h2 / h3）までの段落を収集して要約を構築
    const paragraphs: string[] = [];
    let $cursor = $el.next();
    while ($cursor.length > 0) {
      const nextTag = $cursor[0]?.tagName?.toLowerCase();
      if (nextTag === 'h2' || nextTag === 'h3' || nextTag === 'h1') break;
      if (nextTag === 'p') {
        const pText = sanitizePlainText($cursor.text());
        if (pText) paragraphs.push(pText);
      }
      $cursor = $cursor.next();
    }

    const combinedSummary = paragraphs.join(' ');
    const explicitDateMatch = combinedSummary.match(EXPLICIT_DATE_RE);
    const explicitDate = explicitDateMatch ? parseDateSafe(explicitDateMatch[0]) : null;
    // 明示日付がない場合は該当月の1日正午 UTC から1分刻みで減算し、前月にズレないよう月内順序を保持
    const baseMonthNoonMs = currentMonthDate.getTime() + 12 * 60 * 60 * 1000;
    const publishedAt =
      explicitDate || new Date(baseMonthNoonMs - monthItemOffset * 60 * 1000);
    monthItemOffset += 1;

    const rawId = $el.attr('id')?.trim();
    const anchor = rawId || slugifyReleaseNoteTitle(text);
    const url = `${baseUrl}#${anchor}`;
    if (seenIds.has(url)) return;
    seenIds.add(url);

    const title = text.toLowerCase().includes('agentcore') || text.toLowerCase().includes('bedrock')
      ? text
      : `Amazon Bedrock AgentCore — ${text}`;

    items.push({
      id: url,
      url,
      title,
      summary: cleanExcerpt(combinedSummary, `${lab.name}: ${title}`),
      needsSummaryEnrichment: false,
      publishedAt,
      categories: [...defaultCategories],
      labId: lab.id,
      labName: lab.name,
    });
  });

  return items;
}
