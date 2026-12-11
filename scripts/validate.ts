import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { INVALID_CONTROL_CHARS_RE } from './lib/text.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

const RFC822_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

interface JsonFeedPayload {
  version?: unknown;
  title?: unknown;
  items?: Array<{ id?: unknown; content_html?: unknown; content_text?: unknown }>;
}

async function main(): Promise<void> {
  const pubDir = process.argv[2] ? resolve(process.argv[2]) : join(ROOT_DIR, 'public');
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

  // 1. Check for illegal control characters before xmllint
  for (const xf of xmlFiles) {
    const rawXml = await readFile(xf, 'utf8');
    if (INVALID_CONTROL_CHARS_RE.test(rawXml)) {
      INVALID_CONTROL_CHARS_RE.lastIndex = 0;
      throw new Error(`Illegal XML control character detected in ${xf}`);
    }
  }

  // 2. Well-formed XML check via xmllint
  execFileSync('xmllint', ['--noout', ...xmlFiles], { stdio: 'inherit' });
  console.log(`✓ xmllint & control-character checks passed for ${xmlFiles.length} XML/OPML files`);

  // 3. Semantic RSS 2.0 check on public/feed.xml, public/feed.ja.xml, and per-lab RSS files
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
    if (rssFile.endsWith('public/feed.xml') && items.length === 0) {
      throw new Error('Combined public/feed.xml has 0 items');
    }

    items.each((_, el) => {
      const $el = $(el);
      const itemTitle = $el.find('title').first().text().trim();
      const itemLink = $el.find('link').first().text().trim();
      const guid = $el.find('guid').first().text().trim();
      const pubDate = $el.find('pubDate').first().text().trim();

      if (!itemTitle) throw new Error(`Empty item <title> in ${rssFile}`);
      if (!itemLink.startsWith('https://') && !itemLink.startsWith('http://')) {
        throw new Error(`Non-absolute item <link> "${itemLink}" in ${rssFile}`);
      }
      if (!guid) throw new Error(`Missing <guid> in ${rssFile}`);
      if (guids.has(guid)) throw new Error(`Duplicate <guid> "${guid}" in ${rssFile}`);
      guids.add(guid);

      if (!RFC822_RE.test(pubDate)) {
        throw new Error(`Invalid RFC 822 <pubDate> "${pubDate}" in ${rssFile}`);
      }
    });
  }
  console.log(`✓ RSS 2.0 schema & RFC 822 date checks passed (${rssFiles.length} files)`);

  // 4. Semantic Atom 1.0 check (English + Japanese)
  for (const atomName of ['atom.xml', 'atom.ja.xml']) {
    const atomXml = await readFile(join(pubDir, atomName), 'utf8');
    const $atom = cheerio.load(atomXml, { xmlMode: true });
    const feedUpdated = $atom('feed > updated').first().text().trim();
    if (!RFC3339_RE.test(feedUpdated)) {
      throw new Error(`Invalid RFC 3339 <updated> "${feedUpdated}" in ${atomName}`);
    }
  }
  console.log('✓ Atom 1.0 RFC 3339 check passed');

  // 5. JSON Feed 1.1 check (Guide §2.4)
  for (const jf of jsonFiles) {
    const raw = await readFile(jf, 'utf8');
    const parsed = JSON.parse(raw) as JsonFeedPayload;
    if (!String(parsed.version || '').startsWith('https://jsonfeed.org/version/1')) {
      throw new Error(`Invalid JSON Feed version in ${jf}`);
    }
    if (!parsed.title || !Array.isArray(parsed.items)) {
      throw new Error(`Missing required top-level keys in ${jf}`);
    }
    for (const item of parsed.items) {
      if (!item.id || (!item.content_html && !item.content_text)) {
        throw new Error(`Invalid JSON Feed item in ${jf}`);
      }
    }
  }
  console.log(`✓ JSON Feed 1.1 checks passed (${jsonFiles.length} files)`);

  // 6. HTML autodiscovery & multi-page navigation check
  for (const htmlRel of ['index.html', 'labs/index.html']) {
    const html = await readFile(join(pubDir, htmlRel), 'utf8');
    const $html = cheerio.load(html);
    const rssAlt = $html('link[rel="alternate"][type="application/rss+xml"]');
    if (rssAlt.length < 2) {
      throw new Error(`${htmlRel} is missing RSS autodiscovery <link rel="alternate"> tags`);
    }
    if ($html('[aria-current="page"]').length !== 1) {
      throw new Error(`${htmlRel} must have exactly one [aria-current="page"] navigation link`);
    }
  }
  console.log('✓ index.html & labs/index.html autodiscovery and navigation checks passed');
}

main().catch((err: unknown) => {
  console.error('[validate] Validation failed:', err);
  process.exitCode = 1;
});
