import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectSourceItems } from './lib/collect.ts';
import { evaluateFrontierRelevance } from './lib/filter.ts';
import { enrichItemsWithOgp } from './lib/ogp.ts';
import { buildFeedOutputs, buildOpml, sortAndDedupeItems } from './lib/render-feeds.ts';
import { buildIndexHtml, buildLabsHtml } from './lib/render-html.ts';
import { buildStepSummaryMarkdown, detectNewItems, loadPreviousBaseline } from './lib/summary.ts';
import { parseSourcesConfig, type FeedItem, type LabSourceStats } from './lib/types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

interface GenerateCliArgs {
  fixturesDir: string | null;
  outDir: string;
  prevDir: string | null;
  summaryFile: string | null;
  cacheFile: string;
  skipOgp: boolean;
  requireRsshub: boolean;
  strictAllLabs: boolean;
}

function parseArgs(argv: string[]): GenerateCliArgs {
  const args: GenerateCliArgs = {
    fixturesDir: null,
    outDir: join(ROOT_DIR, 'public'),
    prevDir: null,
    summaryFile: process.env.GITHUB_STEP_SUMMARY || null,
    cacheFile: join(ROOT_DIR, '.cache', 'ogp-cache.json'),
    skipOgp: false,
    requireRsshub: process.env.RSSHUB_REQUIRED === '1',
    strictAllLabs: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--fixtures' && argv[i + 1]) {
      args.fixturesDir = resolve(argv[++i]);
    } else if (arg === '--out' && argv[i + 1]) {
      args.outDir = resolve(argv[++i]);
    } else if (arg === '--prev-dir' && argv[i + 1]) {
      args.prevDir = resolve(argv[++i]);
    } else if (arg === '--summary-file' && argv[i + 1]) {
      args.summaryFile = resolve(argv[++i]);
    } else if (arg === '--cache-file' && argv[i + 1]) {
      args.cacheFile = resolve(argv[++i]);
    } else if (arg === '--no-ogp') {
      args.skipOgp = true;
    } else if (arg === '--require-rsshub') {
      args.requireRsshub = true;
    } else if (arg === '--strict-all-labs') {
      args.strictAllLabs = true;
    }
  }
  return args;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const configRaw = await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8');
  const config = parseSourcesConfig(configRaw);

  const siteUrl = (process.env.SITE_URL || config.site.defaultBaseUrl).replace(/\/$/, '');
  const outDir = args.outDir;

  // Capture previously published feed items (before overwriting outDir) to detect newly added articles
  const baseline = await loadPreviousBaseline({
    siteUrl,
    labs: config.labs,
    prevDir: args.prevDir,
    outDir,
    skipRemote: Boolean(args.fixturesDir),
  });

  const feedsDir = join(outDir, 'feeds');
  const labsPageDir = join(outDir, 'labs');
  await Promise.all([
    mkdir(feedsDir, { recursive: true }),
    mkdir(labsPageDir, { recursive: true }),
  ]);

  const labItemsMap = new Map<string, FeedItem[]>();
  const labSourceStatsMap = new Map<string, LabSourceStats>();
  const allFilteredItems: FeedItem[] = [];
  const sourceErrors: string[] = [];
  const sourceWarnings: string[] = [];

  console.log(`[generate] Site URL: ${siteUrl}`);
  if (args.fixturesDir) {
    console.log(`[generate] Using offline fixtures from: ${args.fixturesDir}`);
  }

  for (const lab of config.labs) {
    const rawLabItems: FeedItem[] = [];
    const labStats: LabSourceStats = {
      total: lab.sources.length,
      ok: 0,
      fallback: 0,
      failed: 0,
      skipped: 0,
    };

    for (const source of lab.sources) {
      try {
        const collected = await collectSourceItems(source, lab, {
          fixturesDir: args.fixturesDir,
          requireRsshub: args.requireRsshub,
        });
        if (collected.skipped) {
          labStats.skipped++;
          console.log(
            `  ↷ [${lab.id}] ${source.label}: skipped (local RSSHub sidecar not running; active in GitHub Actions)`
          );
          continue;
        }
        labStats.ok++;
        if (collected.recoveredFromError) {
          labStats.fallback++;
          const warnMsg = `[${lab.id}] ${source.label}: recovered via ${collected.via} (primary issue: ${collected.recoveredFromError})`;
          console.warn(`  ⚠️ ${warnMsg}`);
          sourceWarnings.push(warnMsg);
        }

        const extracted = collected.items;
        const sourceRe = source.requireTitleRegex ? new RegExp(source.requireTitleRegex, 'i') : null;
        const prefiltered = sourceRe ? extracted.filter((it) => sourceRe.test(it.title)) : extracted;
        console.log(
          `  ✓ [${lab.id}] ${source.label} [${collected.via}]: fetched ${extracted.length} raw items` +
            (sourceRe ? ` (${prefiltered.length} matched source title rule)` : '')
        );
        for (const item of prefiltered) {
          rawLabItems.push({ ...item, labHomepage: lab.homepage });
        }
      } catch (err) {
        labStats.failed++;
        const msg = `[${lab.id}] ${source.label} failed: ${formatError(err)}`;
        console.error(`  ✗ ${msg}`);
        sourceErrors.push(msg);
        sourceWarnings.push(msg);
      }
    }

    labSourceStatsMap.set(lab.id, labStats);

    const filtered: FeedItem[] = [];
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
  }

  // Enrich filtered items across all labs with OGP images & missing descriptions (cached in .cache/ogp-cache.json)
  if (!args.fixturesDir && !args.skipOgp) {
    const ogpStats = await enrichItemsWithOgp(allFilteredItems, {
      cacheFile: args.cacheFile,
      concurrency: 6,
      maxAgeDays: 30,
    });
    console.log(
      `[ogp] Enriched ${ogpStats.enrichedImages} images & ${ogpStats.enrichedSummaries} summaries ` +
        `(fetched ${ogpStats.fetchedPages} pages, errors ${ogpStats.fetchErrors}, pruned ${ogpStats.prunedEntries} stale entries)`
    );
  }

  // Write per-lab feeds (RSS 2.0, Atom 1.0, JSON Feed 1.1) after OGP enrichment
  for (const lab of config.labs) {
    const dedupedLabItems = labItemsMap.get(lab.id) || [];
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

  const [indexHtml, labsHtml] = await Promise.all([
    buildIndexHtml({
      siteConfig: config.site,
      siteUrl,
      labs: config.labs,
      combinedItems,
      latestDate: combinedOutputs.latestDate,
    }),
    buildLabsHtml({
      siteConfig: config.site,
      siteUrl,
      labs: config.labs,
      labItemsMap,
    }),
  ]);

  await Promise.all([
    writeFile(join(outDir, 'feed.xml'), combinedOutputs.rss2, 'utf8'),
    writeFile(join(outDir, 'atom.xml'), combinedOutputs.atom1, 'utf8'),
    writeFile(join(outDir, 'feed.json'), combinedOutputs.json1, 'utf8'),
    writeFile(join(outDir, 'feeds.opml'), opml, 'utf8'),
    writeFile(join(outDir, 'index.html'), indexHtml, 'utf8'),
    writeFile(join(labsPageDir, 'index.html'), labsHtml, 'utf8'),
  ]);

  const diffResult = detectNewItems({
    labs: config.labs,
    labItemsMap,
    baseline,
    maxItemsPerLab: config.site.maxItemsPerLab || 30,
  });

  if (!diffResult.hasBaseline) {
    console.log('[summary] Baseline feed not found (initial generation).');
  } else if (diffResult.allNewItems.length > 0) {
    console.log(`[summary] New articles detected: +${diffResult.allNewItems.length} (source: ${baseline.source})`);
  } else {
    console.log(`[summary] No new articles since previous feed (source: ${baseline.source}).`);
  }

  if (args.summaryFile) {
    const summaryMarkdown = buildStepSummaryMarkdown({
      siteUrl,
      labs: config.labs,
      labItemsMap,
      labSourceStatsMap,
      combinedItems,
      latestDate: combinedOutputs.latestDate,
      diffResult,
      sourceWarnings,
    });
    await appendFile(args.summaryFile, summaryMarkdown, 'utf8');
    console.log(`[summary] Wrote GitHub Step Summary to ${args.summaryFile}`);
  }

  console.log(
    `[generate] Done! Generated combined feed (${combinedItems.length} items across ${activeLabsCount}/${config.labs.length} labs), per-lab feeds, OPML, and index.html in ${outDir}`
  );
  if (sourceErrors.length > 0) {
    console.warn(`[generate] Completed with ${sourceErrors.length} partial source warning(s).`);
  }
}

main().catch(async (err: unknown) => {
  console.error('[generate] Fatal error:', err);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const errMd = `## ❌ フィード生成エラー\n\n\`\`\`text\n${formatError(err)}\n\`\`\`\n`;
    await appendFile(process.env.GITHUB_STEP_SUMMARY, errMd, 'utf8').catch(() => {});
  }
  process.exitCode = 1;
});
