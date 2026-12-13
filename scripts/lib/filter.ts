import type { FilterConfig, RelevanceEvaluation, RelevanceInput } from './types.ts';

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

  // 3. Category exclusions (e.g., AWS "Customer Solutions" case studies)
  const itemCatsLower = new Set((item.categories || []).map((c) => c.toLowerCase()));
  for (const excludedCat of filterConfig.excludeCategories || []) {
    if (itemCatsLower.has(excludedCat.toLowerCase())) {
      return { keep: false, score: -10, matchedTags: [], reason: `excluded-category:${excludedCat}` };
    }
  }

  let score = 0;
  const matchedTags = new Set<string>();

  const hasTerm = (text: string, term: string): boolean => {
    const t = term.toLowerCase();
    if (/^[a-z0-9]+$/i.test(t) && t.length <= 4) {
      return new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(text);
    }
    return text.includes(t);
  };

  for (const term of filterConfig.tier1ModelTerms || []) {
    if (hasTerm(titleLower, term)) {
      score += 4;
      matchedTags.add(normalizeTag(term));
    } else if (hasTerm(combined, term)) {
      score += 2;
      matchedTags.add(normalizeTag(term));
    }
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

  const releaseRe = filterConfig.releaseSignalRegex
    ? new RegExp(filterConfig.releaseSignalRegex, 'i')
    : null;
  const prNoiseRe = filterConfig.prNoiseRegex
    ? new RegExp(filterConfig.prNoiseRegex, 'i')
    : null;

  const hasReleaseSignal = releaseRe ? releaseRe.test(item.title) : false;
  if (hasReleaseSignal) {
    score += 2;
  }

  // Penalize corporate PR / regional sales partnership posts that are not model releases
  if (prNoiseRe && prNoiseRe.test(`${item.title} ${effectiveSummary}`) && !hasReleaseSignal) {
    score -= 5;
  }

  // Dedicated research portals get a baseline boost
  if (urlLower.includes('/research/')) {
    score += 2;
  }

  const minScore = filterConfig.minScore ?? 2;
  return {
    keep: score >= minScore,
    score,
    matchedTags: [...matchedTags].slice(0, 5),
    reason: score >= minScore ? 'matched' : 'below-threshold',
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
  mistral: 'Mistral',
  mixtral: 'Mixtral',
  codestral: 'Codestral',
  devstral: 'Devstral',
  pixtral: 'Pixtral',
  ministral: 'Ministral',
  'le chat': 'Le Chat',
};

function normalizeTag(term: string): string {
  const clean = term.replace(/-$/, '').trim();
  return UPPER_TAG_MAP[clean.toLowerCase()] || clean;
}
