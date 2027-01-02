import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectSourceItems } from '../scripts/lib/collect.ts';
import { evaluateFrontierRelevance } from '../scripts/lib/filter.ts';
import {
  applyOgpPublishedAt,
  canonicalOgpPageUrl,
  extractOgpFromHtml,
  pruneOgpCacheEntries,
} from '../scripts/lib/ogp.ts';
import {
  normalizeUrl,
  parseAnthropicHtml,
  parseAwsReleaseNotesHtml,
  parseGeminiApiChangelog,
  parseGeminiReleaseNotesHtml,
  parseGoogleWorkspaceBlogHtml,
  parseGrokPortalHtml,
  parseMetaAiBlogHtml,
  parseXaiReleaseNotesHtml,
  parseXmlFeed,
} from '../scripts/lib/parsers.ts';
import {
  buildFeedOutputs,
  buildOpml,
  clampFuturePublishedAt,
  filterItemsByRetention,
  isFarFuturePublishedAt,
  sortAndDedupeItems,
} from '../scripts/lib/render-feeds.ts';
import {
  buildResponsiveCardImageAttrs,
  CARD_IMAGE_SIZES,
  resizeCdnImageUrl,
} from '../scripts/lib/html/utils.ts';
import { buildIndexHtml, buildLabsHtml } from '../scripts/lib/render-html.ts';
import { buildRsshubFeedUrl, resetRsshubAvailabilityCache } from '../scripts/lib/rsshub.ts';
import {
  buildStepSummaryMarkdown,
  detectNewItems,
  loadPreviousBaseline,
  restoreLabItemsFromBaseline,
} from '../scripts/lib/summary.ts';
import { INVALID_CONTROL_CHARS_RE, sanitizePlainText } from '../scripts/lib/text.ts';
import {
  computeTranslationSourceHash,
  hasMalformedJapaneseTranslation,
  translateItemsToJapanese,
} from '../scripts/lib/translate.ts';
import { parseSourcesConfig, type FeedItem, type LabSourceStats } from '../scripts/lib/types.ts';
import { validatePublicDirectory } from '../scripts/lib/validate-feeds.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

test('Rule-based frontier filter keeps model announcements & research and drops PR/IPO noise', async () => {
  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));

  const geminiRelease = evaluateFrontierRelevance(
    {
      title: 'Gemini 4 Carbon: Our next frontier model',
      url: 'https://deepmind.google/blog/gemini-4-carbon-our-next-frontier-model/',
      summary: '',
      categories: [],
    },
    config.filter
  );
  assert.equal(geminiRelease.keep, true);
  assert.ok(geminiRelease.matchedTags.includes('Gemini'));

  const grokRelease = evaluateFrontierRelevance(
    {
      title: 'Introducing Grok 4.7',
      url: 'https://spacexsi.com/news/grok-4-7',
      summary: 'xAI official news: Introducing Grok 4.7',
      categories: ['News'],
    },
    config.filter
  );
  assert.equal(grokRelease.keep, true);

  const customerStory = evaluateFrontierRelevance(
    {
      title: 'Sierra completes 3 months of work in 2 days with Codex',
      url: 'https://openai.com/business/customer-stories/sierra-internal-ai-codex',
      summary: 'Sierra uses Codex to build an internal AI platform.',
      categories: ['Startup'],
    },
    config.filter
  );
  assert.equal(customerStory.keep, false);

  const ipoFiling = evaluateFrontierRelevance(
    {
      title: 'Anthropic announces closing of initial public offering',
      url: 'https://www.anthropic.com/news/ipo-close',
      summary: 'Today Anthropic, PBC announced the closing of its initial public offering.',
      categories: ['Announcements'],
    },
    config.filter
  );
  assert.equal(ipoFiling.keep, false);

  const amazonChronosRelease = evaluateFrontierRelevance(
    {
      title: 'Introducing Chronos-3: Steering forecasts with natural language',
      url: 'https://www.amazon.science/blog/introducing-chronos-3-steering-forecasts-with-natural-language',
      summary: 'Forecast steering lets time series foundation models use textual context.',
      categories: [],
    },
    config.filter
  );
  assert.equal(amazonChronosRelease.keep, true);
  assert.ok(amazonChronosRelease.matchedTags.includes('Chronos'));

  const awsCustomerCaseStudy = evaluateFrontierRelevance(
    {
      title: 'How CentralSquare builds and tests software with AI-driven development',
      url: 'https://aws.amazon.com/blogs/machine-learning/how-centralsquare-builds-and-tests-software/',
      summary: 'Customer story using Amazon Bedrock.',
      categories: ['Customer Solutions', 'Amazon Bedrock'],
    },
    config.filter
  );
  assert.equal(awsCustomerCaseStudy.keep, false);

  const researchPaper = evaluateFrontierRelevance(
    {
      title: 'Evidence from scaling agents at Anthropic',
      url: 'https://www.anthropic.com/institute/scaling-agents',
      summary: 'Measuring how large agent teams perform on AI R&D.',
      categories: ['Research'],
    },
    config.filter
  );
  assert.equal(researchPaper.keep, false);

  const companyPr = evaluateFrontierRelevance(
    {
      title: 'OpenAI and Salesforce expand partnership for ChatGPT',
      url: 'https://openai.com/index/expanding-our-salesforce-partnership',
      summary: 'Enterprise partnership announcement.',
      categories: ['Company'],
    },
    config.filter
  );
  assert.equal(companyPr.keep, false);

  const economicsReport = evaluateFrontierRelevance(
    {
      title: 'Anthropic Economic Index report: Undercurrents',
      url: 'https://www.anthropic.com/research/economic-index-december-2026-report',
      summary: 'Labor market analysis.',
      categories: ['Economics'],
    },
    config.filter
  );
  assert.equal(economicsReport.keep, false);

  const securityNotice = evaluateFrontierRelevance(
    {
      title: 'Disrupting the use of Claude in a deceptive recruitment operation',
      url: 'https://www.anthropic.com/news/disrupting-deceptive-recruitment-russia',
      summary: 'Threat intelligence report on misuse of Claude.',
      categories: ['Security'],
    },
    config.filter
  );
  assert.equal(securityNotice.keep, false);

  const startupPost = evaluateFrontierRelevance(
    {
      title: 'Startup program built with GPT-6',
      url: 'https://openai.com/index/startup-program',
      summary: 'Supporting early-stage startups.',
      categories: ['Startup'],
    },
    config.filter
  );
  assert.equal(startupPost.keep, false);

  const partnershipPost = evaluateFrontierRelevance(
    {
      title: 'Strategic partnership for Claude deployment',
      url: 'https://www.anthropic.com/news/strategic-partnership',
      summary: 'Partnering to expand enterprise adoption.',
      categories: ['Partnerships'],
    },
    config.filter
  );
  assert.equal(partnershipPost.keep, false);
});

test('XML and JSON Feed escaping are separated cleanly and illegal control chars are stripped', async () => {
  const dirtyText = 'Reasoning with <think>\u0000\u0007 & "tool_use"\u001F tags';
  assert.equal(sanitizePlainText(dirtyText), 'Reasoning with <think> & "tool_use" tags');

  const items = sortAndDedupeItems([
    {
      id: 'https://openai.com/index/reasoning-tokens',
      url: 'https://openai.com/index/reasoning-tokens',
      title: dirtyText,
      summary: 'Supports <think> & <tool_call>\u0008 tokens natively.',
      publishedAt: new Date('2026-12-05T12:00:00Z'),
      categories: ['R&D <Frontier>'],
      matchedTags: ['GPT'],
      image: 'https://images.ctfassets.net/demo/hero.png?w=1600&h=900&fit=fill',
      labId: 'openai',
      labName: 'OpenAI',
      labHomepage: 'https://openai.com/news',
    },
  ]);

  const out = buildFeedOutputs({
    title: 'Frontier <AI> & Research',
    description: 'Feed <desc> & info',
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    rssPath: 'feed.xml',
    atomPath: 'atom.xml',
    jsonPath: 'feed.json',
    items,
    prefixLabName: true,
  });

  // 1. No illegal control characters anywhere
  assert.equal(INVALID_CONTROL_CHARS_RE.test(out.rss2), false);
  assert.equal(INVALID_CONTROL_CHARS_RE.test(out.atom1), false);

  // 2. JSON Feed preserves clean plain-text `<think>` and `&` without HTML entity pollution
  const parsedJson = JSON.parse(out.json1) as {
    items: Array<{ title: string; summary: string; image: string }>;
  };
  assert.equal(parsedJson.items[0].title, '[OpenAI] Reasoning with <think> & "tool_use" tags');
  assert.equal(parsedJson.items[0].summary, 'Supports <think> & <tool_call> tokens natively.');
  assert.equal(parsedJson.items[0].image, 'https://images.ctfassets.net/demo/hero.png?w=1600&h=900&fit=fill');

  // 3. RSS 2.0 & Atom 1.0 HTML-escape `<think>` inside CDATA HTML fields so RSS/Atom readers render `<think>` visibly
  assert.ok(out.atom1.includes('&lt;think&gt; &amp;'));
  assert.ok(out.rss2.includes('&lt;think&gt; &amp;'));

  // 4. Both RSS 2.0 and Atom 1.0 pass strict `xmllint --noout` even with `?w=1600&h=900` image URLs and `R&D <Frontier>` categories
  const tempDir = await mkdtemp(join(tmpdir(), 'frontier-rss-test-'));
  try {
    const rssFile = join(tempDir, 'feed.xml');
    const atomFile = join(tempDir, 'atom.xml');
    await writeFile(rssFile, out.rss2, 'utf8');
    await writeFile(atomFile, out.atom1, 'utf8');
    execFileSync('xmllint', ['--noout', rssFile, atomFile]);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('OGP extractor resolves relative image URLs, strips URL hashes, and prunes stale cache entries', () => {
  assert.equal(
    canonicalOgpPageUrl('https://docs.grok.com/developers/release-notes#grok-4-7'),
    'https://docs.grok.com/developers/release-notes'
  );

  const html = `<!doctype html><html><head>
    <meta property="og:image" content="/assets/og-card.png?w=1200&amp;q=80">
    <meta property="og:description" content="Introducing our newest &amp; fastest frontier model.">
  </head><body></body></html>`;

  const ogp = extractOgpFromHtml(html, 'https://example.com/blog/post-1');
  assert.equal(ogp.image, 'https://example.com/assets/og-card.png?w=1200&q=80');
  assert.equal(ogp.description, 'Introducing our newest & fastest frontier model.');

  const nowMs = Date.UTC(2026, 11, 9);
  const dayMs = 24 * 60 * 60 * 1000;
  const { entries, prunedCount } = pruneOgpCacheEntries(
    {
      'https://example.com/fresh': { image: 'https://example.com/a.png', fetchedAt: nowMs - 5 * dayMs },
      'https://example.com/stale': { image: 'https://example.com/b.png', fetchedAt: nowMs - 45 * dayMs },
    },
    { maxAgeDays: 30, nowMs }
  );
  assert.equal(prunedCount, 1);
  assert.ok(entries['https://example.com/fresh']);
  assert.equal(entries['https://example.com/stale'], undefined);
});

test('Feed generation is deterministic (identical inputs produce byte-identical XML/JSON)', () => {
  const sampleItems = sortAndDedupeItems([
    {
      id: 'https://openai.com/index/how-we-measure-alignment',
      url: 'https://openai.com/index/how-we-measure-alignment',
      title: 'How we measure alignment',
      summary: 'We measure alignment through static evals and adversarial auditing.',
      publishedAt: new Date('2026-12-03T12:00:00Z'),
      categories: ['Safety and Alignment'],
      matchedTags: ['Alignment'],
      labId: 'openai',
      labName: 'OpenAI',
      labHomepage: 'https://openai.com/news',
    },
  ]);

  const out1 = buildFeedOutputs({
    title: 'Test Feed',
    description: 'Deterministic check',
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    rssPath: 'feed.xml',
    atomPath: 'atom.xml',
    jsonPath: 'feed.json',
    items: sampleItems,
    prefixLabName: true,
  });

  const out2 = buildFeedOutputs({
    title: 'Test Feed',
    description: 'Deterministic check',
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    rssPath: 'feed.xml',
    atomPath: 'atom.xml',
    jsonPath: 'feed.json',
    items: sampleItems,
    prefixLabName: true,
  });

  assert.equal(out1.rss2, out2.rss2);
  assert.equal(out1.atom1, out2.atom1);
  assert.equal(out1.json1, out2.json1);
});

test('Grok portal parser extracts Grok Build announcements and versioned changelogs cleanly', () => {
  const newsHtml = `<ul>
    <li><a href="/news/cursor-is-now-grok-build">
      <p><span>Grok Build</span><span>30 Nov 2026</span></p>
      <h4>Cursor is now Grok Build</h4>
    </a></li>
    <li><a href="/news/post-quantum-migration-with-grok-build">
      <time datetime="2026-12-04">4 Dec 2026</time>
      <span>
        <span>Grok Build</span>
        <span>Migrate to Post-Quantum Cryptography with Grok Build</span>
        <span>Updated security agents help teams move to post-quantum cryptography faster.</span>
      </span>
      <span>Read</span>
    </a></li>
  </ul>`;

  const newsItems = parseGrokPortalHtml(newsHtml, {
    baseUrl: 'https://grok.com/news',
    mode: 'news',
    lab: { id: 'xai', name: 'xAI (Grok / SpaceXSI)' },
  });
  assert.equal(newsItems.length, 2);
  assert.equal(newsItems[0].title, 'Cursor is now Grok Build');
  assert.equal(newsItems[0].publishedAt.toISOString(), '2026-11-30T00:00:00.000Z');
  assert.deepEqual(newsItems[0].categories, ['Grok Build']);
  assert.equal(newsItems[1].title, 'Migrate to Post-Quantum Cryptography with Grok Build');
  assert.ok(newsItems[1].summary.includes('post-quantum cryptography'));

  const changelogHtml = `<a href="/product/build/changelog#v2.0.5">
    <time datetime="2026-11-30">Nov 30, 2026</time>
    <span>
      <span>Grok Build 2.0.5</span>
      <span>Grok Build 2.0 unifies the Grok Build terminal interface</span>
      <span>Bringing third-party models and agent harness upgrades.</span>
    </span>
  </a>`;
  const clItems = parseGrokPortalHtml(changelogHtml, {
    baseUrl: 'https://grok.com/product/changelog',
    mode: 'changelog',
    lab: { id: 'xai', name: 'xAI (Grok / SpaceXSI)' },
  });
  assert.equal(clItems.length, 1);
  assert.equal(clItems[0].title, 'Grok Build 2.0.5: Grok Build 2.0 unifies the Grok Build terminal interface');
  assert.deepEqual(clItems[0].categories, ['Grok Build']);
});

test('Anthropic parser captures root-level flagship model vanity URLs (/claude-*) alongside /news/*', () => {
  const html = `<div>
    <article>
      <header><p><a href="/news/announcements">Announcements</a></p><time>Nov 9, 2026</time></header>
      <a href="/claude-fable-and-mythos-5-2">
        <h2>Introducing Claude Fable 5.2 and Claude Mythos 5.2</h2>
        <p>Our most capable models for daunting technical work.</p>
      </a>
    </article>
  </div>`;
  const items = parseAnthropicHtml(html, {
    baseUrl: 'https://www.anthropic.com/news',
    pathPrefix: '/news/',
    lab: { id: 'anthropic', name: 'Anthropic' },
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://www.anthropic.com/claude-fable-and-mythos-5-2');
  assert.equal(items[0].title, 'Introducing Claude Fable 5.2 and Claude Mythos 5.2');
  assert.deepEqual(items[0].categories, ['Announcements']);

  // Anthropic Engineering hosts articles under /research/* URLs, so default category must be Engineering (not Research)
  const engHtml = `<div>
    <article>
      <time>Dec 10, 2026</time>
      <h3><a href="/research/code-execution-with-mcp">Code execution with MCP</a></h3>
      <p>Building scalable agent workflows with MCP tools.</p>
    </article>
  </div>`;
  const engItems = parseAnthropicHtml(engHtml, {
    baseUrl: 'https://www.anthropic.com/engineering',
    pathPrefix: '/research/',
    lab: { id: 'anthropic', name: 'Anthropic' },
  });
  assert.equal(engItems.length, 1);
  assert.deepEqual(engItems[0].categories, ['Engineering']);
});

test('Index HTML groups entries into semantic date sections with divider headers and compiled Tailwind CSS v4', async () => {
  const items: FeedItem[] = [
    {
      id: 'https://openai.com/index/a',
      url: 'https://openai.com/index/a',
      title: 'Post A',
      summary: 'Summary A',
      publishedAt: new Date('2026-12-08T10:00:00Z'),
      categories: ['Research'],
      matchedTags: ['GPT'],
      labId: 'openai',
      labName: 'OpenAI',
    },
    {
      id: 'https://www.anthropic.com/news/b',
      url: 'https://www.anthropic.com/news/b',
      title: 'Post B',
      summary: 'Summary B',
      publishedAt: new Date('2026-12-08T05:00:00Z'),
      categories: ['Announcements'],
      matchedTags: ['Claude'],
      labId: 'anthropic',
      labName: 'Anthropic',
    },
    {
      id: 'https://grok.com/news/c',
      url: 'https://grok.com/news/c',
      title: 'Post C',
      summary: 'Summary C',
      publishedAt: new Date('2026-12-04T00:00:00Z'),
      categories: ['Grok Build'],
      matchedTags: ['Grok Build'],
      labId: 'xai',
      labName: 'xAI',
    },
  ];

  const html = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs: [
      { id: 'openai', name: 'OpenAI', tagline: 't', homepage: 'https://openai.com', badgeColor: '#10a37f' },
      { id: 'anthropic', name: 'Anthropic', tagline: 't', homepage: 'https://anthropic.com', badgeColor: '#d97757' },
      { id: 'xai', name: 'xAI', tagline: 't', homepage: 'https://grok.com/news', badgeColor: '#7c5cff' },
    ],
    combinedItems: items,
    latestDate: items[0].publishedAt,
    checkedAt: new Date('2026-12-08T12:34:00Z'),
  });

  assert.ok(html.includes('data-date="2026-12-08"'));
  assert.ok(html.includes('2026年12月8日 (火)'));
  assert.ok(html.includes('>2件</span>'));
  assert.ok(html.includes('data-date="2026-12-04"'));
  assert.ok(html.includes('2026年12月4日 (金)'));
  assert.ok(html.includes('class="date-rule '));
  // Checked & latest timestamps and per-entry cassette timestamps rendered in JST `YYYY/MM/DD HH:mm`
  assert.ok(html.includes('data-checked-at datetime="2026-12-08T12:34:00.000Z">2026/12/08 21:34</time>'));
  assert.ok(html.includes('data-latest-at datetime="2026-12-08T10:00:00.000Z">2026/12/08 19:00</time>'));
  assert.ok(html.includes('data-entry-time datetime="2026-12-08T10:00:00.000Z">2026/12/08 19:00</time>'));
  assert.ok(html.includes('data-entry-time datetime="2026-12-08T05:00:00.000Z">2026/12/08 14:00</time>'));
  assert.ok(html.includes('data-entry-time datetime="2026-12-04T00:00:00.000Z">2026/12/04 09:00</time>'));
  assert.equal(html.includes('10:00 UTC'), false);
  // Slack-style clickable date-jump triggers & single shared popover
  assert.ok(html.includes('data-date-trigger="2026-12-08"'));
  assert.ok(html.includes('aria-controls="date-jump-popover"'));
  assert.ok(html.includes('aria-expanded="false"'));
  assert.ok(html.includes('id="date-jump-popover"'));
  assert.ok(html.includes('popover="auto"'));
  assert.ok(html.includes('href="#date-2026-12-08"'));
  assert.ok(html.includes('data-jump-date="2026-12-08"'));
  assert.ok(html.includes('data-jump-count="2026-12-08">2件</span>'));
  assert.ok(html.includes('data-jump-date="2026-12-04"'));
  // Compiled anchor positioning & state utilities
  assert.ok(html.includes('@supports (position-area: block-end)'));
  assert.ok(html.includes('aria-expanded\\:border-brand'));
  assert.ok(html.includes('data-\\[current\\=true\\]\\:bg-brand-surface'));
  assert.ok(html.includes('data-\\[highlighted\\=true\\]\\:ring-2'));
  // Compiled Tailwind CSS v4 static stylesheet (zero external CDN script, zero FOUC)
  assert.ok(html.includes('@layer utilities'));
  assert.ok(html.includes('light-dark('));
  assert.equal(html.includes('@tailwindcss/browser'), false);
  // Initial screen (`index.html`) shows all feeds timeline without the per-lab cards grid
  assert.equal(html.includes('class="lab-grid '), false);
  assert.ok(html.includes('href="labs/"'));

  // With 3+ distinct dates, quick shortcuts (newest / oldest) are rendered inside the popover
  const htmlWith3Dates = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs: [
      { id: 'openai', name: 'OpenAI', tagline: 't', homepage: 'https://openai.com', badgeColor: '#10a37f' },
      { id: 'anthropic', name: 'Anthropic', tagline: 't', homepage: 'https://anthropic.com', badgeColor: '#d97757' },
      { id: 'xai', name: 'xAI', tagline: 't', homepage: 'https://grok.com/news', badgeColor: '#7c5cff' },
    ],
    combinedItems: [
      ...items,
      {
        id: 'https://openai.com/index/d',
        url: 'https://openai.com/index/d',
        title: 'Post D',
        summary: 'Summary D',
        publishedAt: new Date('2026-12-01T00:00:00Z'),
        categories: ['Research'],
        matchedTags: ['GPT'],
        labId: 'openai',
        labName: 'OpenAI',
      },
    ],
    latestDate: items[0].publishedAt,
  });
  assert.ok(htmlWith3Dates.includes('data-jump-shortcut="newest"'));
  assert.ok(htmlWith3Dates.includes('data-jump-shortcut="oldest"'));

  // Separate Labs screen (`labs/index.html`) renders per-lab subscription cards with subgrid and omits date popover
  const labsHtml = await buildLabsHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs: [
      { id: 'openai', name: 'OpenAI', tagline: 't', homepage: 'https://openai.com', badgeColor: '#10a37f' },
      { id: 'anthropic', name: 'Anthropic', tagline: 't', homepage: 'https://anthropic.com', badgeColor: '#d97757' },
      { id: 'xai', name: 'xAI', tagline: 't', homepage: 'https://grok.com/news', badgeColor: '#7c5cff' },
    ],
    labItemsMap: new Map([['openai', [items[0]]]]),
    checkedAt: new Date('2026-12-08T12:34:00Z'),
  });
  assert.ok(labsHtml.includes('class="lab-grid '));
  assert.ok(labsHtml.includes('grid-template-rows: subgrid'));
  assert.ok(labsHtml.includes('aria-current="page">ラボ別フィード一覧</a>'));
  assert.ok(labsHtml.includes('data-checked-at datetime="2026-12-08T12:34:00.000Z">2026/12/08 21:34</time>'));
  assert.ok(labsHtml.includes('>2026/12/08 19:00</time>'));
  assert.ok(labsHtml.includes('../feeds/openai.ja.xml'));
  assert.ok(labsHtml.includes('../feeds/openai.xml'));
  assert.ok(labsHtml.includes('data-lang-switch="ja"'));
  assert.ok(labsHtml.includes('data-lang-switch="en"'));
  assert.equal(labsHtml.includes('id="date-jump-popover"'), false);

  // Midnight UTC -> JST boundary alignment: `2026-12-10T19:34:56Z` (2026/12/11 04:34 JST) must group under Dec 11 JST
  const boundaryItem: FeedItem = {
    id: 'https://www.amazon.science/blog/automation-bench',
    url: 'https://www.amazon.science/blog/automation-bench',
    title: 'Shoring up the AutomationBench benchmark',
    summary: 'Benchmark analysis.',
    publishedAt: new Date('2026-12-10T19:34:56Z'),
    categories: [],
    matchedTags: [],
    labId: 'amazon',
    labName: 'Amazon (Nova / AWS AI / Science)',
  };
  const boundaryHtml = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs: [{ id: 'amazon', name: 'Amazon (Nova / AWS AI / Science)', tagline: 't', homepage: 'https://www.amazon.science/', badgeColor: '#c86400' }],
    combinedItems: [boundaryItem],
    latestDate: boundaryItem.publishedAt,
    checkedAt: new Date('2026-12-11T13:46:10Z'),
  });
  assert.ok(boundaryHtml.includes('data-date="2026-12-11"'));
  assert.ok(boundaryHtml.includes('2026年12月11日 (金)'));
  assert.equal(boundaryHtml.includes('data-date="2026-12-10"'), false);
  assert.ok(boundaryHtml.includes('data-checked-at datetime="2026-12-11T13:46:10.000Z">2026/12/11 22:46</time>'));
  assert.ok(boundaryHtml.includes('data-latest-at datetime="2026-12-10T19:34:56.000Z">2026/12/11 04:34</time>'));
  assert.ok(boundaryHtml.includes('data-entry-time datetime="2026-12-10T19:34:56.000Z">2026/12/11 04:34</time>'));
});

test('Self-hosted RSSHub client supports pure rsshub routes and automatic primary->RSSHub fallback', async () => {
  assert.equal(
    buildRsshubFeedUrl('/openai/cookbook', 'http://127.0.0.1:1200'),
    'http://127.0.0.1:1200/openai/cookbook?limit=30'
  );

  const sampleRssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Mock RSSHub Feed</title>
  <link>https://developers.openai.com/cookbook</link>
  <description>Mock RSSHub</description>
  <item>
    <title>Building multi-agent workflows with Codex and MCP</title>
    <link>https://developers.openai.com/cookbook/examples/multi-agent-codex</link>
    <guid>https://developers.openai.com/cookbook/examples/multi-agent-codex</guid>
    <pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate>
    <description>Step-by-step guide to agent orchestration.</description>
  </item>
</channel></rss>`;

  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }
    if (req.url?.startsWith('/openai/cookbook') || req.url?.startsWith('/anthropic/news')) {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
      res.end(sampleRssXml);
      return;
    }
    if (req.url === '/broken-primary') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body>changed layout with zero matching articles</body></html>');
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address() as AddressInfo;
  const prevBase = process.env.RSSHUB_BASE_URL;
  process.env.RSSHUB_BASE_URL = `http://127.0.0.1:${port}`;
  resetRsshubAvailabilityCache();

  try {
    // 1. Pure `rsshub` source
    const pureResult = await collectSourceItems(
      {
        type: 'rsshub',
        rsshubRoute: '/openai/cookbook',
        url: 'https://developers.openai.com/cookbook',
        label: 'OpenAI Cookbook (RSSHub)',
      },
      { id: 'openai', name: 'OpenAI' },
      { requireRsshub: true }
    );
    assert.equal(pureResult.via, 'rsshub:/openai/cookbook');
    assert.equal(pureResult.items.length, 1);
    assert.equal(pureResult.items[0].title, 'Building multi-agent workflows with Codex and MCP');

    // 2. Automatic fallback when primary HTML layout yields 0 items
    const fallbackResult = await collectSourceItems(
      {
        type: 'anthropic-html',
        url: `http://127.0.0.1:${port}/broken-primary`,
        rsshubFallbackRoute: '/anthropic/news',
        pathPrefix: '/news/',
        label: 'Anthropic Newsroom',
      },
      { id: 'anthropic', name: 'Anthropic' },
      { requireRsshub: true }
    );
    assert.equal(fallbackResult.via, 'rsshub-fallback:/anthropic/news');
    assert.equal(fallbackResult.items.length, 1);
    assert.ok(fallbackResult.recoveredFromError);
  } finally {
    if (prevBase === undefined) {
      delete process.env.RSSHUB_BASE_URL;
    } else {
      process.env.RSSHUB_BASE_URL = prevBase;
    }
    resetRsshubAvailabilityCache();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test('GitHub Step Summary detects new articles vs previous JSON feeds and avoids bottom-of-list backfill false positives', async () => {
  const labs = [
    { id: 'openai', name: 'OpenAI', sources: [{}, {}, {}, {}] },
    { id: 'xai', name: 'xAI (Grok / SpaceXSI)', sources: [{}, {}, {}, {}] },
  ];

  const existingOpenai: FeedItem = {
    id: 'https://openai.com/index/existing-post',
    url: 'https://openai.com/index/existing-post',
    title: 'Existing GPT Post',
    summary: 'Already published.',
    publishedAt: new Date('2026-12-08T10:00:00Z'),
    labId: 'openai',
    labName: 'OpenAI',
  };
  const newOpenai: FeedItem = {
    id: 'https://openai.com/index/new-thinking-model',
    url: 'https://openai.com/index/new-thinking-model',
    title: 'Introducing GPT-5.5 <think> [Preview]',
    summary: 'Brand new release.',
    publishedAt: new Date('2026-12-10T09:00:00Z'),
    labId: 'openai',
    labName: 'OpenAI',
  };
  const olderBackfillXai: FeedItem = {
    id: 'https://grok.com/news/old-october-post',
    url: 'https://grok.com/news/old-october-post',
    title: 'Old October Post',
    summary: 'Slid into bottom of full feed.',
    publishedAt: new Date('2026-10-01T00:00:00Z'),
    labId: 'xai',
    labName: 'xAI (Grok / SpaceXSI)',
  };
  const existingXai: FeedItem = {
    id: 'https://grok.com/news/grok-build-2',
    url: 'https://grok.com/news/grok-build-2',
    title: 'Grok Build 2.0',
    summary: 'Existing xAI post.',
    publishedAt: new Date('2026-12-04T00:00:00Z'),
    labId: 'xai',
    labName: 'xAI (Grok / SpaceXSI)',
  };

  // Mock live Pages JSON feeds (`maxItemsPerLab = 2` to test full-feed bottom backfill protection)
  const mockRemoteFeeds: Record<string, string> = {
    'https://example.github.io/rss/feed.json': JSON.stringify({
      items: [
        { id: existingOpenai.id, url: existingOpenai.url, date_modified: existingOpenai.publishedAt.toISOString() },
        { id: existingXai.id, url: existingXai.url, date_modified: existingXai.publishedAt.toISOString() },
      ],
    }),
    'https://example.github.io/rss/feeds/openai.json': JSON.stringify({
      items: [
        { id: existingOpenai.id, url: existingOpenai.url, date_modified: existingOpenai.publishedAt.toISOString() },
      ],
    }),
    'https://example.github.io/rss/feeds/xai.json': JSON.stringify({
      items: [
        { id: existingXai.id, url: existingXai.url, date_modified: existingXai.publishedAt.toISOString() },
        {
          id: 'https://grok.com/news/nov-post',
          url: 'https://grok.com/news/nov-post',
          date_modified: '2026-11-15T00:00:00.000Z',
        },
      ],
    }),
  };

  const baseline = await loadPreviousBaseline({
    siteUrl: 'https://example.github.io/rss',
    labs,
    fetchImpl: async (reqUrl: string) => {
      const cleanUrl = String(reqUrl).split('?')[0];
      const body = mockRemoteFeeds[cleanUrl];
      return body ? { ok: true, text: async () => body } : { ok: false, status: 404, text: async () => '' };
    },
  });
  assert.equal(baseline.hasBaseline, true);
  assert.equal(baseline.source, 'remote');

  // Case 1: 1 genuine new OpenAI article + 1 old xAI backfill item (which must NOT be flagged as new)
  const labItemsWithNew = new Map<string, FeedItem[]>([
    ['openai', [newOpenai, existingOpenai]],
    ['xai', [existingXai, olderBackfillXai]],
  ]);
  const diffWithNew = detectNewItems({
    labs,
    labItemsMap: labItemsWithNew,
    baseline,
    maxItemsPerLab: 2,
  });
  assert.equal(diffWithNew.allNewItems.length, 1);
  assert.equal(diffWithNew.allNewItems[0].id, newOpenai.id);
  assert.equal(diffWithNew.newItemsByLab.get('xai')?.length, 0);

  const mdWithNew = buildStepSummaryMarkdown({
    siteUrl: 'https://example.github.io/rss',
    labs,
    labItemsMap: labItemsWithNew,
    labSourceStatsMap: new Map<string, LabSourceStats>([
      ['openai', { total: 4, ok: 4, fallback: 0, failed: 0, skipped: 0 }],
      ['xai', { total: 4, ok: 4, fallback: 1, failed: 0, skipped: 0 }],
    ]),
    combinedItems: [newOpenai, existingOpenai, existingXai],
    latestDate: newOpenai.publishedAt,
    diffResult: diffWithNew,
    sourceWarnings: ['[xai] sample warning'],
  });
  assert.ok(mdWithNew.includes('## 🆕 新着記事あり（+1件）'));
  assert.ok(mdWithNew.includes('&lt;think&gt; \\[Preview\\]'));
  assert.ok(mdWithNew.includes('| **OpenAI** | 2件 | **+1** | `2026-12-10` | ✅ 正常 (4/4) |'));
  assert.ok(mdWithNew.includes('🔄 フォールバック復旧 (4/4)'));

  // Case 2: No new articles
  const labItemsUnchanged = new Map<string, FeedItem[]>([
    ['openai', [existingOpenai]],
    ['xai', [existingXai]],
  ]);
  const diffUnchanged = detectNewItems({
    labs,
    labItemsMap: labItemsUnchanged,
    baseline,
    maxItemsPerLab: 2,
  });
  assert.equal(diffUnchanged.allNewItems.length, 0);

  const mdUnchanged = buildStepSummaryMarkdown({
    siteUrl: 'https://example.github.io/rss',
    labs,
    labItemsMap: labItemsUnchanged,
    combinedItems: [existingOpenai, existingXai],
    latestDate: existingOpenai.publishedAt,
    diffResult: diffUnchanged,
  });
  assert.ok(mdUnchanged.includes('## ✅ 新着記事なし（前回から変更なし）'));
  assert.ok(mdUnchanged.includes('| **OpenAI** | 1件 | 0 | `2026-12-08` |'));
});

test('Google Workspace parser extracts AF_initDataCallback posts, strips UTM params, and filters AI announcements', async () => {
  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));

  assert.equal(
    normalizeUrl(
      'https://blog.google/company-news/inside-google/message-ceo/gemini-agent-expansion/?utm_source=tw&utm_medium=social&utm_campaign=og',
      'https://blog.google/'
    ),
    'https://blog.google/company-news/inside-google/message-ceo/gemini-agent-expansion/'
  );
  assert.equal(
    normalizeUrl(
      'https://workspace.google.com/blog/product-announcements/introducing-the-gemini-agent-and-minis-in-google-workspace?utm_source=twitter&utm_medium=unpaidsoc&utm_campaign=FY26-Q4-AMER-googleworkspace_workspaceblog_Product-Education&utm_content=-&utm_term=-&hl=en',
      'https://workspace.google.com/blog/product-announcements'
    ),
    'https://workspace.google.com/blog/product-announcements/introducing-the-gemini-agent-and-minis-in-google-workspace?hl=en'
  );

  // AF_initDataCallback payload with undated hero tuple + dated list tuple + non-AI post + channel URL
  const afPayload = [
    ['Product Announcements'],
    ['Google Workspace Blog', null, [1796880661, 89399000], null, 'https://workspace.google.com/blog'],
    [
      [
        'Product Announcements',
        'Welcome to the agentic workspace: introducing the Gemini agent and minis in Google Workspace',
        null,
        [
          'https://storage.googleapis.com/gweb-cloudblog-publish/images/hero-1800.png',
          'https://storage.googleapis.com/gweb-cloudblog-publish/images/hero-900.png 890w, https://storage.googleapis.com/gweb-cloudblog-publish/images/hero-1800.png 1780w',
        ],
        null,
        8,
        null,
        'https://workspace.google.com/blog/product-announcements/introducing-the-gemini-agent-and-minis-in-google-workspace',
        null,
      ],
      [
        'Product Announcements',
        'Welcome to the agentic workspace: introducing the Gemini agent and minis in Google Workspace',
        null,
        ['https://storage.googleapis.com/gweb-cloudblog-publish/images/hero-700.png'],
        null,
        8,
        null,
        'https://workspace.google.com/blog/product-announcements/introducing-the-gemini-agent-and-minis-in-google-workspace',
        [1796855400],
      ],
      [
        'Product Announcements',
        'Google named a Leader in the 2026–2027 IDC MarketScape for Worldwide Team Collaboration Applications',
        null,
        ['https://storage.googleapis.com/gweb-cloudblog-publish/images/idc-700.png'],
        null,
        3,
        null,
        'https://workspace.google.com/blog/product-announcements/google-named-a-leader-in-the-20262027-idc-marketscape-for-worldwide-team-collaboration-applications',
        [1796950800],
      ],
      [
        'Product Announcements',
        'Channel Index Link [Should Be Ignored]',
        null,
        null,
        null,
        1,
        null,
        'https://workspace.google.com/blog/product-announcements',
        [1796950800],
      ],
    ],
  ];
  const html = `<!doctype html><html><head></head><body>
    <script>AF_initDataCallback({key: 'ds:0', hash: '1', data:${JSON.stringify(afPayload)}, sideChannel: {}});</script>
  </body></html>`;

  const lab = { id: 'google', name: 'Google DeepMind & Gemini' };
  const parsed = parseGoogleWorkspaceBlogHtml(html, {
    baseUrl: 'https://workspace.google.com/blog/product-announcements',
    lab,
  });

  assert.equal(parsed.length, 2);
  const targetPost = parsed.find((it) => it.url.includes('introducing-the-gemini-agent-and-minis'));
  assert.ok(targetPost);
  assert.equal(targetPost.publishedAt.toISOString(), '2026-12-09T22:30:00.000Z');
  assert.deepEqual(targetPost.categories, ['Product Announcements']);
  assert.equal(targetPost.image, 'https://storage.googleapis.com/gweb-cloudblog-publish/images/hero-1800.png');
  assert.equal(targetPost.needsSummaryEnrichment, true);

  // Semantic DOM fallback when AF_initDataCallback is absent
  const fallbackHtml = `<a href="https://workspace.google.com/blog/product-announcements/built-for-trust-and-control">
    <span track-type="tag">Product Announcements</span>
    <h5>Built for trust and control: New AI agent protections in Google Workspace</h5>
    <time datetime="2026-11-25">Nov 25, 2026</time>
  </a>`;
  const fallbackParsed = parseGoogleWorkspaceBlogHtml(fallbackHtml, {
    baseUrl: 'https://workspace.google.com/blog/product-announcements',
    lab,
  });
  assert.equal(fallbackParsed.length, 1);
  assert.equal(fallbackParsed[0].publishedAt.toISOString(), '2026-11-25T00:00:00.000Z');
  assert.deepEqual(fallbackParsed[0].categories, ['Product Announcements']);

  // Relevance filter keeps CEO + Workspace Gemini announcements while rejecting MarketScape PR
  const ceoEval = evaluateFrontierRelevance(
    {
      title: 'Bringing the Gemini agent to businesses everywhere',
      url: 'https://blog.google/company-news/inside-google/message-ceo/gemini-agent-expansion/',
      categories: ['A message from our CEO', 'Google Cloud'],
    },
    config.filter
  );
  assert.equal(ceoEval.keep, true);
  assert.ok(ceoEval.matchedTags.includes('Gemini'));

  const wsEval = evaluateFrontierRelevance(targetPost, config.filter);
  assert.equal(wsEval.keep, true);
  assert.ok(wsEval.matchedTags.includes('Gemini'));

  const marketScapePost = parsed.find((it) => it.url.includes('idc-marketscape'));
  assert.ok(marketScapePost);
  const marketScapeEval = evaluateFrontierRelevance(marketScapePost, config.filter);
  assert.equal(marketScapeEval.keep, false);
});

test('Gemini translator caches translations by content hash, fails open without key, and renders bilingual RSS/OPML/HTML', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'frontier-translate-test-'));
  const cacheFile = join(tempDir, 'translation-cache.json');

  try {
    const baseItem: FeedItem = {
      id: 'https://deepmind.google/blog/introducing-gemini-4-neon/',
      url: 'https://deepmind.google/blog/introducing-gemini-4-neon/',
      title: 'Introducing Gemini 4 Neon',
      summary: 'A fast frontier model for coding and reasoning tasks.',
      publishedAt: new Date('2026-12-09T12:00:00Z'),
      categories: ['Models'],
      matchedTags: ['Gemini'],
      labId: 'google',
      labName: 'Google DeepMind & Gemini',
      labHomepage: 'https://deepmind.google/blog/',
    };

    // 1. Fails open cleanly when API key is missing and no mock is provided
    const disabledStats = await translateItemsToJapanese([baseItem], {
      cacheFile,
      apiKey: '',
    });
    assert.equal(disabledStats.enabled, false);
    assert.equal(disabledStats.errorCount, 0);
    assert.equal(baseItem.titleJa, undefined);

    // 2. First run with mock calls translator once and persists cache
    let calls = 0;
    const stats1 = await translateItemsToJapanese([baseItem], {
      cacheFile,
      apiKey: 'dummy-test-key',
      translateBatchImpl: async (batch) => {
        calls += 1;
        return batch.map((b) => ({
          index: b.index,
          titleJa: 'Gemini 4 Neon を発表。',
          summaryJa: 'コーディングと推論タスク向けの高速フロンティアモデルです。',
        }));
      },
    });
    assert.equal(calls, 1);
    assert.equal(stats1.enabled, true);
    assert.equal(stats1.translatedCount, 1);
    assert.equal(stats1.cacheHits, 0);
    assert.equal(baseItem.titleJa, 'Gemini 4 Neon を発表'); // trailing `。` trimmed for non-punctuated English title
    assert.equal(baseItem.summaryJa, 'コーディングと推論タスク向けの高速フロンティアモデルです。');

    // 3. Second run with unchanged text hits cache (0 API calls)
    const freshClone: FeedItem = { ...baseItem, titleJa: undefined, summaryJa: undefined };
    const stats2 = await translateItemsToJapanese([freshClone], {
      cacheFile,
      apiKey: 'dummy-test-key',
      translateBatchImpl: async () => {
        throw new Error('Should not call API on cache hit');
      },
    });
    assert.equal(stats2.cacheHits, 1);
    assert.equal(stats2.apiCalls, 0);
    assert.equal(freshClone.titleJa, 'Gemini 4 Neon を発表');

    // 4. Changed source summary invalidates hash and re-translates
    const changedItem: FeedItem = {
      ...baseItem,
      summary: 'Updated OGP description with agentic coding benchmarks.',
      titleJa: undefined,
      summaryJa: undefined,
    };
    const stats3 = await translateItemsToJapanese([changedItem], {
      cacheFile,
      apiKey: 'dummy-test-key',
      translateBatchImpl: async (batch) =>
        batch.map((b) => ({
          index: b.index,
          titleJa: 'Gemini 4 Neon を発表',
          summaryJa: 'エージェンティックコーディング指標を含む最新モデル概要です。',
        })),
    });
    assert.equal(stats3.translatedCount, 1);
    assert.equal(stats3.apiCalls, 1);
    assert.equal(changedItem.summaryJa, 'エージェンティックコーディング指標を含む最新モデル概要です。');

    // 5. Bilingual RSS/JSON/OPML outputs
    const jaOutputs = buildFeedOutputs({
      title: 'Frontier AI Models Feed (日本語)',
      description: 'Desc',
      siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
      rssPath: 'feed.ja.xml',
      atomPath: 'atom.ja.xml',
      jsonPath: 'feed.ja.json',
      feedLanguage: 'ja',
      items: [changedItem],
      prefixLabName: true,
    });
    const parsedJa = JSON.parse(jaOutputs.json1) as { items: Array<{ title: string; summary: string; content_html: string }> };
    assert.equal(parsedJa.items[0].title, '[Google DeepMind] Gemini 4 Neon を発表');
    assert.equal(parsedJa.items[0].summary, 'エージェンティックコーディング指標を含む最新モデル概要です。');
    assert.ok(parsedJa.items[0].content_html.includes('Original: Introducing Gemini 4 Neon'));

    const jaOpml = buildOpml({
      siteTitle: 'Frontier AI Models Feed',
      siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
      labs: [{ id: 'google', name: 'Google DeepMind & Gemini', homepage: 'https://deepmind.google/blog/' }],
      updatedDate: changedItem.publishedAt,
      feedLanguage: 'ja',
    });
    assert.ok(jaOpml.includes('https://omega-takai.github.io/frontier-ai-rss/feed.ja.xml'));
    assert.ok(jaOpml.includes('https://omega-takai.github.io/frontier-ai-rss/feeds/google.ja.xml'));

    // 6. GUI renders zero-FOUC switcher + dual-language content + synchronized feed links
    const html = await buildIndexHtml({
      siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
      siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
      labs: [{ id: 'google', name: 'Google DeepMind & Gemini', tagline: 't', homepage: 'https://deepmind.google/blog/', badgeColor: '#4285f4' }],
      combinedItems: [changedItem],
      latestDate: changedItem.publishedAt,
    });
    assert.ok(html.includes('<html lang="ja" data-feed-lang="ja">'));
    assert.ok(html.includes('property="og:image" content="https://omega-takai.github.io/frontier-ai-rss/og-image.png"'));
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(html.includes('data-lang-switch="ja"'));
    assert.ok(html.includes('data-lang-switch="en"'));
    assert.ok(html.includes('data-href-ja="feed.ja.xml"'));
    assert.ok(html.includes('data-href-en="feed.xml"'));
    assert.ok(html.includes('Gemini 4 Neon を発表'));
    assert.ok(html.includes('Introducing Gemini 4 Neon'));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('Meta AI blog parser extracts titles/dates and sortAndDedupeItems caps per-lab items in combined feed', () => {
  const sampleHtml = `
    <div>
      <a href="https://ai.meta.com/blog/introducing-muse-spark-meta-model-api/">FEATURED</a>
      <span>Research</span>
      <h3><a href="https://ai.meta.com/blog/introducing-muse-spark-meta-model-api/">Introducing Muse Spark 1.1</a></h3>
      <span>July 9, 2026</span>
    </div>
    <div>
      <a href="https://ai.meta.com/blog/llama-5-open-weights/"></a>
      <span>Open Source</span>
      <h3><a href="https://ai.meta.com/blog/llama-5-open-weights/">Introducing Llama 5 Open Weights</a></h3>
      <span>Jul 27, 2026</span>
    </div>
  `;

  const parsed = parseMetaAiBlogHtml(sampleHtml, {
    baseUrl: 'https://ai.meta.com/blog/',
    lab: { id: 'meta', name: 'Meta AI (Llama / FAIR / MSL)' },
  });
  assert.equal(parsed.length, 2);
  const muse = parsed.find((it) => it.url.includes('muse-spark'));
  assert.ok(muse);
  assert.equal(muse.title, 'Introducing Muse Spark 1.1');
  assert.equal(muse.publishedAt.toISOString(), '2026-07-09T00:00:00.000Z');
  assert.equal(muse.needsSummaryEnrichment, true);

  const items: FeedItem[] = [
    { id: 'g1', url: 'https://g/1', title: 'G1', summary: 's', publishedAt: new Date('2026-12-10T05:00:00Z'), categories: [], labId: 'google', labName: 'Google', image: null },
    { id: 'g2', url: 'https://g/2', title: 'G2', summary: 's', publishedAt: new Date('2026-12-10T04:00:00Z'), categories: [], labId: 'google', labName: 'Google', image: null },
    { id: 'g3', url: 'https://g/3', title: 'G3', summary: 's', publishedAt: new Date('2026-12-10T03:00:00Z'), categories: [], labId: 'google', labName: 'Google', image: null },
    { id: 'm1', url: 'https://m/1', title: 'M1', summary: 's', publishedAt: new Date('2026-12-10T02:00:00Z'), categories: [], labId: 'meta', labName: 'Meta', image: null },
  ];
  const balanced = sortAndDedupeItems(items, 10, 2);
  assert.deepEqual(
    balanced.map((it) => it.id),
    ['g1', 'g2', 'm1']
  );
});

test('sortAndDedupeItems deduplicates same-lab cross-posted articles with matching normalized titles within 14 days', () => {
  const crossPosted: FeedItem[] = [
    {
      id: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-decision-2/',
      url: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-decision-2/',
      title: 'Gemini Decision 2: A frontier decision model',
      summary: 'Short summary',
      publishedAt: new Date('2026-12-15T21:00:00Z'),
      categories: ['Gemini Models'],
      labId: 'google',
      labName: 'Google DeepMind & Gemini',
      image: null,
    },
    {
      id: 'https://deepmind.google/blog/gemini-decision-2-a-frontier-decision-model/',
      url: 'https://deepmind.google/blog/gemini-decision-2-a-frontier-decision-model/',
      title: 'Gemini Decision 2 — a frontier decision model',
      summary: 'A much longer and more detailed summary from DeepMind blog about Gemini Decision 2.',
      publishedAt: new Date('2026-12-15T09:55:26Z'),
      categories: ['DeepMind'],
      labId: 'google',
      labName: 'Google DeepMind & Gemini',
      image: 'https://deepmind.google/img/decision2.png',
    },
    // Different lab with identical title must NOT be merged
    {
      id: 'https://openai.com/index/gemini-decision-2',
      url: 'https://openai.com/index/gemini-decision-2',
      title: 'Gemini Decision 2: A frontier decision model',
      summary: 'Different lab item',
      publishedAt: new Date('2026-12-15T12:00:00Z'),
      categories: ['OpenAI'],
      labId: 'openai',
      labName: 'OpenAI',
      image: null,
    },
    // Same lab & same title but >14 days apart must NOT be merged
    {
      id: 'https://deepmind.google/blog/gemini-decision-2-earlier/',
      url: 'https://deepmind.google/blog/gemini-decision-2-earlier/',
      title: 'Gemini Decision 2: A frontier decision model',
      summary: 'Earlier separate announcement',
      publishedAt: new Date('2026-11-01T00:00:00Z'),
      categories: ['DeepMind'],
      labId: 'google',
      labName: 'Google DeepMind & Gemini',
      image: null,
    },
  ];

  const deduped = sortAndDedupeItems(crossPosted, 10);
  assert.equal(deduped.length, 3);
  assert.deepEqual(
    deduped.map((it) => it.id),
    [
      'https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-decision-2/',
      'https://openai.com/index/gemini-decision-2',
      'https://deepmind.google/blog/gemini-decision-2-earlier/',
    ]
  );
  // Merged entry keeps newer URL while inheriting richer image/summary/categories from the cross-post
  assert.equal(deduped[0].image, 'https://deepmind.google/img/decision2.png');
  assert.equal(
    deduped[0].summary,
    'A much longer and more detailed summary from DeepMind blog about Gemini Decision 2.'
  );
  assert.deepEqual([...(deduped[0].categories || [])].sort(), ['DeepMind', 'Gemini Models']);
});

test('parseXmlFeed flags category-only or title-identical summaries for OGP enrichment', () => {
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title>Google Research 2026: Asking bold questions, accelerating breakthroughs</title>
      <link>https://research.google/blog/asking-bold-questions-accelerating-breakthroughs/</link>
      <pubDate>Tue, 15 Dec 2026 20:59:02 GMT</pubDate>
      <description>Algorithms &amp; Theory</description>
      <category>Algorithms &amp; Theory</category>
      <category>Generative AI</category>
    </item>
    <item>
      <title>Introducing Gemini Decision 2</title>
      <link>https://blog.google/gemini-decision-2/</link>
      <pubDate>Tue, 15 Dec 2026 21:00:00 GMT</pubDate>
      <description>Introducing Gemini Decision 2</description>
    </item>
    <item>
      <title>Lyria 4: Evolving music generation into co-production</title>
      <link>https://deepmind.google/blog/lyria-4/</link>
      <pubDate>Tue, 15 Dec 2026 18:01:30 GMT</pubDate>
      <description>Our best music model yet, Lyria 4 brings deep musical understanding, studio-quality sound, and targeted editing to music AI.</description>
      <category>Models</category>
    </item>
  </channel></rss>`;

  const lab = { id: 'google', name: 'Google DeepMind & Gemini' };
  const items = parseXmlFeed(rssXml, { baseUrl: 'https://research.google/blog/rss/', lab });
  assert.equal(items.length, 3);

  const researchPost = items[0];
  assert.equal(researchPost.needsSummaryEnrichment, true);

  const titleOnlyPost = items[1];
  assert.equal(titleOnlyPost.needsSummaryEnrichment, true);

  const richPost = items[2];
  assert.equal(richPost.needsSummaryEnrichment, false);

  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <title>Atom Post With Category Only</title>
      <link rel="alternate" href="https://example.com/atom-post" />
      <published>2026-12-15T10:00:00Z</published>
      <summary>Machine Intelligence</summary>
      <category term="Machine Intelligence" />
    </entry>
  </feed>`;
  const atomItems = parseXmlFeed(atomXml, { baseUrl: 'https://example.com/atom.xml', lab });
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].needsSummaryEnrichment, true);
});

test('hasMalformedJapaneseTranslation detects Katakana+ASCII word splits and invalidates bad cached/seeded translations', async () => {
  // True positives: broken token mixes seen in production
  assert.equal(hasMalformedJapaneseTranslation('プロactiveなパーソナルエージェント'), true);
  assert.equal(hasMalformedJapaneseTranslation('Grok Buildのトータル・エコomic・インパクト™'), true);

  // True negatives: normal Japanese technical prose with English proper nouns/acronyms
  assert.equal(hasMalformedJapaneseTranslation('ClaudeユーザーとGeminiエージェントの最新API'), false);
  assert.equal(hasMalformedJapaneseTranslation('OpenAIのGPT-6とMCPサーバー対応'), false);
  assert.equal(hasMalformedJapaneseTranslation('ディーン・ボールが第三者評価の活用を探求する。'), false);

  const tempDir = await mkdtemp(join(tmpdir(), 'frontier-translate-malformed-test-'));
  const cacheFile = join(tempDir, 'translation-cache.json');
  try {
    const item: FeedItem = {
      id: 'https://blog.google/new-gemini-live-agent/',
      url: 'https://blog.google/new-gemini-live-agent/',
      title: 'The biggest upgrade to Gemini Live yet',
      summary: 'Gemini Live is evolving from a helpful voice assistant into a proactive personal agent.',
      publishedAt: new Date('2026-12-14T17:00:00Z'),
      categories: ['Gemini'],
      labId: 'google',
      labName: 'Google DeepMind & Gemini',
    };
    const hash = computeTranslationSourceHash(item.title, item.summary);
    // Pre-populate cache with a malformed cached summary
    await writeFile(
      cacheFile,
      JSON.stringify({
        version: 1,
        entries: {
          [item.id]: {
            sourceHash: hash,
            titleJa: 'Gemini Live史上最大のアップグレード',
            summaryJa: 'Gemini Liveは、プロactiveなパーソナルエージェントへと進化しています。',
            translatedAt: Date.now(),
          },
        },
      }),
      'utf8'
    );

    let apiCalled = 0;
    const stats = await translateItemsToJapanese([item], {
      cacheFile,
      apiKey: 'dummy-key',
      seededEntries: {
        [item.id]: {
          sourceHash: hash,
          titleJa: 'Gemini Live史上最大のアップグレード',
          summaryJa: 'Gemini Liveは、プロactiveなパーソナルエージェントへと進化しています。',
          translatedAt: Date.now(),
        },
      },
      translateBatchImpl: async (batch) => {
        apiCalled += 1;
        return batch.map((b) => ({
          index: b.index,
          titleJa: 'Gemini Live史上最大のアップグレード',
          summaryJa: 'Gemini Liveは、役立つ音声アシスタントからプロアクティブなパーソナルエージェントへと進化しています。',
        }));
      },
    });

    assert.equal(apiCalled, 1);
    assert.equal(stats.translatedCount, 1);
    assert.equal(stats.cacheHits, 0);
    assert.equal(
      item.summaryJa,
      'Gemini Liveは、役立つ音声アシスタントからプロアクティブなパーソナルエージェントへと進化しています。'
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('buildIndexHtml and buildLabsHtml render excluded categories notice when configured', async () => {
  const sampleItem: FeedItem = {
    id: 'https://openai.com/index/gpt-6',
    url: 'https://openai.com/index/gpt-6',
    title: 'Introducing GPT-6',
    summary: 'Our newest frontier model.',
    publishedAt: new Date('2026-12-15T12:00:00Z'),
    categories: ['Models'],
    matchedTags: ['GPT'],
    labId: 'openai',
    labName: 'OpenAI',
    labHomepage: 'https://openai.com/news',
  };
  const labs = [
    {
      id: 'openai',
      name: 'OpenAI',
      tagline: 'GPT / Codex',
      homepage: 'https://openai.com/news',
      badgeColor: '#10a37f',
      sources: [
        { type: 'rss' as const, url: 'https://openai.com/news/rss.xml', label: 'OpenAI News RSS' },
      ],
    },
  ];
  const excludedCategories = ['Research', 'Company', 'Security & Privacy'];

  const indexWithExclusions = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    combinedItems: [sampleItem],
    latestDate: sampleItem.publishedAt,
    excludedCategories,
  });
  assert.ok(indexWithExclusions.includes('<details'));
  assert.ok(indexWithExclusions.includes('data-excluded-tags'));
  assert.ok(indexWithExclusions.includes('3タグ'));
  assert.ok(indexWithExclusions.includes('Research'));
  assert.ok(indexWithExclusions.includes('Company'));
  assert.ok(indexWithExclusions.includes('Security &amp; Privacy'));

  const labsWithExclusions = await buildLabsHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    labItemsMap: new Map([['openai', [sampleItem]]]),
    excludedCategories,
  });
  assert.ok(labsWithExclusions.includes('<details'));
  assert.ok(labsWithExclusions.includes('data-excluded-tags'));
  assert.ok(labsWithExclusions.includes('3タグ'));
  assert.ok(labsWithExclusions.includes('Security &amp; Privacy'));

  const indexWithoutExclusions = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    combinedItems: [sampleItem],
    latestDate: sampleItem.publishedAt,
  });
  assert.ok(!indexWithoutExclusions.includes('data-excluded-tags'));

  const labsWithoutExclusions = await buildLabsHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    labItemsMap: new Map([['openai', [sampleItem]]]),
  });
  assert.ok(!labsWithoutExclusions.includes('data-excluded-tags'));
});

test('sources.json defines benchmarks and buildIndexHtml/buildLabsHtml render benchmark links section', async () => {
  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));
  assert.ok(Array.isArray(config.benchmarks));
  assert.equal(config.benchmarks.length, 8);
  assert.deepEqual(
    config.benchmarks.map((b) => b.id),
    [
      'buildbench',
      'oss-build-bench',
      'arena',
      'livebench',
      'artificial-analysis',
      'benchlm',
      'gpqa-diamond',
      'automationbench',
    ]
  );
  const buildBench = config.benchmarks.find((b) => b.id === 'buildbench');
  assert.ok(buildBench);
  assert.equal(buildBench.name, 'BuildBench (旧 CursorBench)');
  assert.equal(buildBench.url, 'https://grok.com/evals');
  const automationBench = config.benchmarks.find((b) => b.id === 'automationbench');
  assert.ok(automationBench);
  assert.equal(automationBench.url, 'https://zapier.com/benchmarks');

  const sampleItem: FeedItem = {
    id: 'https://openai.com/index/gpt-6',
    url: 'https://openai.com/index/gpt-6',
    title: 'Introducing GPT-6',
    summary: 'Our newest frontier model.',
    publishedAt: new Date('2026-12-15T12:00:00Z'),
    categories: ['Models'],
    matchedTags: ['GPT'],
    labId: 'openai',
    labName: 'OpenAI',
    labHomepage: 'https://openai.com/news',
  };
  const labs = [
    {
      id: 'openai',
      name: 'OpenAI',
      tagline: 'GPT / Codex',
      homepage: 'https://openai.com/news',
      badgeColor: '#10a37f',
      sources: [
        { type: 'rss' as const, url: 'https://openai.com/news/rss.xml', label: 'OpenAI News RSS' },
      ],
    },
  ];
  const sampleBenchmarks = config.benchmarks;

  const indexWithBenchmarks = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    combinedItems: [sampleItem],
    latestDate: sampleItem.publishedAt,
    benchmarks: sampleBenchmarks,
  });
  assert.ok(indexWithBenchmarks.includes('data-benchmarks-section'));
  assert.ok(indexWithBenchmarks.includes('id="benchmarks"'));
  assert.ok(!indexWithBenchmarks.includes('href="#benchmarks"'));
  assert.ok(
    indexWithBenchmarks.indexOf('data-benchmarks-section') <
      indexWithBenchmarks.indexOf('id="entryTimeline"')
  );
  assert.ok(indexWithBenchmarks.includes('モデル比較ベンチマーク早見表 (8件)'));
  assert.ok(indexWithBenchmarks.includes('1. 実務コーディング'));
  assert.ok(indexWithBenchmarks.includes('4. 高度な推論・業務自動化'));
  assert.ok(indexWithBenchmarks.includes('BuildBench (旧 CursorBench)'));
  assert.ok(indexWithBenchmarks.includes('https://grok.com/evals'));
  assert.ok(indexWithBenchmarks.includes('https://zapier.com/benchmarks'));
  assert.ok(indexWithBenchmarks.includes('おすすめのチェック手順'));
  assert.ok(indexWithBenchmarks.includes('target="_blank" rel="noopener noreferrer"'));

  const labsWithBenchmarks = await buildLabsHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    labItemsMap: new Map([['openai', [sampleItem]]]),
    benchmarks: sampleBenchmarks,
  });
  assert.ok(labsWithBenchmarks.includes('data-benchmarks-section'));
  assert.ok(labsWithBenchmarks.includes('id="benchmarks"'));
  assert.ok(
    labsWithBenchmarks.indexOf('data-benchmarks-section') <
      labsWithBenchmarks.indexOf('id="labs-heading"')
  );
  assert.ok(labsWithBenchmarks.includes('1. 実務コーディング'));
  assert.ok(labsWithBenchmarks.includes('BuildBench (旧 CursorBench)'));
  assert.ok(labsWithBenchmarks.includes('https://arena.ai/leaderboard'));
  assert.ok(labsWithBenchmarks.includes('おすすめのチェック手順'));

  const indexWithoutBenchmarks = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    combinedItems: [sampleItem],
    latestDate: sampleItem.publishedAt,
  });
  assert.ok(!indexWithoutBenchmarks.includes('data-benchmarks-section'));

  const labsWithoutBenchmarks = await buildLabsHtml({
    siteConfig: { title: 'Frontier AI Models Feed', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    labItemsMap: new Map([['openai', [sampleItem]]]),
  });
  assert.ok(!labsWithoutBenchmarks.includes('data-benchmarks-section'));
});

test('parseGeminiReleaseNotesHtml extracts dated release note entries and sources.json configures it', async () => {
  const sampleHtml = `<!doctype html><html><body>
    <div class="release-card">
      <h2>2026.12.15</h2>
      <div class="features">
        <div>
          <h3>Try computer use in the Gemini app for Mac for free</h3>
          <ul><li><div><p><b>What:</b> Automate multi-step tasks across local files, desktop apps, and the web right from the Gemini app for Mac.</p></div></li></ul>
        </div>
        <div>
          <h3>Connect Apple Mail, Notes, Reminders, Calendar, and Messages in the Gemini app for Mac</h3>
          <ul><li><div><p><b>What:</b> Connect your Apple apps directly in Gemini for Mac.</p></div></li></ul>
        </div>
      </div>
    </div>
    <div class="release-card">
      <h2>2026.12.14</h2>
      <div class="features">
        <div>
          <h3>Meet the new Gemini agent: personal, proactive, and powerful</h3>
          <ul><li><div><p><b>What:</b> A proactive agent in one continuous conversation.</p></div></li></ul>
        </div>
      </div>
    </div>
    <div>
      <h2>Change region and language</h2>
      <h3>Not a release note</h3>
    </div>
  </body></html>`;

  const lab = { id: 'google', name: 'Google DeepMind & Gemini' };
  const items = parseGeminiReleaseNotesHtml(sampleHtml, {
    canonicalBaseUrl: 'https://gemini.google/release-notes/',
    lab,
  });

  assert.equal(items.length, 3);
  assert.equal(items[0].title, 'Try computer use in the Gemini app for Mac for free');
  assert.equal(items[0].publishedAt.toISOString(), '2026-12-15T00:00:00.000Z');
  assert.equal(
    items[0].url,
    'https://gemini.google/release-notes/#2026-12-15-try-computer-use-in-the-gemini-app-for-mac-for-free'
  );
  assert.equal(items[0].id, items[0].url);
  assert.deepEqual(items[0].categories, ['Release Notes']);
  assert.equal(
    items[0].summary,
    'Automate multi-step tasks across local files, desktop apps, and the web right from the Gemini app for Mac.'
  );
  assert.equal(items[2].publishedAt.toISOString(), '2026-12-14T00:00:00.000Z');

  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));
  const evalComputerUse = evaluateFrontierRelevance(items[0], config.filter);
  assert.equal(evalComputerUse.keep, true);

  const googleLab = config.labs.find((l) => l.id === 'google');
  assert.ok(googleLab);
  const rnSource = googleLab.sources.find((s) => s.type === 'gemini-release-notes-html');
  assert.ok(rnSource);
  assert.equal(rnSource.url, 'https://gemini.google/release-notes/?hl=en');
});

test('buildIndexHtml and buildLabsHtml embed valid escaped Schema.org JSON-LD metadata', async () => {
  const sampleItem: FeedItem = {
    id: 'https://openai.com/index/gpt-6',
    url: 'https://openai.com/index/gpt-6',
    title: 'Introducing GPT-6 </script><script>alert(1)</script>',
    titleJa: 'GPT-6 発表 </script><script>alert(1)</script>',
    summary: 'Our newest frontier model.',
    publishedAt: new Date('2026-12-15T12:00:00Z'),
    categories: ['Models'],
    matchedTags: ['GPT'],
    labId: 'openai',
    labName: 'OpenAI',
    labHomepage: 'https://openai.com/news',
  };
  const labs = [
    {
      id: 'openai',
      name: 'OpenAI',
      tagline: 'GPT / Codex / ChatGPT Release Notes',
      homepage: 'https://openai.com/news',
      badgeColor: '#10a37f',
      sources: [
        { type: 'rss' as const, url: 'https://openai.com/news/rss.xml', label: 'OpenAI News RSS' },
      ],
    },
  ];
  const siteConfig = {
    title: 'Frontier AI RSS Hub',
    description: 'IT・Webエンジニア向けAIリリースハブ',
  };

  const indexHtml = await buildIndexHtml({
    siteConfig,
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    combinedItems: [sampleItem],
    latestDate: sampleItem.publishedAt,
    checkedAt: new Date('2026-12-16T00:00:00Z'),
  });

  const indexLdMatches = [...indexHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(indexLdMatches.length, 1);
  assert.ok(!indexLdMatches[0][1].includes('</script>'));

  const indexLd = JSON.parse(indexLdMatches[0][1]) as {
    '@context': string;
    '@graph': Array<Record<string, unknown>>;
  };
  assert.equal(indexLd['@context'], 'https://schema.org');
  const website = indexLd['@graph'].find((n) => n['@type'] === 'WebSite');
  const collectionPage = indexLd['@graph'].find((n) => n['@type'] === 'CollectionPage') as
    | { mainEntity?: { '@type': string; itemListElement?: Array<{ item?: { name?: string; url?: string } }> } }
    | undefined;
  assert.ok(website);
  assert.equal(website.name, 'Frontier AI RSS Hub');
  assert.ok(collectionPage);
  assert.equal(collectionPage.mainEntity?.['@type'], 'ItemList');
  assert.equal(collectionPage.mainEntity?.itemListElement?.[0]?.item?.name, sampleItem.titleJa);
  assert.equal(collectionPage.mainEntity?.itemListElement?.[0]?.item?.url, sampleItem.url);

  const labsHtml = await buildLabsHtml({
    siteConfig,
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs,
    labItemsMap: new Map([['openai', [sampleItem]]]),
    checkedAt: new Date('2026-12-16T00:00:00Z'),
  });

  const labsLdMatches = [...labsHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(labsLdMatches.length, 1);

  const labsLd = JSON.parse(labsLdMatches[0][1]) as {
    '@context': string;
    '@graph': Array<Record<string, unknown>>;
  };
  assert.equal(labsLd['@context'], 'https://schema.org');
  const labsCollection = labsLd['@graph'].find((n) => n['@type'] === 'CollectionPage') as
    | {
        breadcrumb?: { '@type': string; itemListElement?: Array<Record<string, unknown>> };
        mainEntity?: { '@type': string; itemListElement?: Array<{ item?: { name?: string; url?: string } }> };
      }
    | undefined;
  assert.ok(labsCollection);
  assert.equal(labsCollection.breadcrumb?.['@type'], 'BreadcrumbList');
  assert.equal(labsCollection.breadcrumb?.itemListElement?.length, 2);
  assert.equal(labsCollection.mainEntity?.['@type'], 'ItemList');
  assert.equal(labsCollection.mainEntity?.itemListElement?.[0]?.item?.name, 'OpenAI');
  assert.equal(labsCollection.mainEntity?.itemListElement?.[0]?.item?.url, 'https://openai.com/news');
});

test('extractOgpFromHtml and applyOgpPublishedAt enrich precise dates from JSON-LD/meta and clampFuturePublishedAt caps future dates', () => {
  // 1. JSON-LD precise datePublished
  const jsonLdHtml = `<!doctype html><html><head>
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","datePublished":"2026-12-16T10:00:38+00:00","dateModified":"2026-12-16T23:55:28+00:00"}]}</script>
  </head><body></body></html>`;
  const ogpJsonLd = extractOgpFromHtml(jsonLdHtml, 'https://about.fb.com/news/2026/12/post/');
  assert.equal(ogpJsonLd.publishedAt, '2026-12-16T10:00:38.000Z');

  // 2. Anthropic style: datePublished is midnight UTC, dateModified is same-day precise timestamp
  const anthropicHtml = `<!doctype html><html><head>
    <meta property="article:published_time" content="2026-12-16T00:00:00.000Z"/>
    <meta property="article:modified_time" content="2026-12-16T15:50:13.276Z"/>
    <script type="application/ld+json">{"@type":"Article","datePublished":"2026-12-16T00:00:00.000Z","dateModified":"2026-12-16T15:50:13.276Z"}</script>
  </head><body></body></html>`;
  const ogpAnthropic = extractOgpFromHtml(anthropicHtml, 'https://www.anthropic.com/news/model-hardware-standard-arm');
  assert.equal(ogpAnthropic.publishedAt, '2026-12-16T15:50:13.276Z');

  // 3. Google Workspace style: meta published_time with timezone offset
  const workspaceHtml = `<!doctype html><html><head>
    <meta name="published_time" content="2026-12-16T16:13:23+0900">
    <script type="application/ld+json">{"@type":"BlogPosting","datePublished":"2026-12-16"}</script>
  </head><body></body></html>`;
  const ogpWorkspace = extractOgpFromHtml(workspaceHtml, 'https://workspace.google.com/blog/product-announcements/post');
  assert.equal(ogpWorkspace.publishedAt, '2026-12-16T07:13:23.000Z');

  // 4. applyOgpPublishedAt guards
  const nowMs = Date.parse('2026-12-17T02:00:00Z');
  const makeItem = (overrides: Partial<FeedItem> = {}): FeedItem => ({
    id: 'https://www.anthropic.com/news/model-hardware-standard-arm',
    url: 'https://www.anthropic.com/news/model-hardware-standard-arm',
    title: 'Sample',
    summary: 'Summary',
    publishedAt: new Date('2026-12-16T00:00:00.000Z'),
    categories: [],
    labId: 'anthropic',
    labName: 'Anthropic',
    ...overrides,
  });

  // Valid enrichment on midnight UTC article within 3 days and <= nowMs
  const midnightItem = makeItem();
  assert.equal(applyOgpPublishedAt(midnightItem, '2026-12-16T15:50:13.276Z', nowMs), true);
  assert.equal(midnightItem.publishedAt.toISOString(), '2026-12-16T15:50:13.276Z');

  // Fragment URLs (release notes) must NOT be overwritten
  const fragmentItem = makeItem({
    id: 'https://gemini.google/release-notes/#2026-12-15-foo',
    url: 'https://gemini.google/release-notes/#2026-12-15-foo',
    publishedAt: new Date('2026-12-15T00:00:00.000Z'),
  });
  assert.equal(applyOgpPublishedAt(fragmentItem, '2026-12-16T12:00:00.000Z', nowMs), false);
  assert.equal(fragmentItem.publishedAt.toISOString(), '2026-12-15T00:00:00.000Z');

  // >3 days drift must NOT overwrite
  const staleDriftItem = makeItem({ publishedAt: new Date('2026-12-01T00:00:00.000Z') });
  assert.equal(applyOgpPublishedAt(staleDriftItem, '2026-12-16T15:50:13.276Z', nowMs), false);

  // Future OGP timestamp (> nowMs) must NOT overwrite
  const futureOgpItem = makeItem();
  assert.equal(applyOgpPublishedAt(futureOgpItem, '2026-12-17T08:00:00.000Z', nowMs), false);

  // 5. clampFuturePublishedAt caps future dates to nowMs while preserving past dates
  const pastDate = new Date('2026-12-16T12:00:00.000Z');
  const futureDate = new Date('2026-12-17T09:00:00.000Z');
  assert.equal(clampFuturePublishedAt(pastDate, nowMs).toISOString(), '2026-12-16T12:00:00.000Z');
  assert.equal(clampFuturePublishedAt(futureDate, nowMs).toISOString(), '2026-12-17T02:00:00.000Z');
});

test('filterItemsByRetention keeps items within 90-day window and falls back to latest N when empty', async () => {
  const nowMs = Date.parse('2026-12-18T00:00:00Z');
  const dayMs = 24 * 60 * 60 * 1000;
  const makeDatedItem = (id: string, daysAgo: number): FeedItem => ({
    id: `https://example.com/${id}`,
    url: `https://example.com/${id}`,
    title: id,
    summary: id,
    publishedAt: new Date(nowMs - daysAgo * dayMs),
    categories: [],
    labId: 'openai',
    labName: 'OpenAI',
  });

  const mixed = [makeDatedItem('recent-10', 10), makeDatedItem('edge-89', 89), makeDatedItem('old-95', 95)];
  const keptMixed = filterItemsByRetention(mixed, { retentionDays: 90, nowMs, minFallbackItems: 3 });
  assert.deepEqual(
    keptMixed.map((it) => it.title),
    ['recent-10', 'edge-89']
  );

  const allOld = [
    makeDatedItem('old-100', 100),
    makeDatedItem('old-95', 95),
    makeDatedItem('old-120', 120),
    makeDatedItem('old-91', 91),
    makeDatedItem('old-150', 150),
  ];
  const fallback = filterItemsByRetention(allOld, { retentionDays: 90, nowMs, minFallbackItems: 3 });
  assert.deepEqual(
    fallback.map((it) => it.title),
    ['old-91', 'old-95', 'old-100']
  );

  const noFallback = filterItemsByRetention(allOld, { retentionDays: 90, nowMs, minFallbackItems: 0 });
  assert.equal(noFallback.length, 0);

  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));
  assert.equal(config.site.retentionDays, 90);
});

test('buildIndexHtml and buildLabsHtml render Slack /feed subscribe copy buttons with ja/en URLs', async () => {
  const sampleItem: FeedItem = {
    id: 'https://openai.com/index/gpt-6',
    url: 'https://openai.com/index/gpt-6',
    title: 'Introducing GPT-6',
    summary: 'Our newest frontier model.',
    publishedAt: new Date('2026-12-15T12:00:00Z'),
    categories: ['Models'],
    labId: 'openai',
    labName: 'OpenAI',
    labHomepage: 'https://openai.com/news',
  };
  const labs = [
    {
      id: 'openai',
      name: 'OpenAI',
      tagline: 'GPT / Codex',
      homepage: 'https://openai.com/news',
      badgeColor: '#10a37f',
      sources: [],
    },
  ];
  const siteConfig = { title: 'Frontier AI RSS Hub', description: 'Desc' };
  const siteUrl = 'https://omega-takai.github.io/frontier-ai-rss';

  const indexHtml = await buildIndexHtml({
    siteConfig,
    siteUrl,
    labs,
    combinedItems: [sampleItem],
    latestDate: sampleItem.publishedAt,
  });
  assert.ok(indexHtml.includes('data-copy="/feed subscribe https://omega-takai.github.io/frontier-ai-rss/feed.ja.xml"'));
  assert.ok(indexHtml.includes('data-copy-ja="/feed subscribe https://omega-takai.github.io/frontier-ai-rss/feed.ja.xml"'));
  assert.ok(indexHtml.includes('data-copy-en="/feed subscribe https://omega-takai.github.io/frontier-ai-rss/feed.xml"'));

  const labsHtml = await buildLabsHtml({
    siteConfig,
    siteUrl,
    labs,
    labItemsMap: new Map([['openai', [sampleItem]]]),
  });
  assert.ok(labsHtml.includes('data-copy="/feed subscribe https://omega-takai.github.io/frontier-ai-rss/feeds/openai.ja.xml"'));
  assert.ok(labsHtml.includes('data-copy-en="/feed subscribe https://omega-takai.github.io/frontier-ai-rss/feeds/openai.xml"'));
});

test('Filter keeps model/API deprecation notices with Deprecation tag, rescues allowlisted research, and rejects generic noise', async () => {
  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));

  // 1. Model/API deprecation notice must be kept and tagged with Deprecation
  const deprecationNotice = evaluateFrontierRelevance(
    {
      title: 'Deprecation notice: GPT-4o API retirement on June 30',
      url: 'https://openai.com/products/release-notes/gpt-4o-deprecation',
      summary: 'Migration guide for developers moving off GPT-4o endpoints.',
      categories: ['Research'],
    },
    config.filter
  );
  assert.equal(deprecationNotice.keep, true);
  assert.equal(deprecationNotice.reason, 'matched-deprecation');
  assert.ok(deprecationNotice.matchedTags.includes('Deprecation'));
  assert.ok(deprecationNotice.matchedTags.includes('GPT'));

  // 2. Allowlist rescues primary model System Card under exempt Research category
  const systemCard = evaluateFrontierRelevance(
    {
      title: 'Introducing Claude 4.5 System Card',
      url: 'https://www.anthropic.com/research/claude-4-5-system-card',
      summary: 'Safety evaluations and model card for Claude 4.5.',
      categories: ['Research'],
    },
    config.filter
  );
  assert.equal(systemCard.keep, true);
  assert.ok(systemCard.matchedTags.includes('Claude'));

  // 3. Generic noise words ("fair", "live webinar") must NOT bypass minScore
  const fairHiring = evaluateFrontierRelevance(
    {
      title: 'How to build a fair hiring pipeline',
      url: 'https://example.com/fair-hiring',
      summary: 'Tips for equitable recruiting processes.',
      categories: [],
    },
    config.filter
  );
  assert.equal(fairHiring.keep, false);

  const liveWebinar = evaluateFrontierRelevance(
    {
      title: 'A live webinar on cloud cost optimization',
      url: 'https://example.com/live-webinar',
      summary: 'Join our upcoming summit session.',
      categories: [],
    },
    config.filter
  );
  assert.equal(liveWebinar.keep, false);
});

test('buildFeedOutputs emits JSON Feed 1.1 with date_published/authors/language and Atom <published>', () => {
  const publishedAt = new Date('2026-12-20T09:00:00Z');
  const out = buildFeedOutputs({
    title: 'Frontier AI RSS Hub',
    description: 'Desc',
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    rssPath: 'feed.ja.xml',
    atomPath: 'atom.ja.xml',
    jsonPath: 'feed.ja.json',
    feedLanguage: 'ja',
    items: [
      {
        id: 'https://claude.com/changelog/2026-12-20',
        url: 'https://claude.com/changelog/2026-12-20',
        title: 'Claude API Update',
        titleJa: 'Claude API 更新',
        summary: 'Added new API capabilities.',
        summaryJa: '新しいAPI機能を追加しました。',
        publishedAt,
        categories: ['Changelog'],
        matchedTags: ['Claude', 'Deprecation'],
        labId: 'anthropic',
        labName: 'Anthropic',
        labHomepage: 'https://www.anthropic.com/news',
      },
    ],
  });

  const parsedJson = JSON.parse(out.json1) as {
    version: string;
    language: string;
    authors?: Array<{ name: string }>;
    author?: unknown;
    items: Array<{ date_published?: string; authors?: Array<{ name: string }>; author?: unknown }>;
  };
  assert.equal(parsedJson.version, 'https://jsonfeed.org/version/1.1');
  assert.equal(parsedJson.language, 'ja');
  assert.ok(Array.isArray(parsedJson.authors) && parsedJson.authors.length === 1);
  assert.equal(parsedJson.author, undefined);
  assert.equal(parsedJson.items[0].date_published, '2026-12-20T09:00:00.000Z');
  assert.ok(Array.isArray(parsedJson.items[0].authors));
  assert.equal(parsedJson.items[0].author, undefined);
  assert.ok(out.atom1.includes('<published>2026-12-20T09:00:00.000Z</published>'));
  assert.ok(out.atom1.includes('<id>https://omega-takai.github.io/frontier-ai-rss/atom.ja.xml</id>'));
});

test('validatePublicDirectory rejects empty feeds, mojibake U+FFFD, future dates, and duplicate Atom IDs', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'frontier-validate-test-'));
  try {
    const feedsDir = join(tempDir, 'feeds');
    await writeFile(join(tempDir, 'index.html'), '<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="feed.ja.xml"><link rel="alternate" type="application/rss+xml" href="feed.xml"></head><body><a aria-current="page" href="./">Home</a></body></html>', 'utf8');
    await (await import('node:fs/promises')).mkdir(join(tempDir, 'labs'), { recursive: true });
    await writeFile(join(tempDir, 'labs', 'index.html'), '<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="../feed.ja.xml"><link rel="alternate" type="application/rss+xml" href="../feed.xml"></head><body><a aria-current="page" href="./">Labs</a></body></html>', 'utf8');
    await (await import('node:fs/promises')).mkdir(feedsDir, { recursive: true });

    const nowMs = Date.parse('2026-12-24T12:00:00Z');
    const validItem: FeedItem = {
      id: 'https://openai.com/news/test',
      url: 'https://openai.com/news/test',
      title: 'Introducing GPT-6',
      titleJa: 'GPT-6 を発表',
      summary: 'New frontier model.',
      summaryJa: '新しいフロンティアモデル。',
      publishedAt: new Date('2026-12-24T00:00:00Z'),
      labId: 'openai',
      labName: 'OpenAI',
      labHomepage: 'https://openai.com/news',
    };
    const enOut = buildFeedOutputs({
      title: 'Hub',
      description: 'Desc',
      siteUrl: 'https://example.com',
      rssPath: 'feed.xml',
      atomPath: 'atom.xml',
      jsonPath: 'feed.json',
      feedLanguage: 'en',
      items: [validItem],
    });
    const jaOut = buildFeedOutputs({
      title: 'Hub (JA)',
      description: 'Desc',
      siteUrl: 'https://example.com',
      rssPath: 'feed.ja.xml',
      atomPath: 'atom.ja.xml',
      jsonPath: 'feed.ja.json',
      feedLanguage: 'ja',
      items: [validItem],
    });
    const opml = buildOpml({
      siteTitle: 'Hub',
      siteUrl: 'https://example.com',
      labs: [{ id: 'openai', name: 'OpenAI', homepage: 'https://openai.com/news' }],
      updatedDate: validItem.publishedAt,
    });

    await Promise.all([
      writeFile(join(tempDir, 'feed.xml'), enOut.rss2, 'utf8'),
      writeFile(join(tempDir, 'atom.xml'), enOut.atom1, 'utf8'),
      writeFile(join(tempDir, 'feed.json'), enOut.json1, 'utf8'),
      writeFile(join(tempDir, 'feeds.opml'), opml, 'utf8'),
      writeFile(join(tempDir, 'feed.ja.xml'), jaOut.rss2, 'utf8'),
      writeFile(join(tempDir, 'atom.ja.xml'), jaOut.atom1, 'utf8'),
      writeFile(join(tempDir, 'feed.ja.json'), jaOut.json1, 'utf8'),
      writeFile(join(tempDir, 'feeds.ja.opml'), opml, 'utf8'),
    ]);

    // Baseline valid directory passes
    await validatePublicDirectory(tempDir, { nowMs, skipXmllint: true, logger: () => {} });

    // Mojibake U+FFFD in HTML must fail
    await writeFile(
      join(tempDir, 'index.html'),
      '<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="feed.ja.xml"><link rel="alternate" type="application/rss+xml" href="feed.xml"></head><body><a aria-current="page" href="./">ベンチマーク\uFFFD見表</a></body></html>',
      'utf8'
    );
    await assert.rejects(
      () => validatePublicDirectory(tempDir, { nowMs, skipXmllint: true, logger: () => {} }),
      /U\+FFFD/
    );

    // Restore HTML, inject empty feed.ja.json -> must fail
    await writeFile(join(tempDir, 'index.html'), '<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="feed.ja.xml"><link rel="alternate" type="application/rss+xml" href="feed.xml"></head><body><a aria-current="page" href="./">Home</a></body></html>', 'utf8');
    await writeFile(
      join(tempDir, 'feed.ja.json'),
      JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'Hub', items: [] }),
      'utf8'
    );
    await assert.rejects(
      () => validatePublicDirectory(tempDir, { nowMs, skipXmllint: true, logger: () => {} }),
      /has 0 items/
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('translateItemsToJapanese rejects malformed translations before caching and trips circuit breaker on RPD quota error', async () => {
  const hashA = computeTranslationSourceHash('Title', 'Summary', 'gemini-3.5-flash-lite');
  const hashB = computeTranslationSourceHash('Title', 'Summary', 'gemini-3.5-pro');
  assert.notEqual(hashA, hashB);

  const items: FeedItem[] = [
    {
      id: 'https://openai.com/news/1',
      url: 'https://openai.com/news/1',
      title: 'Introducing GPT-6',
      summary: 'A new model release.',
      publishedAt: new Date('2026-12-20T00:00:00Z'),
      labId: 'openai',
      labName: 'OpenAI',
    },
    {
      id: 'https://openai.com/news/2',
      url: 'https://openai.com/news/2',
      title: 'Introducing Codex 2',
      summary: 'A new coding agent.',
      publishedAt: new Date('2026-12-20T00:00:00Z'),
      labId: 'openai',
      labName: 'OpenAI',
    },
  ];

  // 1. Quality gate rejects malformed Katakana+ASCII split before caching
  const badStats = await translateItemsToJapanese([items[0]], {
    translateBatchImpl: async () => [{ index: 0, titleJa: 'プロactiveなGPT-6発表', summaryJa: '新モデル' }],
  });
  assert.equal(badStats.translatedCount, 0);
  assert.equal(items[0].titleJa, undefined);

  // 2. RPD / RESOURCE_EXHAUSTED circuit breaker stops subsequent batches immediately
  let calls = 0;
  const quotaStats = await translateItemsToJapanese(items, {
    batchSize: 1,
    retryDelayMs: 0,
    translateBatchImpl: async () => {
      calls += 1;
      throw new Error('429 RESOURCE_EXHAUSTED: daily RPD quota exceeded');
    },
  });
  assert.equal(calls, 1);
  assert.equal(quotaStats.errorCount, 2);
});

test('render-html sanitizes non-HTTP URLs, renders skip link and aria-live, and restoreLabItemsFromBaseline recovers lab feeds', async () => {
  const html = await buildIndexHtml({
    siteConfig: { title: 'Hub', description: 'Desc' },
    siteUrl: 'https://example.com',
    labs: [{ id: 'openai', name: 'OpenAI', tagline: 't', homepage: 'javascript:alert(1)', badgeColor: '#10a37f' }],
    combinedItems: [
      {
        id: 'https://openai.com/news/1',
        url: 'javascript:alert(1)',
        title: 'Malicious Link Test',
        summary: 'Summary',
        image: 'javascript:alert(2)',
        publishedAt: new Date('2026-12-24T00:00:00Z'),
        matchedTags: ['Deprecation'],
        labId: 'openai',
        labName: 'OpenAI',
      },
    ],
    latestDate: new Date('2026-12-24T00:00:00Z'),
  });
  assert.equal(html.includes('href="javascript:'), false);
  assert.equal(html.includes('src="javascript:'), false);
  assert.ok(html.includes('href="#main-content"'));
  assert.ok(html.includes('id="copy-status-live"'));
  assert.ok(html.includes('aria-live="polite"'));

  // parseSourcesConfig rejects invalid regex in filter
  assert.throws(
    () =>
      parseSourcesConfig(
        JSON.stringify({
          site: { title: 'T', description: 'D', defaultBaseUrl: 'https://example.com' },
          filter: { releaseSignalRegex: '[unclosed' },
          labs: [],
        })
      ),
    /invalid regex/
  );

  // restoreLabItemsFromBaseline restores lab items from local baseline directory
  const tempDir = await mkdtemp(join(tmpdir(), 'frontier-restore-test-'));
  try {
    const feedsDir = join(tempDir, 'feeds');
    await (await import('node:fs/promises')).mkdir(feedsDir, { recursive: true });
    const enJson = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Mistral',
      items: [
        {
          id: 'https://mistral.ai/news/mistral-large-3',
          url: 'https://mistral.ai/news/mistral-large-3',
          title: 'Introducing Mistral Large 3',
          summary: 'New open-weight model.',
          date_published: '2026-12-20T10:00:00.000Z',
          tags: ['Mistral'],
        },
      ],
    });
    const jaJson = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Mistral (JA)',
      items: [
        {
          id: 'https://mistral.ai/news/mistral-large-3',
          url: 'https://mistral.ai/news/mistral-large-3',
          title: 'Mistral Large 3 を発表',
          summary: '新しいオープンウェイトモデル。',
          date_published: '2026-12-20T10:00:00.000Z',
        },
      ],
    });
    await writeFile(join(feedsDir, 'mistral.json'), enJson, 'utf8');
    await writeFile(join(feedsDir, 'mistral.ja.json'), jaJson, 'utf8');

    const restored = await restoreLabItemsFromBaseline(
      { id: 'mistral', name: 'Mistral AI', homepage: 'https://mistral.ai/news' },
      { prevDir: tempDir, skipRemote: true }
    );
    assert.equal(restored.length, 1);
    assert.equal(restored[0].title, 'Introducing Mistral Large 3');
    assert.equal(restored[0].titleJa, 'Mistral Large 3 を発表');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('parseGeminiApiChangelog and parseAwsReleaseNotesHtml extract official API changelogs and bilingual UI renders EN labels', async () => {
  // 1. Gemini API Changelog (Markdown format)
  const geminiMd = `# Release notes

## December 18, 2026 {#12-18-2026}

*   **Gemini Helium (\`gemini-helium\`) generally available (GA)**: Released [Gemini Helium](/docs/models/gemini-helium) on both tiers.

*   **Automatic (\`AUTO\`) video processing mode**: Added \`"auto"\` video processing mode.
`;
  const geminiItems = parseGeminiApiChangelog(geminiMd, {
    canonicalBaseUrl: 'https://aistudio.google.com/docs/changelog',
    lab: { id: 'google', name: 'Google DeepMind & Gemini' },
  });
  assert.equal(geminiItems.length, 2);
  assert.equal(geminiItems[0].title, 'Gemini Helium (gemini-helium) generally available (GA)');
  assert.equal(geminiItems[0].publishedAt.toISOString(), '2026-12-18T00:00:00.000Z');
  assert.ok(geminiItems[0].url.startsWith('https://aistudio.google.com/docs/changelog#12-18-2026-'));
  assert.equal(geminiItems[1].title, 'Gemini API: Automatic (AUTO) video processing mode');

  // 2. Amazon Bedrock AgentCore Release Notes (AWS Docs HTML)
  const awsHtml = `<html><body>
    <h2 id="_december_2026">December 2026</h2>
    <h3 id="_toolkit_archived">AgentCore Starter Toolkit: Repository archived</h3>
    <p>On December 11, 2026, AWS archived the GitHub repository for Amazon Bedrock AgentCore Starter Toolkit.</p>
    <h3 id="_rust_sdk">AgentCore SDK: Rust support</h3>
    <p>The AgentCore SDK is now available for Rust.</p>
  </body></html>`;
  const awsItems = parseAwsReleaseNotesHtml(awsHtml, {
    canonicalBaseUrl: 'https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/release-notes.html',
    lab: { id: 'amazon', name: 'Amazon (Nova / AWS AI)' },
  });
  assert.equal(awsItems.length, 2);
  assert.equal(awsItems[0].publishedAt.toISOString(), '2026-12-11T00:00:00.000Z');
  assert.equal(
    awsItems[0].url,
    'https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/release-notes.html#_toolkit_archived'
  );
  // Second item has no explicit date in text; must stay within December 2026 (no underflow into Nov)
  assert.equal(awsItems[1].publishedAt.toISOString().slice(0, 10), '2026-12-01');

  // 3. sources.json externalizes tagDisplayNames and includes the 2 new changelog sources
  const config = parseSourcesConfig(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));
  assert.equal(config.filter.tagDisplayNames?.gemini, 'Gemini');
  assert.equal(config.filter.tagDisplayNames?.agentcore, 'AgentCore');
  const allTypes = config.labs.flatMap((l) => l.sources.map((s) => s.type));
  assert.ok(allTypes.includes('gemini-api-changelog'));
  assert.ok(allTypes.includes('aws-release-notes-html'));

  // 4. Web UI renders bilingual English labels alongside Japanese labels
  const html = await buildIndexHtml({
    siteConfig: { title: 'Frontier AI RSS Hub', description: 'Desc' },
    siteUrl: 'https://omega-takai.github.io/frontier-ai-rss',
    labs: [{ id: 'google', name: 'Google DeepMind & Gemini', tagline: 't', homepage: 'https://deepmind.google', badgeColor: '#4285f4' }],
    combinedItems: [geminiItems[0]],
    latestDate: geminiItems[0].publishedAt,
    benchmarks: config.benchmarks,
  });
  assert.ok(html.includes('data-text-en="All Feeds"'));
  assert.ok(html.includes('data-text-en="Per-Lab Feeds"'));
  assert.ok(html.includes('data-text-en="Copy RSS URL"'));
  assert.ok(html.includes('Latest AI Model &amp; Release Updates'));
  assert.ok(html.includes('Dec 18, 2026 (Fri)'));
  assert.ok(html.includes('AI Model Benchmarks Quick Reference'));
});

test('BRUTUS design system tokens, typography, category palette, magazine bands, and breakpoint-free liquid grids are applied', async () => {
  const sampleItem: FeedItem = {
    id: 'https://openai.com/index/gpt-6',
    url: 'https://openai.com/index/gpt-6',
    title: 'Introducing GPT-6',
    summary: 'Our newest frontier model.',
    publishedAt: new Date('2026-12-20T12:00:00Z'),
    categories: ['Models', 'Deprecation'],
    matchedTags: ['GPT'],
    labId: 'openai',
    labName: 'OpenAI',
    labHomepage: 'https://openai.com/news',
  };
  const labs = [
    {
      id: 'openai',
      name: 'OpenAI',
      tagline: 'GPT / Codex',
      homepage: 'https://openai.com/news',
      badgeColor: '#10a37f',
      sources: [{ type: 'rss' as const, url: 'https://openai.com/news/rss.xml', label: 'OpenAI News RSS' }],
    },
  ];
  const siteConfig = { title: 'Frontier AI RSS Hub', description: 'リード文テスト' };
  const siteUrl = 'https://omega-takai.github.io/frontier-ai-rss';
  const benchmarks = [
    {
      id: 'arena',
      name: 'LMArena',
      url: 'https://arena.ai/leaderboard',
      category: '2. 総合力・体感品質',
      description: 'Human preference leaderboard',
    },
  ];

  const [indexHtml, labsHtml] = await Promise.all([
    buildIndexHtml({
      siteConfig,
      siteUrl,
      labs,
      combinedItems: [sampleItem],
      latestDate: sampleItem.publishedAt,
      excludedCategories: ['Research'],
      benchmarks,
    }),
    buildLabsHtml({
      siteConfig,
      siteUrl,
      labs,
      labItemsMap: new Map([['openai', [sampleItem]]]),
      excludedCategories: ['Research'],
      benchmarks,
    }),
  ]);

  for (const [label, html] of [
    ['index.html', indexHtml],
    ['labs/index.html', labsHtml],
  ] as const) {
    // BRUTUS palette tokens
    for (const hex of ['#ffffff', '#101010', '#191919', '#e2dfd7', '#f4f3ef', '#394045', '#212729', '#e63946', '#00c6ac']) {
      assert.ok(html.includes(hex), `${label} should include BRUTUS color ${hex}`);
    }

    // BRUTUS typography: Tsukushi Gothic Pro B/E/H + futura-pt; NO Hiragino/Yu Gothic/palt
    const styleBlock = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
    assert.ok(styleBlock.includes('FOT-筑紫ゴシック Pro B'), `${label} should use Tsukushi Gothic Pro B`);
    assert.ok(styleBlock.includes('FOT-筑紫ゴシック Pro E'), `${label} should use Tsukushi Gothic Pro E`);
    assert.ok(styleBlock.includes('FOT-筑紫ゴシック Pro H'), `${label} should use Tsukushi Gothic Pro H`);
    assert.ok(styleBlock.includes('futura-pt'), `${label} should use futura-pt`);
    assert.equal(/Hiragino|YuMincho|Yu Mincho|游明朝|游ゴシック|font-feature-settings:\s*"palt"/.test(styleBlock), false, `${label} must not include BAKE/Hiragino/YuGothic fonts or palt`);

    // Tight magazine line-height 1.5
    assert.ok(html.includes('leading-[1.5]'), `${label} should use magazine line-height 1.5`);

    // Zero breakpoints (pure liquid design using minmax() grids, clamp(), and container units)
    const classAttrs = [...html.matchAll(/\bclass="([^"]*)"/g)].map((m) => m[1]);
    for (const cls of classAttrs) {
      assert.equal(/\b(?:sm|md|lg|xl|2xl):/.test(cls), false, `${label} should not use breakpoint prefixes (found in "${cls}")`);
    }
    assert.equal(/@media\s*\(\s*(?:min-width|max-width|width\s*>=|width\s*<=)/.test(styleBlock), false, `${label} stylesheet should not contain width-based @media breakpoints`);
    assert.ok(styleBlock.includes('container-type: inline-size'), `${label} should enable container-type: inline-size`);
    assert.ok(styleBlock.includes('clamp('), `${label} should use fluid clamp() values`);

    // Square corners (0px) and flat surfaces without decorative rounded pills/cards or shadows
    assert.equal(/\brounded-(?:xl|lg|md|full)\b/.test(html), false, `${label} should not retain rounded-* utilities`);
    assert.equal(/\bshadow-(?:2xs|sm|md|lg|xl)\b/.test(html), false, `${label} should not retain box shadows`);

    // Full-width magazine color bands
    assert.ok(html.includes('bg-band'), `${label} should render charcoal header band`);
    assert.ok(html.includes('bg-beige'), `${label} should render magazine beige band`);
    assert.ok(html.includes('bg-cream'), `${label} should render soft cream band`);
    assert.ok(html.includes('bg-footer'), `${label} should render footer slate band`);
  }

  // Bilingual magazine section headers + category palette + minmax() liquid grids + CSS subgrid alignment
  assert.ok(indexHtml.includes('FEATURE'));
  assert.ok(indexHtml.includes('RECOMMEND'));
  assert.ok(indexHtml.includes("WHAT'S NEW"));
  assert.ok(indexHtml.includes('entry-grid'));
  assert.ok(indexHtml.includes('entry-row row-span-5'));
  assert.ok(indexHtml.includes('grid-rows-subgrid'));
  assert.ok(indexHtml.includes('grid-template-rows: subgrid'));
  assert.ok(indexHtml.includes('aspect-[16/9]'));
  assert.ok(indexHtml.includes('RELEASE'));
  assert.ok(indexHtml.includes('repeat(auto-fill,minmax(min(100%,20rem),1fr))'));
  assert.ok(indexHtml.includes('repeat(auto-fit,minmax(min(100%,15rem),1fr))'));
  assert.ok(indexHtml.includes('bg-danger'));

  // Image-bearing entry card must remove broken <img> without hiding parent slot (preserving 5-row subgrid)
  const indexWithImage = await buildIndexHtml({
    siteConfig,
    siteUrl,
    labs,
    combinedItems: [{ ...sampleItem, image: 'https://example.com/hero.png' }],
    latestDate: sampleItem.publishedAt,
  });
  assert.ok(indexWithImage.includes('onerror="this.remove()"'));
  assert.equal(indexWithImage.includes('this.parentElement.hidden=true'), false);

  assert.ok(labsHtml.includes('DIRECTORY'));
  assert.ok(labsHtml.includes('LABS'));
  assert.ok(labsHtml.includes('SOURCES'));
  assert.ok(labsHtml.includes('grid-template-rows: subgrid'));
  assert.ok(labsHtml.includes('repeat(auto-fill,minmax(min(100%,20rem),1fr))'));
  assert.ok(labsHtml.includes('repeat(auto-fill,minmax(min(100%,26rem),1fr))'));
});

test('resizeCdnImageUrl and buildResponsiveCardImageAttrs optimize supported CDNs and skip unsupported URLs', async () => {
  // 1. assets.claude.com
  assert.equal(
    resizeCdnImageUrl('https://assets.claude.com/abc.jpg?w=2400&h=1260&fit=crop', 800),
    'https://assets.claude.com/abc.jpg?w=800&h=450&fit=crop'
  );
  assert.equal(
    resizeCdnImageUrl('https://assets.claude.com/abc.jpg?rect=438%2C0%2C1125%2C1125&w=2560&q=70&fm=webp&fit=max', 480),
    'https://assets.claude.com/abc.jpg?rect=438%2C0%2C1125%2C1125&w=480&q=70&fm=webp&fit=max'
  );
  assert.equal(
    resizeCdnImageUrl('https://assets.claude.com/bare.jpg', 800),
    'https://assets.claude.com/bare.jpg?w=800&fit=max'
  );

  // 2. images.ctfassets.net (caps at original width and scales h proportionally)
  assert.equal(
    resizeCdnImageUrl('https://images.ctfassets.net/space/id/hash/img.png?w=1600&h=900&fit=fill', 800),
    'https://images.ctfassets.net/space/id/hash/img.png?w=800&h=450&fit=fill'
  );
  const ctfCappedAttrs = buildResponsiveCardImageAttrs(
    'https://images.ctfassets.net/space/id/hash/small.png?w=600&h=300&fit=fill'
  );
  assert.equal(
    ctfCappedAttrs.src,
    'https://images.ctfassets.net/space/id/hash/small.png?w=600&h=300&fit=fill'
  );
  assert.equal(
    ctfCappedAttrs.srcset,
    'https://images.ctfassets.net/space/id/hash/small.png?w=480&h=240&fit=fill 480w, https://images.ctfassets.net/space/id/hash/small.png?w=600&h=300&fit=fill 800w'
  );

  // 3. media.x.ai (only /cdn-cgi/image/... routes)
  assert.equal(
    resizeCdnImageUrl('https://media.x.ai/cdn-cgi/image/fit=scale-down,onerror=redirect,f=auto/v1/website/a.png', 800),
    'https://media.x.ai/cdn-cgi/image/width=800,fit=scale-down,onerror=redirect,f=auto/v1/website/a.png'
  );
  assert.equal(
    resizeCdnImageUrl('https://media.x.ai/cdn-cgi/image/width=1600,fit=scale-down/v1/website/a.png', 480),
    'https://media.x.ai/cdn-cgi/image/width=480,fit=scale-down/v1/website/a.png'
  );
  assert.equal(
    resizeCdnImageUrl('https://media.x.ai/v1/custom/cover.png', 800),
    null
  );

  // 4. about.fb.com / engineering.fb.com (image extensions under /wp-content/uploads/ only)
  assert.equal(
    resizeCdnImageUrl('https://about.fb.com/wp-content/uploads/2026/11/hero.png?fit=2064%2C1161', 800),
    'https://about.fb.com/wp-content/uploads/2026/11/hero.png?fit=800%2C450'
  );
  assert.equal(
    resizeCdnImageUrl('https://about.fb.com/wp-content/uploads/2026/11/share.jpg?w=1200', 480),
    'https://about.fb.com/wp-content/uploads/2026/11/share.jpg?w=480'
  );
  assert.equal(
    resizeCdnImageUrl('https://engineering.fb.com/wp-content/uploads/2026/10/Hero.png', 800),
    'https://engineering.fb.com/wp-content/uploads/2026/10/Hero.png?w=800'
  );
  assert.equal(
    resizeCdnImageUrl('https://about.fb.com/wp-content/uploads/2026/12/Header.mp4?w=1200', 800),
    null
  );

  // 5. lh3.googleusercontent.com
  assert.equal(
    resizeCdnImageUrl('https://lh3.googleusercontent.com/abc123=w528-h297-n-nu-rw-lo', 800),
    'https://lh3.googleusercontent.com/abc123=w800-h450-n-nu-rw-lo'
  );
  assert.equal(
    resizeCdnImageUrl('https://lh3.googleusercontent.com/abc123=w528', 480),
    'https://lh3.googleusercontent.com/abc123=w480'
  );

  // Unsupported / signed CDNs remain untouched
  const unsupported = [
    'https://cdn.amazon.science/dims4/default/abc/resize/1200x630!/quality/90/?url=https%3A%2F%2Fexample.com%2Fa.png',
    'https://storage.googleapis.com/gweb-uniblog-publish-prod/images/thumb.max-600x600.format-webp.webp',
    'https://cdn.openai.com/mdx-assets/foo/bar.jpg',
    'https://mistral.ai/cms-media/api/media/file/cover.webp',
    'https://d2908q01vomqb2.cloudfront.net/abc/header.png',
    'https://scontent-nrt6-1.xx.fbcdn.net/v/t39/img.png?oh=123&oe=456',
    'https://grok.com/grok-marketing-site/images/cover.png',
  ];
  for (const url of unsupported) {
    assert.equal(resizeCdnImageUrl(url, 800), null, `expected null for ${url}`);
    assert.deepEqual(buildResponsiveCardImageAttrs(url), { src: url });
  }

  // buildIndexHtml emits srcset / sizes / w=800 for supported CDN cards
  const html = await buildIndexHtml({
    siteConfig: { title: 'Test Hub', description: 'Test desc' },
    siteUrl: 'https://example.com',
    labs: [
      {
        id: 'anthropic',
        name: 'Anthropic',
        tagline: 'Claude',
        homepage: 'https://www.anthropic.com',
        badgeColor: '#b87333',
      },
    ],
    combinedItems: [
      {
        id: 'https://claude.com/changelog/test',
        url: 'https://claude.com/changelog/test',
        title: 'Claude Code Test',
        summary: 'Summary text',
        publishedAt: new Date('2026-12-23T02:09:00Z'),
        labId: 'anthropic',
        labName: 'Anthropic',
        image: 'https://assets.claude.com/f66071070c4701ea2c37fc01b3c0f83623cf29d3.jpg?w=2400&h=1260&fit=crop',
      },
    ],
    latestDate: new Date('2026-12-23T02:09:00Z'),
  });
  assert.ok(html.includes('src="https://assets.claude.com/f66071070c4701ea2c37fc01b3c0f83623cf29d3.jpg?w=800&amp;h=450&amp;fit=crop"'));
  assert.ok(html.includes('srcset="'));
  assert.ok(html.includes('w=480&amp;h=270&amp;fit=crop 480w'));
  assert.ok(html.includes('w=800&amp;h=450&amp;fit=crop 800w'));
  assert.ok(html.includes('w=1200&amp;h=675&amp;fit=crop 1200w'));
  assert.ok(html.includes(`sizes="${CARD_IMAGE_SIZES}"`));
});

test('render-html isolates header layer, removes heavy scroll effects, sizes card images, and defers offscreen entry grids', async () => {
  // 5日分×4件（合計20件）を生成し、先頭2セクション（8件）・3セクション目（累計8件<12）は即時描画、
  // 4セクション目（累計12件>=12）以降にのみ entry-grid-deferred が付与されることを検証
  const dates = ['2026-12-30', '2026-12-29', '2026-12-28', '2026-12-27', '2026-12-26'];
  const combinedItems: FeedItem[] = dates.flatMap((date, dIdx) =>
    Array.from({ length: 4 }, (_, i) => ({
      id: `https://openai.com/news/${date}-${i}`,
      url: `https://openai.com/news/${date}-${i}`,
      title: `Release ${date} #${i}`,
      summary: 'Summary text',
      publishedAt: new Date(`${date}T${String(12 - i).padStart(2, '0')}:00:00Z`),
      labId: 'openai',
      labName: 'OpenAI',
      image: dIdx === 0 && i === 0 ? 'https://images.ctfassets.net/space/id/hash/img.png?w=1600&h=900&fit=fill' : undefined,
    }))
  );

  const html = await buildIndexHtml({
    siteConfig: { title: 'Test Hub', description: 'Test desc' },
    siteUrl: 'https://example.com',
    labs: [
      {
        id: 'openai',
        name: 'OpenAI',
        tagline: 'GPT',
        homepage: 'https://openai.com',
        badgeColor: '#00c6ac',
      },
    ],
    combinedItems,
    latestDate: combinedItems[0].publishedAt,
  });

  const styleBlock = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';

  // 1. ヘッダーのペイント封じ込めと独立合成レイヤー隔離
  assert.ok(html.includes('<header class="site-header">'));
  assert.ok(styleBlock.includes('.site-header'));
  assert.ok(styleBlock.includes('contain: layout style paint'));
  assert.ok(styleBlock.includes('will-change: transform'));
  assert.ok(styleBlock.includes('overflow-anchor: none'));

  // 2. カバー画像の明示的な固有サイズと封じ込め
  assert.ok(html.includes('width="800" height="450"'));
  assert.ok(html.includes('class="entry-cover '));
  assert.ok(styleBlock.includes('.entry-cover'));
  assert.ok(styleBlock.includes('contain: layout paint'));

  // 3. 日付ヘッダーから backdrop-blur-xs / 半透明背景が除去され、カードに不要な transition-opacity が無い
  assert.equal(html.includes('backdrop-blur-xs'), false);
  assert.equal(html.includes('bg-cream/95'), false);
  assert.ok(html.includes('sticky top-0 z-10 flex items-center gap-3 bg-cream py-2'));
  assert.equal(html.includes('transition-opacity hover:opacity-95'), false);
  assert.equal(html.includes('transition-opacity hover:opacity-90'), false);

  // 4. オフスクリーングリッドのみ content-visibility: auto を適用（先頭はファーストビュー保護）
  assert.ok(styleBlock.includes('content-visibility: auto'));
  assert.ok(styleBlock.includes('contain-intrinsic-'));

  const gridTags = [...html.matchAll(/<ul class="entry-grid[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.equal(gridTags.length, 5);
  assert.equal(gridTags[0].includes('entry-grid-deferred'), false);
  assert.equal(gridTags[1].includes('entry-grid-deferred'), false);
  assert.equal(gridTags[2].includes('entry-grid-deferred'), false);
  assert.ok(gridTags[3].includes('entry-grid-deferred'));
  assert.ok(gridTags[3].includes('--grid-intrinsic-h: 840px'));
  assert.ok(gridTags[4].includes('entry-grid-deferred'));
  assert.ok(gridTags[4].includes('--grid-intrinsic-h: 840px'));
});

test('render-html renders footer copyright, GitHub repository link, and version matching package.json', async () => {
  const pkg = JSON.parse(await readFile(join(ROOT_DIR, 'package.json'), 'utf8')) as { version: string };
  assert.equal(pkg.version, '1.4.6');

  const sampleItem: FeedItem = {
    id: 'https://openai.com/news/footer-test',
    url: 'https://openai.com/news/footer-test',
    title: 'Footer test item',
    summary: 'Summary text',
    publishedAt: new Date('2026-12-30T00:00:00Z'),
    labId: 'openai',
    labName: 'OpenAI',
  };
  const labs = [
    {
      id: 'openai',
      name: 'OpenAI',
      tagline: 'GPT',
      homepage: 'https://openai.com',
      badgeColor: '#00c6ac',
    },
  ];
  const [indexHtml, labsHtml] = await Promise.all([
    buildIndexHtml({
      siteConfig: { title: 'Test Hub', description: 'Test desc' },
      siteUrl: 'https://example.com',
      labs,
      combinedItems: [sampleItem],
      latestDate: sampleItem.publishedAt,
    }),
    buildLabsHtml({
      siteConfig: { title: 'Test Hub', description: 'Test desc' },
      siteUrl: 'https://example.com',
      labs,
      labItemsMap: new Map([['openai', [sampleItem]]]),
    }),
  ]);

  for (const [label, html] of [
    ['index.html', indexHtml],
    ['labs/index.html', labsHtml],
  ] as const) {
    assert.ok(html.includes('© OMEGA Takai'), `${label} should include copyright`);
    assert.ok(
      html.includes('href="https://github.com/omega-takai/frontier-ai-rss"'),
      `${label} should link to GitHub repository`
    );
    assert.ok(
      html.includes('target="_blank"') && html.includes('rel="noopener noreferrer"'),
      `${label} GitHub link should open safely in a new tab`
    );
    assert.ok(
      html.includes(`data-app-version>v${pkg.version}</span>`),
      `${label} should display version v${pkg.version}`
    );
  }

  // appVersion オプション上書き時のフォーマット（v 補完＆エスケープ）を検証
  const customHtml = await buildIndexHtml({
    siteConfig: { title: 'Test Hub', description: 'Test desc' },
    siteUrl: 'https://example.com',
    labs,
    combinedItems: [sampleItem],
    latestDate: sampleItem.publishedAt,
    appVersion: '2.0.0-<beta>',
  });
  assert.ok(customHtml.includes('data-app-version>v2.0.0-&lt;beta&gt;</span>'));
});

test('parseXaiReleaseNotesHtml resolves year rollover accurately and isFarFuturePublishedAt guards anomalous future timestamps', () => {
  const lab = { id: 'xai', name: 'xAI (Grok / SpaceXSI)' };
  const canonicalBaseUrl = 'https://docs.grok.com/developers/release-notes';

  const makeEntry = (id: string, title: string, dateLabel: string) => `
    <div>
      <div>${dateLabel}</div>
      <div><h3 id="${id}">${title}</h3><p>Summary for ${title}.</p></div>
    </div>`;

  // 1. 実際の2027年1月1日時点での年またぎHTML（2026年分が年号省略、2025年分から年号明示）
  const rolloverHtml = `
    <h2>December</h2>
    ${makeEntry('dec-2026', 'Ramp limits', 'December 14')}
    <h2>November</h2>
    ${makeEntry('nov-2026', 'grok-build-0.1 end of life', 'November 19')}
    <h2>January</h2>
    ${makeEntry('jan-2026', 'Batch API is released', 'January 10')}
    <h2>December 2025</h2>
    ${makeEntry('dec-2025', 'Grok Speech to Speech API', 'December 5')}
  `;
  const rolloverItems = parseXaiReleaseNotesHtml(rolloverHtml, {
    canonicalBaseUrl,
    lab,
    referenceDate: new Date('2027-01-01T09:17:52Z'),
  });
  const byId = new Map(rolloverItems.map((it) => [it.id.split('#')[1], it.publishedAt.toISOString().slice(0, 10)]));
  assert.equal(byId.get('dec-2026'), '2026-12-14');
  assert.equal(byId.get('nov-2026'), '2026-11-19');
  assert.equal(byId.get('jan-2026'), '2026-01-10');
  assert.equal(byId.get('dec-2025'), '2025-12-05');

  // 2. 2027年1月の新着が先頭に追加された後のHTML
  const newYearAddedHtml = `
    <h2>January</h2>
    ${makeEntry('jan-2027', 'Grok 5 API', 'January 2')}
    ${rolloverHtml}
  `;
  const newYearItems = parseXaiReleaseNotesHtml(newYearAddedHtml, {
    canonicalBaseUrl,
    lab,
    referenceDate: new Date('2027-01-03T00:00:00Z'),
  });
  const byIdNewYear = new Map(newYearItems.map((it) => [it.id.split('#')[1], it.publishedAt.toISOString().slice(0, 10)]));
  assert.equal(byIdNewYear.get('jan-2027'), '2027-01-02');
  assert.equal(byIdNewYear.get('dec-2026'), '2026-12-14');
  assert.equal(byIdNewYear.get('nov-2026'), '2026-11-19');
  assert.equal(byIdNewYear.get('jan-2026'), '2026-01-10');
  assert.equal(byIdNewYear.get('dec-2025'), '2025-12-05');

  // 3. 明示年号が存在しないHTML断片でも基準日時より未来にならず前年補正される
  const noExplicitYearHtml = `
    <h2>December</h2>
    ${makeEntry('dec-only', 'Late December update', 'December 14')}
  `;
  const fallbackItems = parseXaiReleaseNotesHtml(noExplicitYearHtml, {
    canonicalBaseUrl,
    lab,
    referenceDate: new Date('2027-01-01T09:00:00Z'),
  });
  assert.equal(fallbackItems.length, 1);
  assert.equal(fallbackItems[0].publishedAt.toISOString().slice(0, 10), '2026-12-14');

  // 4. isFarFuturePublishedAt の境界検証（24時間未来は許容、72時間未来は異常として検出）
  const nowMs = Date.parse('2027-01-01T09:00:00Z');
  assert.equal(isFarFuturePublishedAt(new Date(nowMs + 24 * 60 * 60 * 1000), nowMs), false);
  assert.equal(isFarFuturePublishedAt(new Date(nowMs + 72 * 60 * 60 * 1000), nowMs), true);
});
