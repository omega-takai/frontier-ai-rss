import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const USER_AGENT =
  'FrontierAI-RSS-Generator/1.0 (+https://github.com/; static scheduled RSS aggregator)';

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap
const MAX_RETRY_AFTER_MS = 15_000;

const memoryCache = new Map<string, string>();

export interface FetchTextOptions {
  fixturesDir?: string | null;
  fixtureName?: string | null;
  timeoutMs?: number;
  maxBytes?: number;
}

class NonRetryableHttpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableHttpError';
  }
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? Math.min(delta, MAX_RETRY_AFTER_MS) : 0;
  }
  return null;
}

/**
 * Fetch text from a URL with exponential backoff retry (max 2 retries),
 * immediate fail-fast on permanent 4xx errors, `Retry-After` support for 429,
 * and a response size cap, or read from a local fixture directory when offline testing is enabled.
 */
export async function fetchText(
  url: string,
  { fixturesDir = null, fixtureName = null, timeoutMs = 15000, maxBytes = DEFAULT_MAX_BYTES }: FetchTextOptions = {}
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
    let retryDelayOverrideMs: number | null = null;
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
        const msg = `HTTP ${response.status} ${response.statusText} for ${url}`;
        // Permanent 4xx errors (except 408 Request Timeout & 429 Too Many Requests) should not be retried
        if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
          throw new NonRetryableHttpError(msg);
        }
        if (response.status === 429) {
          retryDelayOverrideMs = parseRetryAfterMs(response.headers.get('retry-after'));
        }
        throw new Error(msg);
      }

      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader) {
        const declaredBytes = Number(contentLengthHeader);
        if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
          throw new NonRetryableHttpError(
            `Response too large (${declaredBytes} bytes > ${maxBytes} bytes limit) for ${url}`
          );
        }
      }

      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        throw new NonRetryableHttpError(
          `Response body exceeded ${maxBytes} bytes limit for ${url}`
        );
      }

      memoryCache.set(cacheKey, text);
      return text;
    } catch (error) {
      lastError = error;
      if (error instanceof NonRetryableHttpError) {
        throw error;
      }
      if (attempt < maxAttempts) {
        const delayMs = retryDelayOverrideMs ?? 800 * 2 ** (attempt - 1);
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
