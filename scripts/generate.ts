import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectSourceItems } from './lib/collect.ts';
import { evaluateFrontierRelevance } from './lib/filter.ts';
import { enrichItemsWithOgp } from './lib/ogp.ts';
import {
  buildFeedOutputs,
  buildOpml,
  clampFuturePublishedAt,
  filterItemsByRetention,
  isFarFuturePublishedAt,
  sortAndDedupeItems,
} from './lib/render-feeds.ts';
import { buildIndexHtml, buildLabsHtml } from './lib/render-html.ts';
import {
  buildStepSummaryMarkdown,
  detectNewItems,
  loadPreviousBaseline,
  restoreLabItemsFromBaseline,
} from './lib/summary.ts';
import { seedTranslationsFromDeployedFeeds, translateItemsToJapanese } from './lib/translate.ts';
import { parseSourcesConfig, type FeedItem, type LabSourceStats, type TranslationStats } from './lib/types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

interface GenerateCliArgs {
  fixturesDir: string | null;
  outDir: string;
  prevDir: string | null;
  summaryFile: string | null;
  cacheFile: string;
  translationCacheFile: string;
  skipOgp: boolean;
  skipTranslate: boolean;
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
    translationCacheFile: join(ROOT_DIR, '.cache', 'translation-cache.json'),
    skipOgp: false,
    skipTranslate: false,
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
    } else if (arg === '--translation-cache-file' && argv[i + 1]) {
      args.translationCacheFile = resolve(argv[++i]);
    } else if (arg === '--no-ogp') {
      args.skipOgp = true;
    } else if (arg === '--no-translate') {
      args.skipTranslate = true;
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

  const nowMs = Date.now();
  const checkedAt = new Date(nowMs);
  const retentionDays = config.site.retentionDays;
  const maxItemsPerLab = config.site.maxItemsPerLab || 100;
  const maxItemsCombined = config.site.maxItemsCombined || 250;
  const cacheMaxAgeDays = retentionDays ? Math.max(retentionDays + 10, 60) : 60;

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
      // 48時間を超える異常な未来日付は「今日の新着」に丸め込まず警告ログを出して除外する
      if (isFarFuturePublishedAt(item.publishedAt, nowMs)) {
        const warnMsg = `[${lab.id}] Skipped far-future item (>48h ahead): "${item.title}" (${item.publishedAt.toISOString()})`;
        console.warn(`  ⚠️ ${warnMsg}`);
        sourceWarnings.push(warnMsg);
        continue;
      }
      const result = evaluateFrontierRelevance(item, config.filter);
      if (result.keep) {
        filtered.push({
          ...item,
          relevanceScore: result.score,
          matchedTags: result.matchedTags,
        });
      }
    }

    let dedupedLabItems = filterItemsByRetention(
      sortAndDedupeItems(filtered, maxItemsPerLab),
      { retentionDays, nowMs, minFallbackItems: 3 }
    );

    // Fail-soft protection: if a lab experienced source failures and ended up with 0 items,
    // retain previously published baseline items instead of overwriting the lab feed with an empty list.
    if (dedupedLabItems.length === 0 && labStats.failed > 0 && !args.strictAllLabs) {
      const restored = await restoreLabItemsFromBaseline(lab, {
        siteUrl,
        prevDir: args.prevDir,
        outDir,
        skipRemote: Boolean(args.fixturesDir),
      });
      if (restored.length > 0) {
        dedupedLabItems = restored.slice(0, maxItemsPerLab);
        const warnMsg = `[${lab.id}] All sources failed or yielded 0 items; preserved ${dedupedLabItems.length} items from previous published baseline`;
        console.warn(`  🛡️ ${warnMsg}`);
        sourceWarnings.push(warnMsg);
      }
    }

    console.log(
      `  → [${lab.id}] kept ${dedupedLabItems.length} frontier-relevant items (from ${rawLabItems.length} raw)`
    );

    if (args.strictAllLabs && dedupedLabItems.length === 0) {
      throw new Error(`Zero items extracted for lab "${lab.id}" in strict mode.`);
    }

    labItemsMap.set(lab.id, dedupedLabItems);
    allFilteredItems.push(...dedupedLabItems);
  }

  // Enrich filtered items across all labs with OGP images, missing descriptions & precise dates (cached in .cache/ogp-cache.json)
  if (!args.fixturesDir && !args.skipOgp) {
    const ogpStats = await enrichItemsWithOgp(allFilteredItems, {
      cacheFile: args.cacheFile,
      concurrency: 6,
      maxAgeDays: cacheMaxAgeDays,
    });
    console.log(
      `[ogp] Enriched ${ogpStats.enrichedImages} images, ${ogpStats.enrichedSummaries} summaries & ${ogpStats.enrichedDates ?? 0} dates ` +
        `(fetched ${ogpStats.fetchedPages} pages, errors ${ogpStats.fetchErrors}, pruned ${ogpStats.prunedEntries} stale entries)`
    );
  }

  // Clamp any future timestamps and re-sort per-lab lists after OGP date enrichment
  for (const item of allFilteredItems) {
    item.publishedAt = clampFuturePublishedAt(item.publishedAt, nowMs);
  }
  for (const [labId, labItems] of labItemsMap.entries()) {
    labItemsMap.set(
      labId,
      filterItemsByRetention(
        sortAndDedupeItems(labItems, maxItemsPerLab, undefined, nowMs),
        { retentionDays, nowMs, minFallbackItems: 3 }
      )
    );
  }

  // Translate new/changed items to Japanese via cached Gemini 3.5 Flash-Lite API (fails open to English on error)
  let translationStats: TranslationStats | null = null;
  if (!args.fixturesDir && !args.skipTranslate) {
    const seededEntries = await seedTranslationsFromDeployedFeeds({
      siteUrl,
      labs: config.labs,
      prevDir: args.prevDir,
      outDir,
      skipRemote: Boolean(args.fixturesDir),
    });
    translationStats = await translateItemsToJapanese(allFilteredItems, {
      cacheFile: args.translationCacheFile,
      seededEntries,
      maxAgeDays: cacheMaxAgeDays,
    });
    console.log(
      `[translate] model=${translationStats.model} enabled=${translationStats.enabled} ` +
        `translated=${translationStats.translatedCount} cacheHits=${translationStats.cacheHits} ` +
        `apiCalls=${translationStats.apiCalls} errors=${translationStats.errorCount} pruned=${translationStats.prunedEntries}`
    );
  }

  // Write per-lab feeds in both English (`feeds/<id>.*`) and Japanese (`feeds/<id>.ja.*`)
  for (const lab of config.labs) {
    const dedupedLabItems = labItemsMap.get(lab.id) || [];
    const labEnOutputs = buildFeedOutputs({
      title: `${lab.name} — Frontier AI RSS Hub`,
      description: `${lab.name} (${lab.tagline}) — Model, API & Release Updates`,
      siteUrl,
      pageLink: lab.homepage,
      rssPath: `feeds/${lab.id}.xml`,
      atomPath: `feeds/${lab.id}.atom.xml`,
      jsonPath: `feeds/${lab.id}.json`,
      feedLanguage: 'en',
      language: 'en',
      items: dedupedLabItems,
      prefixLabName: false,
    });
    const labJaOutputs = buildFeedOutputs({
      title: `${lab.name} — Frontier AI RSS Hub (日本語)`,
      description: `${lab.name} (${lab.tagline}) の新モデル・製品・開発者向けリリース更新フィード`,
      siteUrl,
      pageLink: lab.homepage,
      rssPath: `feeds/${lab.id}.ja.xml`,
      atomPath: `feeds/${lab.id}.ja.atom.xml`,
      jsonPath: `feeds/${lab.id}.ja.json`,
      feedLanguage: 'ja',
      language: 'ja',
      items: dedupedLabItems,
      prefixLabName: false,
    });

    await Promise.all([
      writeFile(join(feedsDir, `${lab.id}.xml`), labEnOutputs.rss2, 'utf8'),
      writeFile(join(feedsDir, `${lab.id}.atom.xml`), labEnOutputs.atom1, 'utf8'),
      writeFile(join(feedsDir, `${lab.id}.json`), labEnOutputs.json1, 'utf8'),
      writeFile(join(feedsDir, `${lab.id}.ja.xml`), labJaOutputs.rss2, 'utf8'),
      writeFile(join(feedsDir, `${lab.id}.ja.atom.xml`), labJaOutputs.atom1, 'utf8'),
      writeFile(join(feedsDir, `${lab.id}.ja.json`), labJaOutputs.json1, 'utf8'),
    ]);
  }

  const combinedItems = sortAndDedupeItems(
    allFilteredItems,
    maxItemsCombined,
    config.site.maxItemsPerLabCombined,
    nowMs
  );

  // Guard: never overwrite GitHub Pages with an empty feed if scraping broke across sources (Guide §2.3 & §3.6)
  const activeLabsCount = [...labItemsMap.values()].filter((arr) => arr.length > 0).length;
  if (combinedItems.length === 0 || activeLabsCount < 2) {
    throw new Error(
      `Safety guard triggered: only ${combinedItems.length} total items across ${activeLabsCount} labs. Aborting to prevent publishing an empty or broken feed.`
    );
  }

  const combinedEnOutputs = buildFeedOutputs({
    title: config.site.title,
    description: config.site.description,
    siteUrl,
    pageLink: `${siteUrl}/`,
    rssPath: 'feed.xml',
    atomPath: 'atom.xml',
    jsonPath: 'feed.json',
    feedLanguage: 'en',
    language: 'en',
    items: combinedItems,
    prefixLabName: true,
  });

  const combinedJaOutputs = buildFeedOutputs({
    title: `${config.site.title} (日本語)`,
    description: config.site.description,
    siteUrl,
    pageLink: `${siteUrl}/`,
    rssPath: 'feed.ja.xml',
    atomPath: 'atom.ja.xml',
    jsonPath: 'feed.ja.json',
    feedLanguage: 'ja',
    language: 'ja',
    items: combinedItems,
    prefixLabName: true,
  });

  const opmlEn = buildOpml({
    siteTitle: config.site.title,
    siteUrl,
    labs: config.labs,
    updatedDate: combinedEnOutputs.latestDate,
    feedLanguage: 'en',
  });

  const opmlJa = buildOpml({
    siteTitle: config.site.title,
    siteUrl,
    labs: config.labs,
    updatedDate: combinedJaOutputs.latestDate,
    feedLanguage: 'ja',
  });

  const [indexHtml, labsHtml] = await Promise.all([
    buildIndexHtml({
      siteConfig: config.site,
      siteUrl,
      labs: config.labs,
      combinedItems,
      latestDate: combinedEnOutputs.latestDate,
      checkedAt,
      excludedCategories: config.filter.excludeCategories,
      benchmarks: config.benchmarks,
    }),
    buildLabsHtml({
      siteConfig: config.site,
      siteUrl,
      labs: config.labs,
      labItemsMap,
      checkedAt,
      excludedCategories: config.filter.excludeCategories,
      benchmarks: config.benchmarks,
    }),
  ]);

  await Promise.all([
    writeFile(join(outDir, 'feed.xml'), combinedEnOutputs.rss2, 'utf8'),
    writeFile(join(outDir, 'atom.xml'), combinedEnOutputs.atom1, 'utf8'),
    writeFile(join(outDir, 'feed.json'), combinedEnOutputs.json1, 'utf8'),
    writeFile(join(outDir, 'feeds.opml'), opmlEn, 'utf8'),
    writeFile(join(outDir, 'feed.ja.xml'), combinedJaOutputs.rss2, 'utf8'),
    writeFile(join(outDir, 'atom.ja.xml'), combinedJaOutputs.atom1, 'utf8'),
    writeFile(join(outDir, 'feed.ja.json'), combinedJaOutputs.json1, 'utf8'),
    writeFile(join(outDir, 'feeds.ja.opml'), opmlJa, 'utf8'),
    writeFile(join(outDir, 'index.html'), indexHtml, 'utf8'),
    writeFile(join(labsPageDir, 'index.html'), labsHtml, 'utf8'),
    copyFile(join(ROOT_DIR, 'assets', 'og-image.png'), join(outDir, 'og-image.png')).catch(() => {}),
  ]);

  const diffResult = detectNewItems({
    labs: config.labs,
    labItemsMap,
    baseline,
    maxItemsPerLab,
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
      latestDate: combinedEnOutputs.latestDate,
      diffResult,
      sourceWarnings,
      translationStats,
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
