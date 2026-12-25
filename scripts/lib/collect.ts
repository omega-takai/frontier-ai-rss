import { fetchText } from './http.ts';
import {
  parseAnthropicHtml,
  parseAwsReleaseNotesHtml,
  parseGeminiApiChangelog,
  parseGeminiReleaseNotesHtml,
  parseGoogleWorkspaceBlogHtml,
  parseGrokPortalHtml,
  parseMetaAiBlogHtml,
  parseSitemapDates,
  parseXaiNewsHtml,
  parseXaiReleaseNotesHtml,
  parseXmlFeed,
} from './parsers.ts';
import { fetchRsshubRouteItems, getRsshubBaseUrl, isRsshubAvailable } from './rsshub.ts';
import type { CollectResult, FeedItem, LabSummary, SourceConfig } from './types.ts';

export interface CollectSourceOptions {
  fixturesDir?: string | null;
  requireRsshub?: boolean;
}

type PrimarySourceConfig = Exclude<SourceConfig, { type: 'rsshub' }>;

interface HtmlWithSitemapSource {
  url: string;
  fixture?: string;
  sitemapUrl?: string;
  sitemapFixture?: string;
}

async function fetchHtmlWithSitemap(
  source: HtmlWithSitemapSource,
  fixturesDir: string | null
): Promise<{ html: string; sitemapDates: Map<string, Date> }> {
  const [html, sitemapXml] = await Promise.all([
    fetchText(source.url, { fixturesDir, fixtureName: source.fixture }),
    source.sitemapUrl
      ? fetchText(source.sitemapUrl, { fixturesDir, fixtureName: source.sitemapFixture }).catch(() => '')
      : Promise.resolve(''),
  ]);
  return { html, sitemapDates: parseSitemapDates(sitemapXml) };
}

type PrimaryCollectorMap = {
  [K in PrimarySourceConfig['type']]: (
    source: Extract<PrimarySourceConfig, { type: K }>,
    lab: LabSummary,
    fixturesDir: string | null
  ) => Promise<FeedItem[]>;
};

const PRIMARY_COLLECTORS: PrimaryCollectorMap = {
  rss: async (source, lab, fixturesDir) => {
    const xml = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
    return parseXmlFeed(xml, { baseUrl: source.url, lab });
  },
  'anthropic-html': async (source, lab, fixturesDir) => {
    const { html, sitemapDates } = await fetchHtmlWithSitemap(source, fixturesDir);
    return parseAnthropicHtml(html, {
      baseUrl: source.url,
      pathPrefix: source.pathPrefix || '/news/',
      sitemapDates,
      lab,
    });
  },
  'grok-portal-html': async (source, lab, fixturesDir) => {
    const { html, sitemapDates } = await fetchHtmlWithSitemap(source, fixturesDir);
    return parseGrokPortalHtml(html, {
      baseUrl: source.url,
      sitemapDates,
      mode: source.mode || 'news',
      lab,
    });
  },
  'xai-news-html': async (source, lab, fixturesDir) => {
    const { html, sitemapDates } = await fetchHtmlWithSitemap(source, fixturesDir);
    return parseXaiNewsHtml(html, {
      baseUrl: source.url,
      sitemapDates,
      lab,
    });
  },
  'xai-release-notes-html': async (source, lab, fixturesDir) => {
    const html = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
    return parseXaiReleaseNotesHtml(html, {
      canonicalBaseUrl: source.canonicalBaseUrl || source.url,
      lab,
      referenceYear: new Date().getUTCFullYear(),
    });
  },
  'google-workspace-blog-html': async (source, lab, fixturesDir) => {
    const { html, sitemapDates } = await fetchHtmlWithSitemap(source, fixturesDir);
    return parseGoogleWorkspaceBlogHtml(html, {
      baseUrl: source.url,
      sitemapDates,
      lab,
    });
  },
  'meta-ai-blog-html': async (source, lab, fixturesDir) => {
    const { html, sitemapDates } = await fetchHtmlWithSitemap(source, fixturesDir);
    return parseMetaAiBlogHtml(html, {
      baseUrl: source.url,
      sitemapDates,
      lab,
    });
  },
  'gemini-release-notes-html': async (source, lab, fixturesDir) => {
    const html = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
    return parseGeminiReleaseNotesHtml(html, {
      canonicalBaseUrl: source.canonicalBaseUrl || source.url,
      lab,
    });
  },
  'gemini-api-changelog': async (source, lab, fixturesDir) => {
    const raw = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
    return parseGeminiApiChangelog(raw, {
      canonicalBaseUrl: source.canonicalBaseUrl || source.url,
      lab,
    });
  },
  'aws-release-notes-html': async (source, lab, fixturesDir) => {
    const html = await fetchText(source.url, { fixturesDir, fixtureName: source.fixture });
    return parseAwsReleaseNotesHtml(html, {
      canonicalBaseUrl: source.canonicalBaseUrl || source.url,
      lab,
    });
  },
};

/**
 * Fetch and parse raw items from a single configured source definition.
 * Supports:
 * - Direct official RSS/Atom (`type: "rss"`)
 * - Semantic HTML + Sitemap parsers (`anthropic-html`, `grok-portal-html`, `xai-news-html`, `xai-release-notes-html`, `google-workspace-blog-html`, `meta-ai-blog-html`, `gemini-release-notes-html`)
 * - Self-hosted RSSHub container routes (`type: "rsshub"`)
 * - Automatic dual-path fallback via `source.rsshubFallbackRoute` when primary fails or yields 0 items
 */
export async function collectSourceItems(
  source: SourceConfig,
  lab: LabSummary,
  { fixturesDir = null, requireRsshub = process.env.RSSHUB_REQUIRED === '1' }: CollectSourceOptions = {}
): Promise<CollectResult> {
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
  let primaryError: unknown = null;
  let primaryItems: FeedItem[] = [];

  try {
    primaryItems = await collectPrimaryItems(source, lab, fixturesDir);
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
          recoveredFromError: primaryError ? formatError(primaryError) : '0 items from primary',
        };
      }
    } catch (fallbackErr) {
      if (primaryError) {
        throw new Error(
          `Primary failed (${formatError(primaryError)}); RSSHub fallback ${source.rsshubFallbackRoute} also failed (${formatError(fallbackErr)})`
        );
      }
    }
  }

  if (primaryError) {
    throw primaryError instanceof Error ? primaryError : new Error(formatError(primaryError));
  }

  return { items: primaryItems, via: 'primary', skipped: false };
}

function collectPrimaryItems<K extends PrimarySourceConfig['type']>(
  source: Extract<PrimarySourceConfig, { type: K }>,
  lab: LabSummary,
  fixturesDir: string | null
): Promise<FeedItem[]> {
  const collector = PRIMARY_COLLECTORS[source.type] as (
    s: Extract<PrimarySourceConfig, { type: K }>,
    l: LabSummary,
    f: string | null
  ) => Promise<FeedItem[]>;
  return collector(source, lab, fixturesDir);
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
