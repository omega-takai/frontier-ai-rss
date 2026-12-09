import { fetchText } from './http.mjs';
import { parseXmlFeed } from './parsers.mjs';

const DEFAULT_RSSHUB_BASE_URL = 'http://127.0.0.1:1200';
const availabilityCache = new Map();

export function getRsshubBaseUrl() {
  return (process.env.RSSHUB_BASE_URL || DEFAULT_RSSHUB_BASE_URL).replace(/\/$/, '');
}

export function buildRsshubFeedUrl(routePath, baseUrl = getRsshubBaseUrl()) {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const cleanRoute = routePath.startsWith('/') ? routePath : `/${routePath}`;
  const separator = cleanRoute.includes('?') ? '&' : '?';
  return `${cleanBase}${cleanRoute}${separator}limit=30`;
}

/**
 * Probe whether the local/sidecar RSSHub container is reachable (cached per baseUrl).
 */
export async function isRsshubAvailable(baseUrl = getRsshubBaseUrl()) {
  const cleanBase = baseUrl.replace(/\/$/, '');
  if (availabilityCache.has(cleanBase)) {
    return availabilityCache.get(cleanBase);
  }

  for (const probePath of ['/healthz', '/']) {
    try {
      const res = await fetch(`${cleanBase}${probePath}`, {
        headers: { 'User-Agent': 'FrontierAI-RSS-Generator/1.0' },
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        availabilityCache.set(cleanBase, true);
        return true;
      }
    } catch {
      // ignore probe failure
    }
  }

  availabilityCache.set(cleanBase, false);
  return false;
}

/**
 * Reset cached availability (used in unit tests).
 */
export function resetRsshubAvailabilityCache() {
  availabilityCache.clear();
}

/**
 * Fetch and parse items from a self-hosted RSSHub route.
 */
export async function fetchRsshubRouteItems(routePath, lab, { canonicalSiteUrl = null, baseUrl = getRsshubBaseUrl(), timeoutMs = 20000 } = {}) {
  const feedUrl = buildRsshubFeedUrl(routePath, baseUrl);
  const xml = await fetchText(feedUrl, { timeoutMs });
  return parseXmlFeed(xml, {
    baseUrl: canonicalSiteUrl || baseUrl,
    lab,
  });
}
