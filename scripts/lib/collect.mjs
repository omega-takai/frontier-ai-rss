import { fetchText } from './http.mjs';
import {
  parseAnthropicHtml,
  parseGrokPortalHtml,
  parseSitemapDates,
  parseXaiNewsHtml,
  parseXaiReleaseNotesHtml,
  parseXmlFeed,
} from './parsers.mjs';
import { fetchRsshubRouteItems, getRsshubBaseUrl, isRsshubAvailable } from './rsshub.mjs';

/**
 * Fetch and parse raw items from a single configured source definition.
 * Supports:
 * - Direct official RSS/Atom (`type: "rss"`)
 * - Semantic HTML + Sitemap parsers (`anthropic-html`, `xai-news-html`, `xai-release-notes-html`)
 * - Self-hosted RSSHub container routes (`type: "rsshub"`)
 * - Automatic dual-path fallback via `source.rsshubFallbackRoute` when primary fails or yields 0 items
 */
export async function collectSourceItems(
  source,
  lab,
  { fixturesDir = null, requireRsshub = process.env.RSSHUB_REQUIRED === '1' } = {}
) {
  const rsshubBaseUrl = getRsshubBaseUrl();

  // Pure RSSHub route source
  if (source.type === 'rsshub') {
    if (fixturesDir && source.fixture) {
      const xml = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
      return { items: parseXmlFeed(xml, { baseUrl: source.url, lab }), via: 'fixture', skipped: false };
    }

    const available = await isRsshubAvailable(rsshubBaseUrl);
    if (!available) {
      if (requireRsshub) {
        throw new Error(
          `RSSHub sidecar is required (RSSHUB_REQUIRED=1) but unreachable at ${rsshubBaseUrl} for route ${source.rsshubRoute}`
        );
      }
      return { items: [], via: 'rsshub-skipped', skipped: true };
    }

    const items = await fetchRsshubRouteItems(source.rsshubRoute, lab, {
      canonicalSiteUrl: source.url,
      baseUrl: rsshubBaseUrl,
    });
    return { items, via: `rsshub:${source.rsshubRoute}`, skipped: false };
  }

  // Primary direct source with optional automatic RSSHub fallback
  let primaryError = null;
  let primaryItems = [];

  try {
    primaryItems = await collectPrimaryItems(source, lab, { fixturesDir });
  } catch (err) {
    primaryError = err;
  }

  if (!primaryError && primaryItems.length > 0) {
    return { items: primaryItems, via: 'primary', skipped: false };
  }

  // Attempt automatic fallback via self-hosted RSSHub container if configured
  if (!fixturesDir && source.rsshubFallbackRoute && (await isRsshubAvailable(rsshubBaseUrl))) {
    try {
      const fallbackItems = await fetchRsshubRouteItems(source.rsshubFallbackRoute, lab, {
        canonicalSiteUrl: source.url,
        baseUrl: rsshubBaseUrl,
      });
      if (fallbackItems.length > 0) {
        return {
          items: fallbackItems,
          via: `rsshub-fallback:${source.rsshubFallbackRoute}`,
          skipped: false,
          recoveredFromError: primaryError ? primaryError.message || String(primaryError) : '0 items from primary',
        };
      }
    } catch (fallbackErr) {
      if (primaryError) {
        throw new Error(
          `Primary failed (${primaryError.message || primaryError}); RSSHub fallback ${source.rsshubFallbackRoute} also failed (${fallbackErr.message || fallbackErr})`
        );
      }
    }
  }

  if (primaryError) {
    throw primaryError;
  }

  return { items: primaryItems, via: 'primary', skipped: false };
}

async function collectPrimaryItems(source, lab, { fixturesDir = null } = {}) {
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

  if (source.type === 'grok-portal-html') {
    const [html, sitemapXml] = await Promise.all([
      fetchText(source.url, { fixturesDir, fixtureName: source.fixture }),
      source.sitemapUrl
        ? fetchText(source.sitemapUrl, { fixturesDir, fixtureName: source.sitemapFixture }).catch(() => '')
        : Promise.resolve(''),
    ]);
    const sitemapDates = parseSitemapDates(sitemapXml);
    return parseGrokPortalHtml(html, {
      baseUrl: source.url,
      sitemapDates,
      mode: source.mode || 'news',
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
