import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFrontierRelevance } from '../scripts/lib/filter.mjs';
import { buildFeedOutputs, sortAndDedupeItems } from '../scripts/lib/render-feeds.mjs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
    siteUrl: 'https://example.github.io/frontier-ai-rss',
    rssPath: 'feed.xml',
    atomPath: 'atom.xml',
    jsonPath: 'feed.json',
    items: sampleItems,
    prefixLabName: true,
  });

  const out2 = buildFeedOutputs({
    title: 'Test Feed',
    description: 'Deterministic check',
    siteUrl: 'https://example.github.io/frontier-ai-rss',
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
