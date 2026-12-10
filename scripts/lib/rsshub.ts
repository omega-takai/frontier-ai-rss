import { fetchText } from './http.ts';
import { parseXmlFeed } from './parsers.ts';
import type { FeedItem, LabSummary } from './types.ts';

const DEFAULT_RSSHUB_BASE_URL = 'http://127.0.0.1:1200';
const availabilityCache = new Map<string, boolean>();

export function getRsshubBaseUrl(): string {
  return (process.env.RSSHUB_BASE_URL || DEFAULT_RSSHUB_BASE_URL).replace(/\/$/, '');
}

export function buildRsshubFeedUrl(routePath: string, baseUrl: string = getRsshubBaseUrl()): string {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const cleanRoute = routePath.startsWith('/') ? routePath : `/${routePath}`;
  const separator = cleanRoute.includes('?') ? '&' : '?';
  return `${cleanBase}${cleanRoute}${separator}limit=30`;
}

/**
 * Probe whether the local/sidecar RSSHub container is reachable (cached per baseUrl).
 */
export async function isRsshubAvailable(baseUrl: string = getRsshubBaseUrl()): Promise<boolean> {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const cached = availabilityCache.get(cleanBase);
  if (cached !== undefined) {
    return cached;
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
export function resetRsshubAvailabilityCache(): void {
  availabilityCache.clear();
}

export interface FetchRsshubRouteOptions {
  canonicalSiteUrl?: string | null;
  baseUrl?: string;
  timeoutMs?: number;
}

/**
 * Fetch and parse items from a self-hosted RSSHub route.
 */
export async function fetchRsshubRouteItems(
  routePath: string,
  lab: LabSummary,
  { canonicalSiteUrl = null, baseUrl = getRsshubBaseUrl(), timeoutMs = 20000 }: FetchRsshubRouteOptions = {}
): Promise<FeedItem[]> {
  const feedUrl = buildRsshubFeedUrl(routePath, baseUrl);
  const xml = await fetchText(feedUrl, { timeoutMs });
  return parseXmlFeed(xml, {
    baseUrl: canonicalSiteUrl || baseUrl,
    lab,
  });
}
