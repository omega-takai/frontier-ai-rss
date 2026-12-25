import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectSourceItems } from '../../scripts/lib/collect.ts';
import { evaluateFrontierRelevance } from '../../scripts/lib/filter.ts';
import { canonicalOgpPageUrl, fetchPageOgp } from '../../scripts/lib/ogp.ts';
import { fetchRsshubRouteItems, getRsshubBaseUrl, isRsshubAvailable } from '../../scripts/lib/rsshub.ts';
import {
  parseSourcesConfig,
  type ExternalCheckResult,
  type ExternalTestReport,
  type FeedItem,
} from '../../scripts/lib/types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '../..');

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * External source health & DOM/RSS/RSSHub structure check (`pnpm run test:external`).
 * Writes `external-test-report.json` so GitHub Actions can comment on PRs or open/close alert Issues.
 */
async function main(): Promise<void> {
  const reportPath = process.argv[2]
    ? resolve(process.argv[2])
    : join(ROOT_DIR, 'external-test-report.json');
  const requireRsshub = process.env.RSSHUB_REQUIRED === '1';
  const rsshubBaseUrl = getRsshubBaseUrl();
  const rsshubUp = await isRsshubAvailable(rsshubBaseUrl);

  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));
  const results: ExternalCheckResult[] = [];
  const maxFutureMs = Date.now() + 48 * 60 * 60 * 1000;

  console.log(
    `[external-test] Checking external RSS, HTML & RSSHub sources across all AI labs (RSSHub ${
      rsshubUp ? `UP at ${rsshubBaseUrl}` : 'not running locally'
    })...`
  );

  for (const lab of config.labs) {
    let labFilteredTotal = 0;
    let newestLabItem: FeedItem | null = null;

    for (const source of lab.sources) {
      const startedAt = Date.now();
      try {
        const collected = await collectSourceItems(source, lab, { requireRsshub });
        const durationMs = Date.now() - startedAt;

        if (collected.skipped) {
          console.log(`  ↷ [${lab.id}] ${source.label}: skipped locally (RSSHub sidecar not running)`);
          continue;
        }

        const extracted = collected.items;
        if (extracted.length === 0) {
          throw new Error('0 items extracted (possible HTML DOM or RSS structure change)');
        }

        for (const item of extracted) {
          if (!item.title) throw new Error(`Empty title on item ${item.url}`);
          if (item.title.includes('\uFFFD') || item.summary.includes('\uFFFD')) {
            throw new Error(`Replacement character (U+FFFD / mojibake) detected on "${item.title}"`);
          }
          if (!/^https?:\/\//i.test(item.url)) throw new Error(`Invalid URL: ${item.url}`);
          if (!(item.publishedAt instanceof Date) || Number.isNaN(item.publishedAt.getTime())) {
            throw new Error(`Invalid publishedAt date on "${item.title}"`);
          }
          if (item.publishedAt.getTime() > maxFutureMs) {
            throw new Error(`Future date (>48h) detected on "${item.title}": ${item.publishedAt.toISOString()}`);
          }
        }

        const sourceRe = source.requireTitleRegex ? new RegExp(source.requireTitleRegex, 'i') : null;
        const prefiltered = sourceRe ? extracted.filter((it) => sourceRe.test(it.title)) : extracted;
        const kept = prefiltered.filter((it) => evaluateFrontierRelevance(it, config.filter).keep);
        labFilteredTotal += kept.length;

        if (kept[0] && (!newestLabItem || kept[0].publishedAt > newestLabItem.publishedAt)) {
          newestLabItem = kept[0];
        }

        console.log(
          `  ✅ [${lab.id}] ${source.label} [${collected.via}]: ${extracted.length} raw / ${kept.length} kept (${durationMs}ms)`
        );
        results.push({
          labId: lab.id,
          labName: lab.name,
          sourceLabel: `${source.label} (${collected.via})`,
          sourceUrl: source.url,
          status: 'passed',
          rawCount: extracted.length,
          keptCount: kept.length,
          durationMs,
          error: null,
        });

        // Advisory verification of configured RSSHub fallback route when sidecar is active
        if (rsshubUp && source.rsshubFallbackRoute) {
          const fbStart = Date.now();
          try {
            const fbItems = await fetchRsshubRouteItems(source.rsshubFallbackRoute, lab, {
              canonicalSiteUrl: source.url,
              baseUrl: rsshubBaseUrl,
            });
            console.log(
              `  🛡️  [${lab.id}] RSSHub fallback ready (${source.rsshubFallbackRoute}): ${fbItems.length} items (${
                Date.now() - fbStart
              }ms)`
            );
          } catch (fbErr) {
            console.warn(
              `  ⚠️  [${lab.id}] RSSHub fallback route warning (${source.rsshubFallbackRoute}): ${formatError(fbErr)}`
            );
          }
        }
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const message = formatError(err);
        console.error(`  ❌ [${lab.id}] ${source.label} FAILED (${durationMs}ms): ${message}`);
        results.push({
          labId: lab.id,
          labName: lab.name,
          sourceLabel: source.label,
          sourceUrl: source.url,
          status: 'failed',
          rawCount: 0,
          keptCount: 0,
          durationMs,
          error: message,
        });
      }
    }

    if (labFilteredTotal === 0) {
      results.push({
        labId: lab.id,
        labName: lab.name,
        sourceLabel: `${lab.name} (Post-filter check)`,
        sourceUrl: lab.homepage,
        status: 'failed',
        rawCount: 0,
        keptCount: 0,
        durationMs: 0,
        error: '0 frontier-relevant items remained across all sources for this lab',
      });
    } else if (newestLabItem) {
      const startedAt = Date.now();
      const targetUrl = canonicalOgpPageUrl(newestLabItem.url);
      try {
        const ogp = await fetchPageOgp(targetUrl, { timeoutMs: 8000 });
        const durationMs = Date.now() - startedAt;
        console.log(
          `  🖼️  [${lab.id}] OGP check (${durationMs}ms): ${ogp.image ? 'image found' : 'reachable (no og:image)'}`
        );
      } catch (err) {
        console.warn(`  ⚠️  [${lab.id}] OGP spot check warning on ${targetUrl}: ${formatError(err)}`);
      }
    }
  }

  // Advisory health check for configured benchmark links (HTTP 403 treated as bot-protection warning)
  if (config.benchmarks && config.benchmarks.length > 0) {
    console.log(`[external-test] Checking ${config.benchmarks.length} benchmark links (advisory)...`);
    await Promise.all(
      config.benchmarks.map(async (bench) => {
        const startedAt = Date.now();
        try {
          const res = await fetch(bench.url, {
            method: 'HEAD',
            redirect: 'follow',
            signal: AbortSignal.timeout(8000),
          });
          const durationMs = Date.now() - startedAt;
          if (res.ok) {
            console.log(`  🔗 [benchmark] ${bench.name}: HTTP ${res.status} (${durationMs}ms)`);
          } else if (res.status === 403 || res.status === 405) {
            console.warn(
              `  ⚠️  [benchmark] ${bench.name}: HTTP ${res.status} (possible bot protection or HEAD unsupported) (${durationMs}ms)`
            );
          } else {
            console.warn(`  ⚠️  [benchmark] ${bench.name}: HTTP ${res.status} (${durationMs}ms)`);
          }
        } catch (err) {
          console.warn(`  ⚠️  [benchmark] ${bench.name} check warning: ${formatError(err)}`);
        }
      })
    );
  }

  const passedCount = results.filter((r) => r.status === 'passed').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;

  const report: ExternalTestReport = {
    generatedAt: new Date().toISOString(),
    rsshubSidecarActive: rsshubUp,
    totalChecks: results.length,
    passedChecks: passedCount,
    failedChecks: failedCount,
    results,
  };

  await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(
    `[external-test] Summary: ${passedCount}/${results.length} passed, ${failedCount} failed. Report written to ${reportPath}`
  );

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error('[external-test] Fatal error:', err);
  process.exitCode = 1;
});
