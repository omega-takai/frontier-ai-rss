import type { FilterConfig, RelevanceEvaluation, RelevanceInput } from './types.ts';

const ALLOWLIST_TECH_SIGNAL_RE =
  /\b(api|sdk|system card|model card|open[- ]weights?|open[- ]source|changelog|release notes|deprecat(?:ion|ed|ing)|retir(?:ement|ed|ing)|end of life)\b/i;

const DEPRECATION_CONTEXT_RE =
  /\b(api|sdk|model|models|endpoint|endpoints|bedrock|version|versions|snapshot|snapshots)\b/i;

/**
 * Rule-based classifier & scorer for Frontier AI Model announcements and research.
 * No API key required — deterministic, fast, and auditable.
 */
export function evaluateFrontierRelevance(
  item: RelevanceInput,
  filterConfig: FilterConfig
): RelevanceEvaluation {
  const urlLower = item.url.toLowerCase();
  const titleLower = item.title.toLowerCase();
  const effectiveSummary = item.needsSummaryEnrichment ? '' : item.summary || '';
  const descLower = effectiveSummary.toLowerCase();
  const combined = `${titleLower} ${descLower} ${(item.categories || []).join(' ').toLowerCase()}`;

  const tagMap = filterConfig.tagDisplayNames
    ? { ...UPPER_TAG_MAP, ...Object.fromEntries(Object.entries(filterConfig.tagDisplayNames).map(([k, v]) => [k.toLowerCase(), v])) }
    : UPPER_TAG_MAP;

  // 1. Hard URL exclusions (e.g., customer case studies, IPO filings)
  for (const sub of filterConfig.excludeUrlSubstrings || []) {
    if (urlLower.includes(sub.toLowerCase())) {
      return { keep: false, score: -10, matchedTags: [], reason: `excluded-url:${sub}` };
    }
  }

  // 2. Hard title regex exclusions
  for (const pattern of filterConfig.excludeTitleRegexes || []) {
    const re = new RegExp(pattern, 'i');
    if (re.test(item.title)) {
      return { keep: false, score: -10, matchedTags: [], reason: `excluded-title:${pattern}` };
    }
  }

  const releaseRe = filterConfig.releaseSignalRegex
    ? new RegExp(filterConfig.releaseSignalRegex, 'i')
    : null;
  const deprecationRe = filterConfig.deprecationSignalRegex
    ? new RegExp(filterConfig.deprecationSignalRegex, 'i')
    : null;
  const prNoiseRe = filterConfig.prNoiseRegex
    ? new RegExp(filterConfig.prNoiseRegex, 'i')
    : null;
  const eventNoiseRe = filterConfig.eventNoiseRegex
    ? new RegExp(filterConfig.eventNoiseRegex, 'i')
    : null;

  const hasTerm = (text: string, term: string): boolean => {
    const t = term.toLowerCase().trim();
    if (!t) return false;
    // Prefix terms like "gpt-" or "fine-tun" match at word start only
    if (t.endsWith('-') || t === 'fine-tun') {
      return new RegExp(`\\b${escapeRegExp(t)}`, 'i').test(text);
    }
    // Alphanumeric terms / phrases use word boundaries to prevent substring false positives
    if (/^[a-z0-9][a-z0-9 .-]*[a-z0-9]$/i.test(t) || /^[a-z0-9]$/i.test(t)) {
      return new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(text);
    }
    return text.includes(t);
  };

  let hasTier1InTitle = false;
  let hasTier1Any = false;
  const matchedTags = new Set<string>();
  let score = 0;

  for (const term of filterConfig.tier1ModelTerms || []) {
    if (hasTerm(titleLower, term)) {
      score += 4;
      hasTier1InTitle = true;
      hasTier1Any = true;
      matchedTags.add(normalizeTag(term, tagMap));
    } else if (hasTerm(combined, term)) {
      score += 2;
      hasTier1Any = true;
      matchedTags.add(normalizeTag(term, tagMap));
    }
  }

  const hasReleaseSignal = releaseRe ? releaseRe.test(item.title) : false;
  const hasDeprecationSignal = deprecationRe ? deprecationRe.test(item.title) : false;
  const isModelOrApiDeprecation =
    hasDeprecationSignal && (hasTier1Any || DEPRECATION_CONTEXT_RE.test(item.title));

  // Allowlist rescue: primary model releases, System Cards, API/SDK updates, or model deprecation notices
  // may bypass exempt technical/research categories (e.g., "Research", "Security", "DevInfra")
  // while never bypassing non-exempt corporate/PR categories (e.g., "Company", "Startup", "Partnerships").
  const canBypassExemptCategories =
    isModelOrApiDeprecation ||
    (hasTier1InTitle && (hasReleaseSignal || ALLOWLIST_TECH_SIGNAL_RE.test(item.title)));

  // 3. Category exclusions (with allowlist rescue for exempt research/technical categories)
  const itemCatsLower = new Set((item.categories || []).map((c) => c.toLowerCase()));
  const exemptCatsLower = new Set(
    (filterConfig.allowlistExemptCategories || []).map((c) => c.toLowerCase())
  );
  for (const excludedCat of filterConfig.excludeCategories || []) {
    const excludedLower = excludedCat.toLowerCase();
    if (!itemCatsLower.has(excludedLower)) continue;
    if (canBypassExemptCategories && exemptCatsLower.has(excludedLower)) {
      continue;
    }
    return { keep: false, score: -10, matchedTags: [], reason: `excluded-category:${excludedCat}` };
  }

  for (const term of filterConfig.tier2CapabilityTerms || []) {
    if (hasTerm(titleLower, term)) {
      score += 2;
    } else if (hasTerm(combined, term)) {
      score += 1;
    }
  }

  for (const term of filterConfig.tier3ResearchTerms || []) {
    if (hasTerm(titleLower, term)) {
      score += 3;
    } else if (hasTerm(combined, term)) {
      score += 2;
    }
  }

  if (hasReleaseSignal) {
    score += 2;
  }

  if (isModelOrApiDeprecation) {
    score += 4;
    matchedTags.add('Deprecation');
  }

  // Penalize corporate PR / regional sales partnership posts that are not model releases
  if (prNoiseRe && prNoiseRe.test(`${item.title} ${effectiveSummary}`) && !hasReleaseSignal) {
    score -= 5;
  }

  // Penalize hiring / webinar / summit announcements unless clearly outweighed by a major release
  if (eventNoiseRe && eventNoiseRe.test(item.title)) {
    score -= 4;
  }

  // Dedicated research portals get a baseline boost
  if (urlLower.includes('/research/')) {
    score += 2;
  }

  const minScore = filterConfig.minScore ?? 3;
  return {
    keep: score >= minScore,
    score,
    matchedTags: [...matchedTags].slice(0, 5),
    reason: score >= minScore ? (isModelOrApiDeprecation ? 'matched-deprecation' : 'matched') : 'below-threshold',
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const UPPER_TAG_MAP: Record<string, string> = {
  gpt: 'GPT',
  o1: 'o1',
  o3: 'o3',
  o4: 'o4',
  o5: 'o5',
  api: 'API',
  sdk: 'SDK',
  veo: 'Veo',
  sora: 'Sora',
  grok: 'Grok',
  'grok build': 'Grok Build',
  'grok bot': 'Grok Bot',
  'grok voice': 'Grok Voice',
  mcp: 'MCP',
  codex: 'Codex',
  claude: 'Claude',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
  mythos: 'Mythos',
  gemini: 'Gemini',
  gemma: 'Gemma',
  genie: 'Genie',
  lyria: 'Lyria',
  imagen: 'Imagen',
  chatgpt: 'ChatGPT',
  synthid: 'SynthID',
  weathernext: 'WeatherNext',
  alphagenome: 'AlphaGenome',
  alphaproof: 'AlphaProof',
  alphafold: 'AlphaFold',
  antigravity: 'Antigravity',
  'amazon nova': 'Amazon Nova',
  nova: 'Nova',
  chronos: 'Chronos',
  'amazon titan': 'Amazon Titan',
  bedrock: 'Bedrock',
  agentcore: 'AgentCore',
  trainium: 'Trainium',
  llama: 'Llama',
  muse: 'Muse',
  'sam 2': 'SAM 2',
  'sam 3': 'SAM 3',
  dino: 'DINO',
  fair: 'FAIR',
  'meta fair': 'FAIR',
  mistral: 'Mistral',
  mixtral: 'Mixtral',
  codestral: 'Codestral',
  devstral: 'Devstral',
  pixtral: 'Pixtral',
  ministral: 'Ministral',
  'le chat': 'Le Chat',
};

function normalizeTag(term: string, tagMap: Record<string, string>): string {
  const clean = term.replace(/-$/, '').trim();
  return tagMap[clean.toLowerCase()] || clean;
}
