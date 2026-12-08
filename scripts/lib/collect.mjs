import { fetchText } from './http.mjs';
import {
  parseAnthropicHtml,
  parseSitemapDates,
  parseXaiNewsHtml,
  parseXaiReleaseNotesHtml,
  parseXmlFeed,
} from './parsers.mjs';

/**
 * Fetch and parse raw items from a single configured source definition.
 */
export async function collectSourceItems(source, lab, { fixturesDir = null } = {}) {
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
