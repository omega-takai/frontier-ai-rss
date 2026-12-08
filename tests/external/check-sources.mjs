import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectSourceItems } from '../../scripts/lib/collect.mjs';
import { evaluateFrontierRelevance } from '../../scripts/lib/filter.mjs';
import { canonicalOgpPageUrl, fetchPageOgp } from '../../scripts/lib/ogp.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '../..');

/**
 * External source health & DOM/RSS structure check (`pnpm run test:external`).
 * Writes `external-test-report.json` so GitHub Actions can comment on PRs or open/close alert Issues.
 */
async function main() {
  const reportPath = process.argv[2]
    ? resolve(process.argv[2])
    : join(ROOT_DIR, 'external-test-report.json');

  const config = JSON.parse(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));
  const results = [];
  const maxFutureMs = Date.now() + 48 * 60 * 60 * 1000;

  console.log('[external-test] Checking external RSS & HTML sources across all AI labs...');

  for (const lab of config.labs) {
    let labFilteredTotal = 0;
    let newestLabItem = null;

    for (const source of lab.sources) {
      const startedAt = Date.now();
      try {
        const extracted = await collectSourceItems(source, lab);
        const durationMs = Date.now() - startedAt;

        if (extracted.length === 0) {
          throw new Error('0 items extracted (possible HTML DOM or RSS structure change)');
        }

        // Validate extracted item integrity
        for (const item of extracted) {
          if (!item.title) throw new Error(`Empty title on item ${item.url}`);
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
          `  ✅ [${lab.id}] ${source.label}: ${extracted.length} raw / ${kept.length} kept (${durationMs}ms)`
        );
        results.push({
          labId: lab.id,
          labName: lab.name,
          sourceLabel: source.label,
          sourceUrl: source.url,
          status: 'passed',
          rawCount: extracted.length,
          keptCount: kept.length,
          durationMs,
          error: null,
        });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const message = err.message || String(err);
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

    // Lab-level post-filter check & OGP spot check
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
        // OGP failure is logged as warning, does not fail primary feed health
        console.warn(`  ⚠️  [${lab.id}] OGP spot check warning on ${targetUrl}: ${err.message || err}`);
      }
    }
  }

  const passedCount = results.filter((r) => r.status === 'passed').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;

  const report = {
    generatedAt: new Date().toISOString(),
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

main().catch((err) => {
  console.error('[external-test] Fatal error:', err);
  process.exitCode = 1;
});
