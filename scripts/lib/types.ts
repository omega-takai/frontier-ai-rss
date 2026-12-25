export interface SiteConfig {
  title: string;
  description: string;
  language?: string;
  defaultBaseUrl: string;
  retentionDays?: number;
  maxItemsCombined?: number;
  maxItemsPerLab?: number;
  maxItemsPerLabCombined?: number;
}

export interface FilterConfig {
  minScore?: number;
  excludeCategories?: string[];
  allowlistExemptCategories?: string[];
  excludeUrlSubstrings?: string[];
  excludeTitleRegexes?: string[];
  releaseSignalRegex?: string;
  deprecationSignalRegex?: string;
  prNoiseRegex?: string;
  eventNoiseRegex?: string;
  tier1ModelTerms?: string[];
  tier2CapabilityTerms?: string[];
  tier3ResearchTerms?: string[];
  tagDisplayNames?: Record<string, string>;
}

export interface BaseSourceConfig {
  url: string;
  label: string;
  fixture?: string;
  requireTitleRegex?: string;
  rsshubFallbackRoute?: string;
}

export interface RssSourceConfig extends BaseSourceConfig {
  type: 'rss';
}

export interface RsshubSourceConfig extends BaseSourceConfig {
  type: 'rsshub';
  rsshubRoute: string;
}

export interface AnthropicHtmlSourceConfig extends BaseSourceConfig {
  type: 'anthropic-html';
  sitemapUrl?: string;
  sitemapFixture?: string;
  pathPrefix?: string;
}

export interface GrokPortalHtmlSourceConfig extends BaseSourceConfig {
  type: 'grok-portal-html';
  mode?: 'news' | 'changelog';
  sitemapUrl?: string;
  sitemapFixture?: string;
}

export interface XaiNewsHtmlSourceConfig extends BaseSourceConfig {
  type: 'xai-news-html';
  sitemapUrl?: string;
  sitemapFixture?: string;
}

export interface XaiReleaseNotesHtmlSourceConfig extends BaseSourceConfig {
  type: 'xai-release-notes-html';
  canonicalBaseUrl?: string;
}

export interface GoogleWorkspaceBlogHtmlSourceConfig extends BaseSourceConfig {
  type: 'google-workspace-blog-html';
  sitemapUrl?: string;
  sitemapFixture?: string;
}

export interface MetaAiBlogHtmlSourceConfig extends BaseSourceConfig {
  type: 'meta-ai-blog-html';
  sitemapUrl?: string;
  sitemapFixture?: string;
}

export interface GeminiReleaseNotesHtmlSourceConfig extends BaseSourceConfig {
  type: 'gemini-release-notes-html';
  canonicalBaseUrl?: string;
}

export interface GeminiApiChangelogSourceConfig extends BaseSourceConfig {
  type: 'gemini-api-changelog';
  canonicalBaseUrl?: string;
}

export interface AwsReleaseNotesHtmlSourceConfig extends BaseSourceConfig {
  type: 'aws-release-notes-html';
  canonicalBaseUrl?: string;
}

export type SourceConfig =
  | RssSourceConfig
  | RsshubSourceConfig
  | AnthropicHtmlSourceConfig
  | GrokPortalHtmlSourceConfig
  | XaiNewsHtmlSourceConfig
  | XaiReleaseNotesHtmlSourceConfig
  | GoogleWorkspaceBlogHtmlSourceConfig
  | MetaAiBlogHtmlSourceConfig
  | GeminiReleaseNotesHtmlSourceConfig
  | GeminiApiChangelogSourceConfig
  | AwsReleaseNotesHtmlSourceConfig;

export interface LabSummary {
  id: string;
  name: string;
  homepage?: string;
}

export interface LabConfig extends LabSummary {
  tagline: string;
  homepage: string;
  badgeColor: string;
  sources: SourceConfig[];
}

export interface BenchmarkLink {
  id: string;
  name: string;
  url: string;
  category: string;
  description: string;
}

export interface SourcesConfig {
  site: SiteConfig;
  filter: FilterConfig;
  labs: LabConfig[];
  benchmarks?: BenchmarkLink[];
}

export interface FeedItem {
  id: string;
  url: string;
  title: string;
  summary: string;
  titleJa?: string;
  summaryJa?: string;
  needsSummaryEnrichment?: boolean;
  publishedAt: Date;
  categories?: string[];
  matchedTags?: string[];
  relevanceScore?: number;
  image?: string | null;
  labId: string;
  labName: string;
  labHomepage?: string;
}

export interface RelevanceInput {
  title: string;
  url: string;
  summary?: string;
  needsSummaryEnrichment?: boolean;
  categories?: string[];
}

export interface RelevanceEvaluation {
  keep: boolean;
  score: number;
  matchedTags: string[];
  reason: string;
}

export interface CollectResult {
  items: FeedItem[];
  via: string;
  skipped: boolean;
  recoveredFromError?: string;
}

export interface OgpData {
  image: string | null;
  description: string | null;
  publishedAt?: string | null;
}

export interface OgpCacheEntry {
  image: string | null;
  description?: string | null;
  publishedAt?: string | null;
  fetchedAt: number;
}

export type OgpCacheMap = Record<string, OgpCacheEntry>;

export interface OgpEnrichStats {
  cacheHits: number;
  fetchedPages: number;
  fetchErrors: number;
  prunedEntries: number;
  enrichedImages: number;
  enrichedSummaries: number;
  enrichedDates?: number;
}

export interface TranslationCacheEntry {
  sourceHash: string;
  titleJa: string;
  summaryJa: string;
  translatedAt: number;
}

export type TranslationCacheMap = Record<string, TranslationCacheEntry>;

export interface TranslationStats {
  enabled: boolean;
  model: string;
  cacheHits: number;
  translatedCount: number;
  apiCalls: number;
  errorCount: number;
  prunedEntries: number;
}

export interface LabSourceStats {
  total: number;
  ok: number;
  fallback: number;
  failed: number;
  skipped: number;
}

export interface LabBaselineStats {
  count: number;
  oldestTimestampMs: number | null;
}

export interface BaselineInfo {
  hasBaseline: boolean;
  source: 'local' | 'remote' | 'none';
  knownKeys: Set<string>;
  perLab: Map<string, LabBaselineStats>;
}

export interface DiffResult {
  hasBaseline: boolean;
  allNewItems: FeedItem[];
  newItemsByLab: Map<string, FeedItem[]>;
}

export interface ExternalCheckResult {
  labId: string;
  labName: string;
  sourceLabel: string;
  sourceUrl: string;
  status: 'passed' | 'failed';
  rawCount: number;
  keptCount: number;
  durationMs: number;
  error: string | null;
}

export interface ExternalTestReport {
  generatedAt: string;
  rsshubSidecarActive: boolean;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  results: ExternalCheckResult[];
}

export const SOURCE_TYPES = [
  'rss',
  'rsshub',
  'anthropic-html',
  'grok-portal-html',
  'xai-news-html',
  'xai-release-notes-html',
  'google-workspace-blog-html',
  'meta-ai-blog-html',
  'gemini-release-notes-html',
  'gemini-api-changelog',
  'aws-release-notes-html',
] as const;

export type SourceType = (typeof SOURCE_TYPES)[number];

const VALID_SOURCE_TYPES = new Set<string>(SOURCE_TYPES);

function assertValidRegex(pattern: unknown, fieldPath: string): void {
  if (typeof pattern !== 'string' || !pattern.trim()) {
    throw new Error(`Invalid sources.json: "${fieldPath}" must be a non-empty regex string`);
  }
  try {
    new RegExp(pattern, 'i');
  } catch (err) {
    throw new Error(
      `Invalid sources.json: invalid regex in "${fieldPath}" (${err instanceof Error ? err.message : String(err)})`
    );
  }
}

function assertOptionalStringArray(value: unknown, fieldPath: string): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new Error(`Invalid sources.json: "${fieldPath}" must be a string array`);
  }
}

/**
 * Parse and validate `data/sources.json` at runtime so structural mistakes fail fast with clear messages.
 */
export function parseSourcesConfig(rawJson: string): SourcesConfig {
  const parsed: unknown = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid sources.json: root must be an object');
  }
  const obj = parsed as Record<string, unknown>;
  if (!obj.site || typeof obj.site !== 'object') {
    throw new Error('Invalid sources.json: missing "site" object');
  }
  const site = obj.site as Record<string, unknown>;
  if (
    typeof site.title !== 'string' ||
    !site.title.trim() ||
    typeof site.description !== 'string' ||
    !site.description.trim() ||
    typeof site.defaultBaseUrl !== 'string' ||
    !/^https?:\/\//i.test(site.defaultBaseUrl)
  ) {
    throw new Error('Invalid sources.json: "site" requires non-empty "title", "description", and HTTP(S) "defaultBaseUrl"');
  }

  if (!obj.filter || typeof obj.filter !== 'object') {
    throw new Error('Invalid sources.json: missing "filter" object');
  }
  const filter = obj.filter as Record<string, unknown>;
  if (filter.minScore !== undefined && (typeof filter.minScore !== 'number' || !Number.isFinite(filter.minScore))) {
    throw new Error('Invalid sources.json: "filter.minScore" must be a finite number');
  }
  assertOptionalStringArray(filter.excludeCategories, 'filter.excludeCategories');
  assertOptionalStringArray(filter.allowlistExemptCategories, 'filter.allowlistExemptCategories');
  assertOptionalStringArray(filter.excludeUrlSubstrings, 'filter.excludeUrlSubstrings');
  assertOptionalStringArray(filter.excludeTitleRegexes, 'filter.excludeTitleRegexes');
  if (Array.isArray(filter.excludeTitleRegexes)) {
    for (let i = 0; i < filter.excludeTitleRegexes.length; i++) {
      assertValidRegex(filter.excludeTitleRegexes[i], `filter.excludeTitleRegexes[${i}]`);
    }
  }
  for (const regexField of ['releaseSignalRegex', 'deprecationSignalRegex', 'prNoiseRegex', 'eventNoiseRegex'] as const) {
    if (filter[regexField] !== undefined) {
      assertValidRegex(filter[regexField], `filter.${regexField}`);
    }
  }
  assertOptionalStringArray(filter.tier1ModelTerms, 'filter.tier1ModelTerms');
  assertOptionalStringArray(filter.tier2CapabilityTerms, 'filter.tier2CapabilityTerms');
  assertOptionalStringArray(filter.tier3ResearchTerms, 'filter.tier3ResearchTerms');
  if (filter.tagDisplayNames !== undefined) {
    if (!filter.tagDisplayNames || typeof filter.tagDisplayNames !== 'object' || Array.isArray(filter.tagDisplayNames)) {
      throw new Error('Invalid sources.json: "filter.tagDisplayNames" must be a string record');
    }
    for (const [k, v] of Object.entries(filter.tagDisplayNames as Record<string, unknown>)) {
      if (typeof v !== 'string') {
        throw new Error(`Invalid sources.json: "filter.tagDisplayNames.${k}" must be a string`);
      }
    }
  }

  if (!Array.isArray(obj.labs)) {
    throw new Error('Invalid sources.json: "labs" must be an array');
  }

  for (const lab of obj.labs) {
    if (!lab || typeof lab !== 'object') {
      throw new Error('Invalid sources.json: each lab entry must be an object');
    }
    const l = lab as Record<string, unknown>;
    if (
      typeof l.id !== 'string' ||
      !l.id.trim() ||
      typeof l.name !== 'string' ||
      !l.name.trim() ||
      typeof l.tagline !== 'string' ||
      typeof l.homepage !== 'string' ||
      !/^https?:\/\//i.test(l.homepage) ||
      typeof l.badgeColor !== 'string' ||
      !Array.isArray(l.sources)
    ) {
      throw new Error(`Invalid sources.json: lab "${String(l.id)}" is missing required fields`);
    }
    for (const src of l.sources) {
      if (!src || typeof src !== 'object') {
        throw new Error(`Invalid sources.json: source in lab "${l.id}" must be an object`);
      }
      const s = src as Record<string, unknown>;
      if (typeof s.type !== 'string' || !VALID_SOURCE_TYPES.has(s.type)) {
        throw new Error(`Invalid sources.json: unknown source type "${String(s.type)}" in lab "${l.id}"`);
      }
      if (typeof s.url !== 'string' || !/^https?:\/\//i.test(s.url) || typeof s.label !== 'string' || !s.label.trim()) {
        throw new Error(`Invalid sources.json: source in lab "${l.id}" requires HTTP(S) "url" and non-empty "label"`);
      }
      if (s.requireTitleRegex !== undefined) {
        assertValidRegex(s.requireTitleRegex, `labs.${l.id}.${s.label}.requireTitleRegex`);
      }
      if (s.type === 'rsshub' && typeof s.rsshubRoute !== 'string') {
        throw new Error(`Invalid sources.json: rsshub source "${s.label}" requires "rsshubRoute"`);
      }
      if (s.type === 'grok-portal-html' && s.mode !== undefined && s.mode !== 'news' && s.mode !== 'changelog') {
        throw new Error(`Invalid sources.json: grok-portal-html source "${s.label}" has invalid mode "${String(s.mode)}"`);
      }
    }
  }

  if (obj.benchmarks !== undefined) {
    if (!Array.isArray(obj.benchmarks)) {
      throw new Error('Invalid sources.json: "benchmarks" must be an array');
    }
    for (const bench of obj.benchmarks) {
      if (!bench || typeof bench !== 'object') {
        throw new Error('Invalid sources.json: each benchmark entry must be an object');
      }
      const b = bench as Record<string, unknown>;
      if (
        typeof b.id !== 'string' ||
        typeof b.name !== 'string' ||
        typeof b.url !== 'string' ||
        typeof b.category !== 'string' ||
        typeof b.description !== 'string'
      ) {
        throw new Error(`Invalid sources.json: benchmark "${String(b.id)}" is missing required fields`);
      }
    }
  }

  return parsed as SourcesConfig;
}
