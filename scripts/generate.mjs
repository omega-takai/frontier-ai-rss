import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchText } from './lib/http.mjs';
import {
  parseAnthropicHtml,
  parseSitemapDates,
  parseXaiNewsHtml,
  parseXaiReleaseNotesHtml,
  parseXmlFeed,
} from './lib/parsers.mjs';
import { evaluateFrontierRelevance } from './lib/filter.mjs';
import { buildFeedOutputs, buildOpml, sortAndDedupeItems } from './lib/render-feeds.mjs';
import { buildIndexHtml } from './lib/render-html.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

function parseArgs(argv) {
  const args = { fixturesDir: null, outDir: join(ROOT_DIR, 'public'), strictAllLabs: false };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--fixtures' && argv[i + 1]) {
      args.fixturesDir = resolve(argv[++i]);
    } else if (arg === '--out' && argv[i + 1]) {
      args.outDir = resolve(argv[++i]);
    } else if (arg === '--strict-all-labs') {
      args.strictAllLabs = true;
    }
  }
  return args;
}

async function collectSourceItems(source, lab, { fixturesDir }) {
  if (source.type === 'rss') {
    const xml = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
    return parseXmlFeed(xml, { baseUrl: source.url, lab });
  }

  if (source.type === 'anthropic-html') {
    const [html, sitemapXml] = await Promise.all([
      fetchText(source.url, { fixturesDir, fixtureName: source.fixture }),
      source.sitemapUrl
        ? fetchText(source.sitemapUrl, { fixturesDir, fixtureName: source.sitemapFixture }).catch(() => '')
        : Promise.resolve(''),
    ]);
    const sitemapDates = parseSitemapDates(sitemapXml);
    return parseAnthropicHtml(html, {
      baseUrl: source.url,
      pathPrefix: source.pathPrefix || '/news/',
      sitemapDates,
      lab,
    });
  }

  if (source.type === 'xai-news-html') {
    const [html, sitemapXml] = await Promise.all([
      fetchText(source.url, { fixturesDir, fixtureName: source.fixture }),
      source.sitemapUrl
        ? fetchText(source.sitemapUrl, { fixturesDir, fixtureName: source.sitemapFixture }).catch(() => '')
        : Promise.resolve(''),
    ]);
    const sitemapDates = parseSitemapDates(sitemapXml);
    return parseXaiNewsHtml(html, {
      baseUrl: source.url,
      sitemapDates,
      lab,
    });
  }

  if (source.type === 'xai-release-notes-html') {
    const html = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
    return parseXaiReleaseNotesHtml(html, {
      canonicalBaseUrl: source.canonicalBaseUrl || source.url,
      lab,
      referenceYear: new Date().getUTCFullYear(),
    });
  }

  throw new Error(`Unknown source type: ${source.type}`);
}

async function main() {
  const args = parseArgs(process.argv);
  const configRaw = await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8');
  const config = JSON.parse(configRaw);

  const siteUrl = (process.env.SITE_URL || config.site.defaultBaseUrl).replace(/\/$/, '');
  const outDir = args.outDir;
  const feedsDir = join(outDir, 'feeds');
  await mkdir(feedsDir, { recursive: true });

  const labItemsMap = new Map();
  const allFilteredItems = [];
  const sourceErrors = [];

  console.log(`[generate] Site URL: ${siteUrl}`);
  if (args.fixturesDir) {
    console.log(`[generate] Using offline fixtures from: ${args.fixturesDir}`);
  }

  for (const lab of config.labs) {
    const rawLabItems = [];

    for (const source of lab.sources) {
      try {
        const extracted = await collectSourceItems(source, lab, { fixturesDir: args.fixturesDir });
        const sourceRe = source.requireTitleRegex ? new RegExp(source.requireTitleRegex, 'i') : null;
        const prefiltered = sourceRe ? extracted.filter((it) => sourceRe.test(it.title)) : extracted;
        console.log(
          `  ✓ [${lab.id}] ${source.label}: fetched ${extracted.length} raw items` +
            (sourceRe ? ` (${prefiltered.length} matched source title rule)` : '')
        );
        for (const item of prefiltered) {
          rawLabItems.push({ ...item, labHomepage: lab.homepage });
        }
      } catch (err) {
        const msg = `[${lab.id}] ${source.label} failed: ${err.message || err}`;
        console.error(`  ✗ ${msg}`);
        sourceErrors.push(msg);
      }
    }

    const filtered = [];
    for (const item of rawLabItems) {
      const result = evaluateFrontierRelevance(item, config.filter);
      if (result.keep) {
        filtered.push({
          ...item,
          relevanceScore: result.score,
          matchedTags: result.matchedTags,
        });
      }
    }

    const dedupedLabItems = sortAndDedupeItems(filtered, config.site.maxItemsPerLab || 30);
    console.log(
      `  → [${lab.id}] kept ${dedupedLabItems.length} frontier-relevant items (from ${rawLabItems.length} raw)`
    );

    if (args.strictAllLabs && dedupedLabItems.length === 0) {
      throw new Error(`Zero items extracted for lab "${lab.id}" in strict mode.`);
    }

    labItemsMap.set(lab.id, dedupedLabItems);
    allFilteredItems.push(...dedupedLabItems);

    // Write per-lab feeds (RSS 2.0, Atom 1.0, JSON Feed 1.1)
    const labOutputs = buildFeedOutputs({
      title: `${lab.name} — Frontier AI Models Feed`,
      description: `${lab.name} (${lab.tagline}) の新モデル・研究リリース更新フィード`,
      siteUrl,
      pageLink: lab.homepage,
      rssPath: `feeds/${lab.id}.xml`,
      atomPath: `feeds/${lab.id}.atom.xml`,
      jsonPath: `feeds/${lab.id}.json`,
      language: config.site.language || 'ja',
      items: dedupedLabItems,
      prefixLabName: false,
    });

    await Promise.all([
      writeFile(join(feedsDir, `${lab.id}.xml`), labOutputs.rss2, 'utf8'),
      writeFile(join(feedsDir, `${lab.id}.atom.xml`), labOutputs.atom1, 'utf8'),
      writeFile(join(feedsDir, `${lab.id}.json`), labOutputs.json1, 'utf8'),
    ]);
  }

  const combinedItems = sortAndDedupeItems(allFilteredItems, config.site.maxItemsCombined || 50);

  // Guard: never overwrite GitHub Pages with an empty feed if scraping broke across sources (Guide §2.3 & §3.6)
  const activeLabsCount = [...labItemsMap.values()].filter((arr) => arr.length > 0).length;
  if (combinedItems.length === 0 || activeLabsCount < 2) {
    throw new Error(
      `Safety guard triggered: only ${combinedItems.length} total items across ${activeLabsCount} labs. Aborting to prevent publishing an empty or broken feed.`
    );
  }

  const combinedOutputs = buildFeedOutputs({
    title: config.site.title,
    description: config.site.description,
    siteUrl,
    pageLink: `${siteUrl}/`,
    rssPath: 'feed.xml',
    atomPath: 'atom.xml',
    jsonPath: 'feed.json',
    language: config.site.language || 'ja',
    items: combinedItems,
    prefixLabName: true,
  });

  const opml = buildOpml({
    siteTitle: config.site.title,
    siteUrl,
    labs: config.labs,
    updatedDate: combinedOutputs.latestDate,
  });

  const indexHtml = buildIndexHtml({
    siteConfig: config.site,
    siteUrl,
    labs: config.labs,
    labItemsMap,
    combinedItems,
    latestDate: combinedOutputs.latestDate,
  });

  await Promise.all([
    writeFile(join(outDir, 'feed.xml'), combinedOutputs.rss2, 'utf8'),
    writeFile(join(outDir, 'atom.xml'), combinedOutputs.atom1, 'utf8'),
    writeFile(join(outDir, 'feed.json'), combinedOutputs.json1, 'utf8'),
    writeFile(join(outDir, 'feeds.opml'), opml, 'utf8'),
    writeFile(join(outDir, 'index.html'), indexHtml, 'utf8'),
  ]);

  console.log(
    `[generate] Done! Generated combined feed (${combinedItems.length} items across ${activeLabsCount}/${config.labs.length} labs), per-lab feeds, OPML, and index.html in ${outDir}`
  );
  if (sourceErrors.length > 0) {
    console.warn(`[generate] Completed with ${sourceErrors.length} partial source warning(s).`);
  }
}

main().catch((err) => {
  console.error('[generate] Fatal error:', err);
  process.exitCode = 1;
});
