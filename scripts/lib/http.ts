import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const USER_AGENT =
  'FrontierAI-RSS-Generator/1.0 (+https://github.com/; static scheduled RSS aggregator)';

const memoryCache = new Map<string, string>();

export interface FetchTextOptions {
  fixturesDir?: string | null;
  fixtureName?: string | null;
  timeoutMs?: number;
}

/**
 * Fetch text from a URL with exponential backoff retry (max 2 retries),
 * or read from a local fixture directory when offline testing is enabled.
 */
export async function fetchText(
  url: string,
  { fixturesDir = null, fixtureName = null, timeoutMs = 15000 }: FetchTextOptions = {}
): Promise<string> {
  const cacheKey = fixturesDir && fixtureName ? `fixture:${fixtureName}` : `url:${url}`;
  const cached = memoryCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  if (fixturesDir && fixtureName) {
    const filePath = join(fixturesDir, fixtureName);
    const content = await readFile(filePath, 'utf8');
    memoryCache.set(cacheKey, content);
    return content;
  }

  const maxAttempts = 3;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept:
            'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
      }

      const text = await response.text();
      memoryCache.set(cacheKey, text);
      return text;
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) {
        const delayMs = 800 * 2 ** (attempt - 1);
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
