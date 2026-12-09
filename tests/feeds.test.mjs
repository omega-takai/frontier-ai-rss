import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

import { collectSourceItems } from '../scripts/lib/collect.mjs';
import { evaluateFrontierRelevance } from '../scripts/lib/filter.mjs';
import { canonicalOgpPageUrl, extractOgpFromHtml, pruneOgpCacheEntries } from '../scripts/lib/ogp.mjs';
import { buildFeedOutputs, sortAndDedupeItems } from '../scripts/lib/render-feeds.mjs';
import { buildRsshubFeedUrl, resetRsshubAvailabilityCache } from '../scripts/lib/rsshub.mjs';
import { INVALID_CONTROL_CHARS_RE, sanitizePlainText } from '../scripts/lib/text.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

test('Rule-based frontier filter keeps model announcements & research and drops PR/IPO noise', async () => {
  const config = JSON.parse(await readFile(join(ROOT_DIR, 'data/sources.json'), 'utf8'));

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
  const parsedJson = JSON.parse(out.json1);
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

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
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
    await new Promise((resolveClose) => server.close(resolveClose));
  }
});
