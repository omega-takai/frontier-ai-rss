import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import * as cheerio from 'cheerio';
import { INVALID_CONTROL_CHARS_RE } from './text.ts';

const RFC822_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const REPLACEMENT_CHAR = '\uFFFD';
const MAX_FUTURE_DRIFT_MS = 48 * 60 * 60 * 1000;

interface JsonFeedItemPayload {
  id?: unknown;
  url?: unknown;
  title?: unknown;
  date_published?: unknown;
  date_modified?: unknown;
  content_html?: unknown;
  content_text?: unknown;
}

interface JsonFeedPayload {
  version?: unknown;
  title?: unknown;
  items?: JsonFeedItemPayload[];
}

export interface ValidatePublicOptions {
  nowMs?: number;
  skipXmllint?: boolean;
  logger?: (message: string) => void;
}

function assertValidHttpUrl(url: string, label: string, filePath: string): void {
  if (!url.startsWith('https://') && !url.startsWith('http://')) {
    throw new Error(`Non-absolute ${label} "${url}" in ${filePath}`);
  }
}

function assertValidParsedDate(raw: string, formatName: string, filePath: string, maxFutureMs: number): void {
  const parsedMs = Date.parse(raw);
  if (!Number.isFinite(parsedMs)) {
    throw new Error(`Unparseable ${formatName} date "${raw}" in ${filePath}`);
  }
  if (parsedMs > maxFutureMs) {
    throw new Error(`Future ${formatName} date (>48h) "${raw}" in ${filePath}`);
  }
}

function assertNoReplacementChar(content: string, filePath: string): void {
  if (content.includes(REPLACEMENT_CHAR)) {
    throw new Error(`Replacement character (U+FFFD / mojibake) detected in ${filePath}`);
  }
}

/**
 * Validate all generated RSS 2.0, Atom 1.0, JSON Feed 1.1, OPML, and HTML outputs in `pubDir`.
 */
export async function validatePublicDirectory(
  pubDir: string,
  { nowMs = Date.now(), skipXmllint = false, logger = console.log }: ValidatePublicOptions = {}
): Promise<void> {
  const maxFutureMs = nowMs + MAX_FUTURE_DRIFT_MS;
  const feedsDir = join(pubDir, 'feeds');
  const subFiles = await readdir(feedsDir);

  const xmlFiles = [
    join(pubDir, 'feed.xml'),
    join(pubDir, 'atom.xml'),
    join(pubDir, 'feeds.opml'),
    join(pubDir, 'feed.ja.xml'),
    join(pubDir, 'atom.ja.xml'),
    join(pubDir, 'feeds.ja.opml'),
    ...subFiles.filter((f) => f.endsWith('.xml')).map((f) => join(feedsDir, f)),
  ];

  const jsonFiles = [
    join(pubDir, 'feed.json'),
    join(pubDir, 'feed.ja.json'),
    ...subFiles.filter((f) => f.endsWith('.json')).map((f) => join(feedsDir, f)),
  ];

  // 1. Check for illegal control characters and U+FFFD mojibake before xmllint
  for (const xf of xmlFiles) {
    const rawXml = await readFile(xf, 'utf8');
    if (INVALID_CONTROL_CHARS_RE.test(rawXml)) {
      INVALID_CONTROL_CHARS_RE.lastIndex = 0;
      throw new Error(`Illegal XML control character detected in ${xf}`);
    }
    assertNoReplacementChar(rawXml, xf);
  }

  // 2. Well-formed XML check via xmllint
  if (!skipXmllint) {
    execFileSync('xmllint', ['--noout', ...xmlFiles], { stdio: 'inherit' });
    logger(`✓ xmllint & control-character checks passed for ${xmlFiles.length} XML/OPML files`);
  }

  // 3. Semantic RSS 2.0 check on combined EN/JA and per-lab RSS files
  const combinedRssFiles = new Set([join(pubDir, 'feed.xml'), join(pubDir, 'feed.ja.xml')]);
  const rssFiles = [
    join(pubDir, 'feed.xml'),
    join(pubDir, 'feed.ja.xml'),
    ...subFiles
      .filter((f) => f.endsWith('.xml') && !f.endsWith('.atom.xml'))
      .map((f) => join(feedsDir, f)),
  ];

  for (const rssFile of rssFiles) {
    const xml = await readFile(rssFile, 'utf8');
    const $ = cheerio.load(xml, { xmlMode: true });
    const title = $('channel > title').first().text().trim();
    const link = $('channel > link').first().text().trim();
    const desc = $('channel > description').first().text().trim();
    if (!title || !link.startsWith('http') || !desc) {
      throw new Error(`Missing required RSS 2.0 channel elements in ${rssFile}`);
    }

    const guids = new Set<string>();
    const items = $('channel > item');
    if (combinedRssFiles.has(rssFile) && items.length === 0) {
      throw new Error(`Combined RSS feed ${basename(rssFile)} has 0 items`);
    }

    items.each((_, el) => {
      const $el = $(el);
      const itemTitle = $el.find('title').first().text().trim();
      const itemLink = $el.find('link').first().text().trim();
      const guid = $el.find('guid').first().text().trim();
      const pubDate = $el.find('pubDate').first().text().trim();

      if (!itemTitle) throw new Error(`Empty item <title> in ${rssFile}`);
      assertValidHttpUrl(itemLink, 'item <link>', rssFile);
      if (!guid) throw new Error(`Missing <guid> in ${rssFile}`);
      if (guids.has(guid)) throw new Error(`Duplicate <guid> "${guid}" in ${rssFile}`);
      guids.add(guid);

      if (!RFC822_RE.test(pubDate)) {
        throw new Error(`Invalid RFC 822 <pubDate> "${pubDate}" in ${rssFile}`);
      }
      assertValidParsedDate(pubDate, 'RFC 822 <pubDate>', rssFile, maxFutureMs);
    });
  }
  logger(`✓ RSS 2.0 schema & RFC 822 date checks passed (${rssFiles.length} files)`);

  // 4. Semantic Atom 1.0 check (combined EN/JA + all per-lab Atom feeds, including every <entry>)
  const combinedAtomFiles = new Set([join(pubDir, 'atom.xml'), join(pubDir, 'atom.ja.xml')]);
  const atomFiles = [
    join(pubDir, 'atom.xml'),
    join(pubDir, 'atom.ja.xml'),
    ...subFiles.filter((f) => f.endsWith('.atom.xml')).map((f) => join(feedsDir, f)),
  ];

  for (const atomFile of atomFiles) {
    const atomXml = await readFile(atomFile, 'utf8');
    const $atom = cheerio.load(atomXml, { xmlMode: true });
    const feedUpdated = $atom('feed > updated').first().text().trim();
    if (!RFC3339_RE.test(feedUpdated)) {
      throw new Error(`Invalid RFC 3339 <updated> "${feedUpdated}" in ${atomFile}`);
    }
    assertValidParsedDate(feedUpdated, 'RFC 3339 feed <updated>', atomFile, maxFutureMs);

    const entries = $atom('feed > entry');
    if (combinedAtomFiles.has(atomFile) && entries.length === 0) {
      throw new Error(`Combined Atom feed ${basename(atomFile)} has 0 entries`);
    }

    const entryIds = new Set<string>();
    entries.each((_, el) => {
      const $el = $atom(el);
      const entryId = $el.find('id').first().text().trim();
      const entryTitle = $el.find('title').first().text().trim();
      const entryLink = $el.find('link').first().attr('href')?.trim() || '';
      const entryUpdated = $el.find('updated').first().text().trim();
      const entryPublished = $el.find('published').first().text().trim();

      if (!entryId) throw new Error(`Missing Atom entry <id> in ${atomFile}`);
      if (entryIds.has(entryId)) throw new Error(`Duplicate Atom entry <id> "${entryId}" in ${atomFile}`);
      entryIds.add(entryId);
      if (!entryTitle) throw new Error(`Empty Atom entry <title> in ${atomFile}`);
      assertValidHttpUrl(entryLink, 'Atom entry <link>', atomFile);
      if (!RFC3339_RE.test(entryUpdated)) {
        throw new Error(`Invalid RFC 3339 entry <updated> "${entryUpdated}" in ${atomFile}`);
      }
      assertValidParsedDate(entryUpdated, 'RFC 3339 entry <updated>', atomFile, maxFutureMs);
      if (entryPublished) {
        if (!RFC3339_RE.test(entryPublished)) {
          throw new Error(`Invalid RFC 3339 entry <published> "${entryPublished}" in ${atomFile}`);
        }
        assertValidParsedDate(entryPublished, 'RFC 3339 entry <published>', atomFile, maxFutureMs);
      }
    });
  }
  logger(`✓ Atom 1.0 schema & RFC 3339 entry checks passed (${atomFiles.length} files)`);

  // 5. JSON Feed 1.1 check (combined EN/JA + per-lab JSON feeds)
  const combinedJsonFiles = new Set([join(pubDir, 'feed.json'), join(pubDir, 'feed.ja.json')]);
  for (const jf of jsonFiles) {
    const raw = await readFile(jf, 'utf8');
    assertNoReplacementChar(raw, jf);
    const parsed = JSON.parse(raw) as JsonFeedPayload;
    if (!String(parsed.version || '').startsWith('https://jsonfeed.org/version/1')) {
      throw new Error(`Invalid JSON Feed version in ${jf}`);
    }
    if (!parsed.title || !Array.isArray(parsed.items)) {
      throw new Error(`Missing required top-level keys in ${jf}`);
    }
    if (combinedJsonFiles.has(jf) && parsed.items.length === 0) {
      throw new Error(`Combined JSON Feed ${basename(jf)} has 0 items`);
    }

    const seenIds = new Set<string>();
    for (const item of parsed.items) {
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      if (!id || (!item.content_html && !item.content_text)) {
        throw new Error(`Invalid JSON Feed item in ${jf}`);
      }
      if (seenIds.has(id)) {
        throw new Error(`Duplicate JSON Feed item id "${id}" in ${jf}`);
      }
      seenIds.add(id);

      if (typeof item.url === 'string' && item.url.trim()) {
        assertValidHttpUrl(item.url.trim(), 'JSON Feed item url', jf);
      }
      if (typeof item.date_published === 'string' && item.date_published.trim()) {
        assertValidParsedDate(item.date_published.trim(), 'JSON Feed date_published', jf, maxFutureMs);
      }
      if (typeof item.date_modified === 'string' && item.date_modified.trim()) {
        assertValidParsedDate(item.date_modified.trim(), 'JSON Feed date_modified', jf, maxFutureMs);
      }
    }
  }
  logger(`✓ JSON Feed checks passed (${jsonFiles.length} files)`);

  // 6. HTML autodiscovery, U+FFFD & multi-page navigation check
  for (const htmlRel of ['index.html', 'labs/index.html']) {
    const htmlPath = join(pubDir, htmlRel);
    const html = await readFile(htmlPath, 'utf8');
    assertNoReplacementChar(html, htmlPath);
    const $html = cheerio.load(html);
    const rssAlt = $html('link[rel="alternate"][type="application/rss+xml"]');
    if (rssAlt.length < 2) {
      throw new Error(`${htmlRel} is missing RSS autodiscovery <link rel="alternate"> tags`);
    }
    if ($html('[aria-current="page"]').length !== 1) {
      throw new Error(`${htmlRel} must have exactly one [aria-current="page"] navigation link`);
    }
  }
  logger('✓ index.html & labs/index.html autodiscovery and navigation checks passed');
}
