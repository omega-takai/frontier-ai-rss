import { Feed } from 'feed';

const EPOCH_FALLBACK = new Date('2026-01-01T00:00:00Z');

/**
 * Sort items deterministically: newest first, then URL ascending as tie-breaker.
 */
export function sortAndDedupeItems(items, limit = 50) {
  const byId = new Map();
  for (const item of items) {
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      continue;
    }
    // Prefer richer summary or higher score if duplicate URL across sub-feeds
    if ((item.summary?.length || 0) > (existing.summary?.length || 0)) {
      existing.summary = item.summary;
    }
    const mergedCats = new Set([...(existing.categories || []), ...(item.categories || [])]);
    existing.categories = [...mergedCats];
  }

  return [...byId.values()]
    .sort((a, b) => {
      const diff = b.publishedAt.getTime() - a.publishedAt.getTime();
      if (diff !== 0) return diff;
      return a.id.localeCompare(b.id);
    })
    .slice(0, limit);
}

/**
 * Build deterministic RSS 2.0, Atom 1.0, and JSON Feed 1.1 strings from normalized items.
 * Note: `updated` is anchored to the latest item's publishedAt so identical inputs yield identical bytes,
 * enabling HTTP 304 Conditional GET / ETag caching on GitHub Pages.
 */
export function buildFeedOutputs({
  title,
  description,
  siteUrl,
  pageLink,
  rssPath,
  atomPath,
  jsonPath,
  language = 'ja',
  items,
  prefixLabName = false,
}) {
  const base = siteUrl.replace(/\/$/, '');
  const rssUrl = `${base}/${rssPath.replace(/^\//, '')}`;
  const atomUrl = `${base}/${atomPath.replace(/^\//, '')}`;
  const jsonUrl = `${base}/${jsonPath.replace(/^\//, '')}`;
  const canonicalLink = pageLink || `${base}/`;

  const latestDate = items.length > 0 ? items[0].publishedAt : EPOCH_FALLBACK;
  const year = latestDate.getUTCFullYear();

  const feed = new Feed({
    title,
    description,
    id: rssUrl,
    link: canonicalLink,
    language,
    updated: latestDate,
    generator: 'Frontier AI Models RSS Generator (GitHub Actions + Pages)',
    copyright: `Aggregated links & short excerpts (${year}). Original rights belong to respective AI labs.`,
    feedLinks: {
      rss: rssUrl,
      atom: atomUrl,
      json: jsonUrl,
    },
    author: {
      name: 'Frontier AI Models Feed',
      link: `${base}/`,
    },
  });

  for (const item of items) {
    const displayTitle = prefixLabName ? `[${shortLabLabel(item.labId, item.labName)}] ${item.title}` : item.title;
    const allTags = [...new Set([shortLabLabel(item.labId, item.labName), ...(item.matchedTags || []), ...(item.categories || [])])]
      .map(sanitizeCategoryLabel)
      .filter(Boolean);

    const htmlSummary = buildHtmlSummary(item, allTags);

    feed.addItem({
      title: displayTitle,
      id: item.id,
      link: item.url,
      description: item.summary,
      content: htmlSummary,
      date: item.publishedAt,
      author: [
        {
          name: sanitizeAuthorName(item.labName),
          link: item.labHomepage || item.url,
        },
      ],
      category: allTags.slice(0, 6).map((name) => ({ name, term: name })),
      ...(item.image ? { image: escapeXmlAttr(item.image) } : {}),
    });
  }

  return {
    rss2: fixBareAmpersands(feed.rss2()),
    atom1: fixBareAmpersands(feed.atom1()),
    json1: feed.json1(),
    latestDate,
  };
}

/**
 * Build OPML 2.0 subscription bundle for Feedly / Inoreader / NetNewsWire / Folo.
 */
export function buildOpml({ siteTitle, siteUrl, labs, updatedDate }) {
  const base = siteUrl.replace(/\/$/, '');
  const rfc822Date = (updatedDate || EPOCH_FALLBACK).toUTCString();

  const outlines = [
    `      <outline type="rss" text="${escapeXml(siteTitle)} (All Frontier Labs)" title="${escapeXml(siteTitle)} (All Frontier Labs)" xmlUrl="${escapeXml(`${base}/feed.xml`)}" htmlUrl="${escapeXml(`${base}/`)}" />`,
    ...labs.map((lab) => {
      const label = `${lab.name} — Frontier Models`;
      return `      <outline type="rss" text="${escapeXml(label)}" title="${escapeXml(label)}" xmlUrl="${escapeXml(`${base}/feeds/${lab.id}.xml`)}" htmlUrl="${escapeXml(lab.homepage)}" />`;
    }),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${escapeXml(siteTitle)} — OPML Subscription List</title>
    <dateModified>${escapeXml(rfc822Date)}</dateModified>
    <docs>http://opml.org/spec2.opml</docs>
  </head>
  <body>
    <outline text="Frontier AI Models" title="Frontier AI Models">
${outlines.join('\n')}
    </outline>
  </body>
</opml>
`;
}

export function shortLabLabel(labId, fallbackName) {
  const map = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    google: 'Google DeepMind',
    xai: 'xAI',
    amazon: 'Amazon',
  };
  return map[labId] || fallbackName;
}

function buildHtmlSummary(item, tags) {
  const safeSummary = escapeXml(item.summary || '');
  const safeUrl = escapeXml(item.url);
  const safeLab = escapeXml(item.labName);
  const tagBadges =
    tags.length > 0
      ? `<p><small>Tags: ${tags.slice(0, 6).map((t) => escapeXml(t)).join(' · ')}</small></p>`
      : '';
  return `<p>${safeSummary}</p>${tagBadges}<p><a href="${safeUrl}">Read official post on ${safeLab} →</a></p>`;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeXmlAttr(str) {
  return escapeXml(str);
}

function sanitizeCategoryLabel(str) {
  return String(str || '')
    .replace(/&/g, 'and')
    .replace(/[<>"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeAuthorName(str) {
  return String(str || '')
    .replace(/&/g, 'and')
    .replace(/[<>]/g, '')
    .trim();
}

/**
 * Safety net against upstream `feed` package leaving bare `&` outside CDATA sections in XML attributes.
 */
function fixBareAmpersands(xml) {
  return xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, (match) =>
    match.startsWith('<![CDATA[') ? match : '&amp;'
  );
}
