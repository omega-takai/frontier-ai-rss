import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GoogleGenAI } from '@google/genai';

import { cleanExcerpt } from './parsers.ts';
import type { FetchLike, SummaryLabInfo } from './summary.ts';
import { sanitizePlainText } from './text.ts';
import type {
  FeedItem,
  TranslationCacheEntry,
  TranslationCacheMap,
  TranslationStats,
} from './types.ts';

export const DEFAULT_TRANSLATE_MODEL = 'gemini-3.5-flash-lite';
export const TRANSLATION_PROMPT_VERSION = 2;
const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_MAX_AGE_DAYS = 60;
const MAX_JA_SUMMARY_LENGTH = 220;

// Detect broken mid-word Katakana + lowercase ASCII splits (e.g., "プロactive", "エコomic")
const MALFORMED_KATAKANA_ASCII_RE = /[\u30A1-\u30F6\u30FC][a-z]{2,}/;

/**
 * Returns true if a Japanese translation contains obvious token-splitting artifacts
 * such as Katakana immediately followed by lowercase ASCII letters within a single word.
 */
export function hasMalformedJapaneseTranslation(text: string | null | undefined): boolean {
  if (!text) return false;
  return MALFORMED_KATAKANA_ASCII_RE.test(text);
}

export interface TranslationBatchInput {
  index: number;
  lab: string;
  title: string;
  summary: string;
}

export interface TranslationBatchOutput {
  index: number;
  titleJa: string;
  summaryJa: string;
}

const TRANSLATION_SYSTEM_INSTRUCTION = [
  'You are a technical translator for Frontier AI news feeds read by Japanese AI engineers and researchers.',
  'Translate each item\'s English `title` and `summary` into clear, natural, accurate Japanese.',
  'Rules:',
  '- Keep proper nouns, model/product names, company names, benchmarks, acronyms, version numbers, and literal XML/code tags in their original English (e.g., OpenAI, GPT, o3, o4, Codex, Sora, ChatGPT, Anthropic, Claude, Opus, Sonnet, Haiku, Fable, Mythos, MCP, Google DeepMind, Gemini, Gemma, Genie, Veo, Imagen, Lyria, SynthID, Nano Banana, Antigravity, AlphaFold, Google Workspace, xAI, Grok, Grok Build, Grok Bot, Amazon Nova, Chronos, Bedrock, Trainium, Meta AI, Llama, Muse, SAM 2, SAM 3, DINO, FAIR, Mistral, Mixtral, Voxtral, Codestral, Devstral, Le Chat, API, SDK, <think>).',
  '- Never mix Katakana and Latin letters within a single word (e.g., write "プロアクティブな" or "エコノミック", NEVER "プロactiveな" or "エコomic").',
  '- For people\'s names (e.g., Dean Ball, Dario Amodei, Demis Hassabis), either keep the name in original English or transliterate accurately into Katakana (e.g., "ディーン・ボール" or "Dean Ball") — NEVER literally translate a person\'s surname into a common noun (e.g., never "ボール紙").',
  '- Do not add a trailing Japanese period (。) to `titleJa` unless the original English title ends with punctuation that calls for it.',
  '- Keep `summaryJa` concise and faithful to the source (at most ~220 characters; never invent facts not in the input).',
  '- Return one entry per input item with the exact matching `index`.',
].join('\n');

const TRANSLATION_BATCH_SCHEMA = {
  type: 'object',
  properties: {
    translations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer', description: 'Zero-based index matching the input item.' },
          titleJa: { type: 'string', description: 'Concise natural Japanese translation of title.' },
          summaryJa: { type: 'string', description: 'Concise natural Japanese translation of summary.' },
        },
        required: ['index', 'titleJa', 'summaryJa'],
      },
    },
  },
  required: ['translations'],
};

/**
 * Compute a short deterministic hash of prompt version + source title + summary
 * to invalidate stale cached translations when OGP enriches text or prompt rules improve.
 */
export function computeTranslationSourceHash(title: string, summary: string): string {
  const canonical = `v${TRANSLATION_PROMPT_VERSION}\n${sanitizePlainText(title)}\n${sanitizePlainText(summary)}`;
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/**
 * Remove expired or malformed entries from the rolling translation cache.
 */
export function pruneTranslationCacheEntries(
  entries: TranslationCacheMap | null | undefined,
  { maxAgeDays = DEFAULT_MAX_AGE_DAYS, nowMs = Date.now() }: { maxAgeDays?: number; nowMs?: number } = {}
): { entries: TranslationCacheMap; prunedCount: number } {
  const cutoff = nowMs - maxAgeDays * 24 * 60 * 60 * 1000;
  const next: TranslationCacheMap = {};
  let prunedCount = 0;

  for (const [key, val] of Object.entries(entries || {})) {
    if (
      !val ||
      typeof val.sourceHash !== 'string' ||
      typeof val.titleJa !== 'string' ||
      typeof val.summaryJa !== 'string' ||
      typeof val.translatedAt !== 'number' ||
      !val.titleJa.trim() ||
      hasMalformedJapaneseTranslation(val.titleJa) ||
      hasMalformedJapaneseTranslation(val.summaryJa) ||
      val.translatedAt < cutoff
    ) {
      prunedCount += 1;
      continue;
    }
    next[key] = val;
  }

  return { entries: next, prunedCount };
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function loadTranslationCache(
  cacheFile: string,
  { maxAgeDays = DEFAULT_MAX_AGE_DAYS, nowMs = Date.now() } = {}
): Promise<{ entries: TranslationCacheMap; prunedCount: number }> {
  try {
    const raw = await readFile(cacheFile, 'utf8');
    const parsed = JSON.parse(raw) as { entries?: TranslationCacheMap };
    return pruneTranslationCacheEntries(parsed.entries || {}, { maxAgeDays, nowMs });
  } catch {
    return { entries: {}, prunedCount: 0 };
  }
}

async function saveTranslationCache(cacheFile: string, entries: TranslationCacheMap): Promise<void> {
  await mkdir(dirname(cacheFile), { recursive: true });
  const ordered: TranslationCacheMap = {};
  for (const key of Object.keys(entries).sort()) {
    ordered[key] = entries[key];
  }
  await writeFile(cacheFile, JSON.stringify({ version: 1, entries: ordered }, null, 2), 'utf8');
}

interface JsonFeedItemRaw {
  id?: unknown;
  url?: unknown;
  title?: unknown;
  summary?: unknown;
  date_modified?: unknown;
}

function parseJsonFeedItemsMap(rawJson: string | null | undefined): Map<string, { title: string; summary: string; dateMs: number }> {
  const map = new Map<string, { title: string; summary: string; dateMs: number }>();
  if (!rawJson) return map;
  try {
    const parsed = JSON.parse(rawJson) as { items?: JsonFeedItemRaw[] };
    if (!Array.isArray(parsed.items)) return map;
    for (const it of parsed.items) {
      const id = typeof it.id === 'string' && it.id.trim() ? it.id.trim() : typeof it.url === 'string' ? it.url.trim() : '';
      const title = typeof it.title === 'string' ? sanitizePlainText(it.title) : '';
      const summary = typeof it.summary === 'string' ? sanitizePlainText(it.summary) : '';
      const parsedDate = typeof it.date_modified === 'string' ? Date.parse(it.date_modified) : NaN;
      if (id && title) {
        map.set(id, { title, summary, dateMs: Number.isFinite(parsedDate) ? parsedDate : Date.now() });
      }
    }
  } catch {
    // Ignore malformed JSON feed
  }
  return map;
}

async function fetchJsonText(url: string, fetchImpl: FetchLike): Promise<string | null> {
  try {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetchImpl(`${url}${sep}ts=${Date.now()}`, {
      headers: {
        Accept: 'application/feed+json, application/json;q=0.9, */*;q=0.1',
        'Cache-Control': 'no-cache',
      },
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

export interface SeedTranslationsOptions {
  siteUrl?: string;
  labs: SummaryLabInfo[];
  prevDir?: string | null;
  outDir?: string | null;
  skipRemote?: boolean;
  fetchImpl?: FetchLike;
}

/**
 * Best-effort seeding of already-translated items from previously generated or live deployed
 * per-lab `feeds/{lab}.json` + `feeds/{lab}.ja.json` pairs when `.cache/translation-cache.json` is cold.
 */
export async function seedTranslationsFromDeployedFeeds({
  siteUrl,
  labs,
  prevDir = null,
  outDir = null,
  skipRemote = false,
  fetchImpl = fetch,
}: SeedTranslationsOptions): Promise<TranslationCacheMap> {
  const seeded: TranslationCacheMap = {};
  const localDir = prevDir || (!process.env.GITHUB_ACTIONS && outDir ? outDir : null);

  const pairs: Array<[string | null, string | null]> = await Promise.all(
    labs.map(async (lab): Promise<[string | null, string | null]> => {
      if (localDir) {
        const enPath = join(localDir, 'feeds', `${lab.id}.json`);
        const jaPath = join(localDir, 'feeds', `${lab.id}.ja.json`);
        if ((await fileExists(enPath)) && (await fileExists(jaPath))) {
          const [enRaw, jaRaw] = await Promise.all([
            readFile(enPath, 'utf8').catch(() => null),
            readFile(jaPath, 'utf8').catch(() => null),
          ]);
          return [enRaw, jaRaw];
        }
      }
      if (!skipRemote && siteUrl) {
        const base = siteUrl.replace(/\/$/, '');
        return Promise.all([
          fetchJsonText(`${base}/feeds/${lab.id}.json`, fetchImpl),
          fetchJsonText(`${base}/feeds/${lab.id}.ja.json`, fetchImpl),
        ]);
      }
      return [null, null];
    })
  );

  for (const [enRaw, jaRaw] of pairs) {
    const enMap = parseJsonFeedItemsMap(enRaw);
    const jaMap = parseJsonFeedItemsMap(jaRaw);
    for (const [id, enEntry] of enMap.entries()) {
      const jaEntry = jaMap.get(id);
      if (!jaEntry) continue;
      if (jaEntry.title === enEntry.title && jaEntry.summary === enEntry.summary) {
        continue;
      }
      if (
        hasMalformedJapaneseTranslation(jaEntry.title) ||
        hasMalformedJapaneseTranslation(jaEntry.summary)
      ) {
        continue;
      }
      seeded[id] = {
        sourceHash: computeTranslationSourceHash(enEntry.title, enEntry.summary),
        titleJa: jaEntry.title,
        summaryJa: jaEntry.summary || enEntry.summary,
        translatedAt: Math.max(enEntry.dateMs, jaEntry.dateMs),
      };
    }
  }

  return seeded;
}

/**
 * Call Gemini Developer API (Interactions API with `gemini-3.5-flash-lite` Free Tier)
 * to translate a batch of articles into structured Japanese JSON.
 */
export async function translateBatchWithGemini(
  batch: TranslationBatchInput[],
  { apiKey, model = DEFAULT_TRANSLATE_MODEL }: { apiKey: string; model?: string }
): Promise<TranslationBatchOutput[]> {
  if (batch.length === 0) return [];
  const ai = new GoogleGenAI({ apiKey });
  const interaction = await ai.interactions.create({
    model,
    store: false,
    system_instruction: TRANSLATION_SYSTEM_INSTRUCTION,
    input: JSON.stringify({ items: batch }),
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: TRANSLATION_BATCH_SCHEMA,
    },
  });

  const rawText = interaction.output_text;
  if (!rawText) {
    throw new Error('Gemini API returned empty output_text');
  }
  const parsed = JSON.parse(rawText) as { translations?: unknown };
  if (!Array.isArray(parsed.translations)) {
    throw new Error('Gemini API response missing "translations" array');
  }

  const results: TranslationBatchOutput[] = [];
  for (const entry of parsed.translations) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.index !== 'number' || typeof obj.titleJa !== 'string' || typeof obj.summaryJa !== 'string') {
      continue;
    }
    results.push({
      index: obj.index,
      titleJa: obj.titleJa,
      summaryJa: obj.summaryJa,
    });
  }
  return results;
}

function normalizeTranslatedTitle(rawTitleJa: string, originalTitle: string): string {
  let clean = sanitizePlainText(rawTitleJa);
  if (clean.endsWith('。') && !/[.。!?！？]$/.test(sanitizePlainText(originalTitle))) {
    clean = clean.slice(0, -1).trim();
  }
  return clean;
}

function normalizeTranslatedSummary(rawSummaryJa: string, fallback: string): string {
  const clean = sanitizePlainText(rawSummaryJa);
  if (!clean) return fallback;
  if (clean.length <= MAX_JA_SUMMARY_LENGTH) return clean;
  return cleanExcerpt(clean, fallback).slice(0, MAX_JA_SUMMARY_LENGTH);
}

export interface TranslateItemsOptions {
  cacheFile?: string | null;
  seededEntries?: TranslationCacheMap;
  apiKey?: string;
  model?: string;
  batchSize?: number;
  maxAgeDays?: number;
  retryDelayMs?: number;
  translateBatchImpl?: (batch: TranslationBatchInput[], model: string) => Promise<TranslationBatchOutput[]>;
}

/**
 * Translate newly seen FeedItems into Japanese using a persistent cache + seeded deployed baseline.
 * Fails open gracefully: if `GEMINI_API_KEY` is unset or an API error/429 occurs, leaves English fallback
 * in place so feed generation and deployment never abort.
 */
export async function translateItemsToJapanese(
  items: FeedItem[],
  {
    cacheFile = null,
    seededEntries = {},
    apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
    model = process.env.GEMINI_TRANSLATE_MODEL || DEFAULT_TRANSLATE_MODEL,
    batchSize = DEFAULT_BATCH_SIZE,
    maxAgeDays = DEFAULT_MAX_AGE_DAYS,
    retryDelayMs = 2500,
    translateBatchImpl,
  }: TranslateItemsOptions = {}
): Promise<TranslationStats> {
  const nowMs = Date.now();
  const { entries: cacheEntries, prunedCount } = cacheFile
    ? await loadTranslationCache(cacheFile, { maxAgeDays, nowMs })
    : { entries: {} as TranslationCacheMap, prunedCount: 0 };

  const uniqueById = new Map<string, { item: FeedItem; sourceHash: string }>();
  for (const item of items) {
    if (uniqueById.has(item.id)) continue;
    const sourceHash = computeTranslationSourceHash(item.title, item.summary);
    uniqueById.set(item.id, { item, sourceHash });
  }

  let cacheHits = 0;
  let cacheDirty = prunedCount > 0;
  const uncached: Array<{ item: FeedItem; sourceHash: string }> = [];

  for (const [id, record] of uniqueById.entries()) {
    const cached = cacheEntries[id];
    if (
      cached &&
      cached.sourceHash === record.sourceHash &&
      cached.titleJa &&
      !hasMalformedJapaneseTranslation(cached.titleJa) &&
      !hasMalformedJapaneseTranslation(cached.summaryJa)
    ) {
      cacheHits += 1;
      continue;
    }
    const seeded = !cached ? seededEntries[id] : undefined;
    if (
      seeded &&
      seeded.sourceHash === record.sourceHash &&
      seeded.titleJa &&
      !hasMalformedJapaneseTranslation(seeded.titleJa) &&
      !hasMalformedJapaneseTranslation(seeded.summaryJa)
    ) {
      cacheEntries[id] = seeded;
      cacheHits += 1;
      cacheDirty = true;
      continue;
    }
    uncached.push(record);
  }

  const hasTranslator = Boolean(translateBatchImpl || apiKey);
  let translatedCount = 0;
  let apiCalls = 0;
  let errorCount = 0;

  if (uncached.length > 0 && hasTranslator) {
    const invokeBatch =
      translateBatchImpl ||
      ((batch: TranslationBatchInput[], m: string) => translateBatchWithGemini(batch, { apiKey, model: m }));

    for (let offset = 0; offset < uncached.length; offset += batchSize) {
      const slice = uncached.slice(offset, offset + batchSize);
      const batchInput: TranslationBatchInput[] = slice.map((rec, idx) => ({
        index: idx,
        lab: rec.item.labName,
        title: sanitizePlainText(rec.item.title),
        summary: sanitizePlainText(rec.item.summary),
      }));

      let outputs: TranslationBatchOutput[] | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        apiCalls += 1;
        try {
          outputs = await invokeBatch(batchInput, model);
          break;
        } catch (err) {
          if (attempt === 0 && retryDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
          } else {
            errorCount += 1;
            const msg = err instanceof Error ? err.message : String(err);
            console.warn(`[translate] Batch ${offset}-${offset + slice.length - 1} skipped (${msg})`);
          }
        }
      }

      if (!outputs) continue;

      const byIndex = new Map<number, TranslationBatchOutput>();
      for (const out of outputs) {
        byIndex.set(out.index, out);
      }

      for (let idx = 0; idx < slice.length; idx++) {
        const rec = slice[idx];
        const out = byIndex.get(idx);
        if (!out) continue;
        const titleJa = normalizeTranslatedTitle(out.titleJa, rec.item.title);
        if (!titleJa) continue;
        const summaryJa = normalizeTranslatedSummary(out.summaryJa, sanitizePlainText(rec.item.summary));
        const entry: TranslationCacheEntry = {
          sourceHash: rec.sourceHash,
          titleJa,
          summaryJa,
          translatedAt: Date.now(),
        };
        cacheEntries[rec.item.id] = entry;
        translatedCount += 1;
        cacheDirty = true;
      }
    }
  }

  for (const item of items) {
    const entry = cacheEntries[item.id];
    const sourceHash = uniqueById.get(item.id)?.sourceHash;
    if (entry && sourceHash && entry.sourceHash === sourceHash) {
      item.titleJa = entry.titleJa;
      item.summaryJa = entry.summaryJa;
    }
  }

  if (cacheFile && cacheDirty) {
    await saveTranslationCache(cacheFile, cacheEntries);
  }

  return {
    enabled: hasTranslator,
    model,
    cacheHits,
    translatedCount,
    apiCalls,
    errorCount,
    prunedEntries: prunedCount,
  };
}
