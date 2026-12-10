import { shortLabLabel } from './render-feeds.ts';
import type { FeedItem, LabConfig, SiteConfig } from './types.ts';

type HtmlLabInfo = Pick<LabConfig, 'id' | 'name' | 'tagline' | 'homepage' | 'badgeColor'>;
type HtmlSiteInfo = Pick<SiteConfig, 'title' | 'description'>;

interface RenderShellParams {
  pageTitle: string;
  siteConfig: HtmlSiteInfo;
  siteUrl: string;
  labs: HtmlLabInfo[];
  activePage: 'all' | 'labs';
  rootPrefix: string;
  heroExtraHtml?: string;
  mainHtml: string;
}

/**
 * Shared CSS & HTML shell for both `public/index.html` (All Feeds timeline)
 * and `public/labs/index.html` (Per-Lab Feeds directory).
 * Follows modern-web-guidance:
 * - `color-scheme: light dark` + `light-dark()` with `@media (prefers-color-scheme: dark)` fallback
 * - Semantic `<nav>` with `aria-current="page"` (non-color indicator + `:focus-visible` + `forced-colors`)
 * - CSS Grid + `subgrid`, logical properties, `flex-wrap: balance`, `:has()` date sectioning
 */
function renderShell({
  pageTitle,
  siteConfig,
  siteUrl,
  labs,
  activePage,
  rootPrefix,
  heroExtraHtml = '',
  mainHtml,
}: RenderShellParams): string {
  const base = siteUrl.replace(/\/$/, '');

  const autodiscoveryLinks = [
    `<link rel="alternate" type="application/rss+xml" title="${esc(siteConfig.title)} (RSS 2.0)" href="${esc(`${base}/feed.xml`)}">`,
    `<link rel="alternate" type="application/atom+xml" title="${esc(siteConfig.title)} (Atom 1.0)" href="${esc(`${base}/atom.xml`)}">`,
    `<link rel="alternate" type="application/feed+json" title="${esc(siteConfig.title)} (JSON Feed)" href="${esc(`${base}/feed.json`)}">`,
    ...labs.map(
      (lab) =>
        `<link rel="alternate" type="application/rss+xml" title="${esc(lab.name)} Frontier Models (RSS 2.0)" href="${esc(`${base}/feeds/${lab.id}.xml`)}">`
    ),
  ].join('\n  ');

  const allHref = activePage === 'all' ? './' : `${rootPrefix}`;
  const labsHref = activePage === 'labs' ? './' : `${rootPrefix}labs/`;

  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${esc(pageTitle)}</title>
  <meta name="description" content="${esc(siteConfig.description)}">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23e85d1f'/%3E%3Ccircle cx='10' cy='22' r='3' fill='white'/%3E%3Cpath d='M7 13a12 12 0 0 1 12 12M7 7a18 18 0 0 1 18 18' stroke='white' stroke-width='3' stroke-linecap='round' fill='none'/%3E%3C/svg%3E">
  ${autodiscoveryLinks}
  <style>
    :root {
      color-scheme: light dark;

      --bg-light: #f6f7f9;
      --bg-dark: #0d1015;
      --surface-light: #ffffff;
      --surface-dark: #161b22;
      --surface-muted-light: #eef1f5;
      --surface-muted-dark: #1f2630;
      --ink-light: #15181e;
      --ink-dark: #eef2f7;
      --ink-muted-light: #525b68;
      --ink-muted-dark: #9aa5b4;
      --border-light: #d7dde5;
      --border-dark: #2b3441;
      --brand-light: #d94e14;
      --brand-dark: #ff7f47;
      --brand-surface-light: #fff1ea;
      --brand-surface-dark: #2a1a13;

      --bg: var(--bg-light);
      --surface: var(--surface-light);
      --surface-muted: var(--surface-muted-light);
      --ink: var(--ink-light);
      --ink-muted: var(--ink-muted-light);
      --border: var(--border-light);
      --brand: var(--brand-light);
      --brand-surface: var(--brand-surface-light);

      @media (prefers-color-scheme: dark) {
        --bg: var(--bg-dark);
        --surface: var(--surface-dark);
        --surface-muted: var(--surface-muted-dark);
        --ink: var(--ink-dark);
        --ink-muted: var(--ink-muted-dark);
        --border: var(--border-dark);
        --brand: var(--brand-dark);
        --brand-surface: var(--brand-surface-dark);
      }

      @supports (color: light-dark(white, black)) {
        --bg: light-dark(var(--bg-light), var(--bg-dark));
        --surface: light-dark(var(--surface-light), var(--surface-dark));
        --surface-muted: light-dark(var(--surface-muted-light), var(--surface-muted-dark));
        --ink: light-dark(var(--ink-light), var(--ink-dark));
        --ink-muted: light-dark(var(--ink-muted-light), var(--ink-muted-dark));
        --border: light-dark(var(--border-light), var(--border-dark));
        --brand: light-dark(var(--brand-light), var(--brand-dark));
        --brand-surface: light-dark(var(--brand-surface-light), var(--brand-surface-dark));
      }

      --radius: 12px;
      accent-color: var(--brand);
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      background-color: var(--bg);
      color: var(--ink);
      font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", system-ui, -apple-system, sans-serif;
      line-height: 1.65;
      -webkit-text-size-adjust: 100%;
    }

    code, .mono {
      font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
    }

    a {
      color: inherit;
      text-underline-offset: 3px;
    }

    :focus-visible {
      outline: 2px solid var(--brand);
      outline-offset: 2px;
    }

    .container {
      inline-size: min(1040px, 100%);
      margin-inline: auto;
      padding-inline: 20px;
      padding-block-end: 72px;
    }

    header.hero {
      padding-block: 28px 24px;
      border-block-end: 1px solid var(--border);
    }

    .top-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      justify-content: space-between;
      gap: 12px 20px;
      margin-block-end: 18px;
    }

    .brand-link {
      display: inline-flex;
      align-items: safe center;
      gap: 8px;
      text-decoration: none;
    }

    .eyebrow {
      display: inline-flex;
      align-items: safe center;
      gap: 8px;
      padding-block: 4px;
      padding-inline: 12px;
      border-radius: 999px;
      background: var(--brand-surface);
      color: var(--brand);
      border: 1px solid var(--border);
      font-size: 0.82rem;
      font-weight: 700;
    }

    .eyebrow-dot {
      inline-size: 8px;
      block-size: 8px;
      border-radius: 50%;
      background: var(--brand);
    }

    .page-nav ul {
      list-style: none;
      margin: 0;
      padding: 4px;
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      border-radius: 10px;
      background: var(--surface-muted);
      border: 1px solid var(--border);
    }

    .nav-link {
      display: inline-flex;
      align-items: safe center;
      min-block-size: 36px;
      padding-block: 6px;
      padding-inline: 14px;
      border-radius: 7px;
      font-size: 0.88rem;
      font-weight: 600;
      text-decoration: none;
      color: var(--ink-muted);
      border-block-end: 2px solid transparent;
    }

    .nav-link:hover {
      color: var(--ink);
    }

    .nav-link[aria-current="page"] {
      background: var(--surface);
      color: var(--ink);
      font-weight: 800;
      border-block-end-color: var(--brand);
      box-shadow: 0 1px 2px rgb(0 0 0 / 0.06);
    }

    @media (forced-colors: active) {
      .nav-link[aria-current="page"] {
        outline: 2px solid Highlight;
      }
    }

    h1 {
      font-size: clamp(1.65rem, 3.8vw, 2.3rem);
      line-height: 1.25;
      margin-block: 0 10px;
      text-wrap: balance;
    }

    .hero-desc {
      margin-block: 0 18px;
      color: var(--ink-muted);
      max-inline-size: 68ch;
      font-size: 0.98rem;
    }

    .primary-feed-box {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 10px;
      padding: 14px 16px;
      border-radius: var(--radius);
      background: var(--surface);
      border: 1px solid var(--border);
    }

    .feed-url-input {
      flex: 1 1 280px;
      min-inline-size: 0;
      padding-block: 9px;
      padding-inline: 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-muted);
      color: var(--ink);
      font-size: 0.88rem;
    }

    .btn-group {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .btn {
      display: inline-flex;
      align-items: safe center;
      justify-content: center;
      min-block-size: 38px;
      padding-block: 6px;
      padding-inline: 13px;
      border-radius: 8px;
      font-size: 0.85rem;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      font-family: inherit;
      transition: border-color 120ms ease, background-color 120ms ease;
    }

    .btn:hover {
      border-color: var(--brand);
    }

    .btn-primary {
      background: var(--brand);
      color: #ffffff;
      border-color: transparent;
    }

    .btn-primary:hover {
      opacity: 0.92;
    }

    .btn-outline {
      border-color: var(--brand);
      color: var(--brand);
      background: var(--brand-surface);
    }

    .btn-subtle {
      background: var(--surface-muted);
      color: var(--ink-muted);
    }

    .btn-copy {
      margin-inline-start: auto;
    }

    .status-bar {
      margin-block-start: 12px;
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      font-size: 0.82rem;
      color: var(--ink-muted);
    }

    main > section {
      padding-block-start: 28px;
    }

    .section-head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-block-end: 16px;
    }

    h2 {
      font-size: 1.25rem;
      margin: 0;
    }

    .lab-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
      gap: 16px;
    }

    .lab-card {
      grid-row: span 5;
      display: grid;
      grid-template-rows: auto auto auto 1fr auto;
      grid-template-rows: subgrid;
      row-gap: 12px;
      padding: 20px;
      border-radius: var(--radius);
      background: var(--surface);
      border: 1px solid var(--border);
      border-block-start: 3px solid var(--lab-accent, var(--brand));
    }

    .lab-card-head {
      display: flex;
      align-items: safe center;
      gap: 8px;
    }

    .lab-card-head h3 {
      margin: 0;
      font-size: 1.05rem;
      min-inline-size: 0;
    }

    .lab-dot {
      inline-size: 10px;
      block-size: 10px;
      border-radius: 50%;
      background: var(--lab-accent, var(--brand));
      flex: 0 0 auto;
    }

    .lab-count {
      margin-inline-start: auto;
      font-size: 0.78rem;
      font-weight: 700;
      padding-block: 2px;
      padding-inline: 8px;
      border-radius: 999px;
      background: var(--surface-muted);
      color: var(--ink-muted);
    }

    .lab-tagline {
      margin: 0;
      font-size: 0.86rem;
      color: var(--ink-muted);
    }

    .lab-meta {
      display: flex;
      justify-content: space-between;
      align-items: safe center;
      font-size: 0.8rem;
      color: var(--ink-muted);
    }

    .lab-meta a {
      color: var(--brand);
      font-weight: 600;
    }

    .lab-preview-list {
      list-style: none;
      margin: 0;
      padding-block-start: 10px;
      padding-inline-start: 0;
      border-block-start: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 7px;
      font-size: 0.83rem;
    }

    .lab-preview-item {
      display: flex;
      gap: 8px;
      align-items: baseline;
      min-inline-size: 0;
    }

    .lab-preview-item time {
      flex: 0 0 auto;
      font-size: 0.75rem;
      color: var(--ink-muted);
    }

    .lab-preview-item a {
      min-inline-size: 0;
      overflow: clip;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-decoration: none;
    }

    .lab-preview-item a:hover {
      color: var(--brand);
      text-decoration: underline;
    }

    .lab-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .lab-actions .btn {
      min-block-size: 34px;
      padding-inline: 10px;
      font-size: 0.8rem;
    }

    .filter-bar {
      display: flex;
      flex-wrap: wrap;
      flex-wrap: balance;
      gap: 8px;
      margin-block-end: 18px;
    }

    .filter-pill {
      min-block-size: 36px;
      padding-block: 5px;
      padding-inline: 14px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink-muted);
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
    }

    .filter-pill[aria-pressed="true"] {
      background: var(--brand-surface);
      color: var(--brand);
      border-color: var(--brand);
    }

    .timeline {
      display: flex;
      flex-direction: column;
      gap: 28px;
    }

    .date-section {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .date-section[hidden],
    .date-section:not(:has(.entry-row:not([hidden]))) {
      display: none;
    }

    .date-divider {
      position: sticky;
      inset-block-start: 0;
      z-index: 5;
      display: flex;
      align-items: safe center;
      gap: 12px;
      padding-block: 8px;
      background-color: var(--bg);
    }

    .date-heading {
      margin: 0;
      display: inline-flex;
      align-items: safe center;
      gap: 8px;
      font-size: 0.94rem;
      font-weight: 800;
      color: var(--ink);
      white-space: nowrap;
    }

    .date-marker {
      inline-size: 8px;
      block-size: 8px;
      border-radius: 50%;
      background: var(--brand);
      flex: 0 0 auto;
    }

    .date-rule {
      flex: 1 1 auto;
      block-size: 1px;
      background: var(--border);
    }

    .date-count {
      flex: 0 0 auto;
      font-size: 0.76rem;
      font-weight: 700;
      padding-block: 2px;
      padding-inline: 9px;
      border-radius: 999px;
      background: var(--surface-muted);
      color: var(--ink-muted);
      border: 1px solid var(--border);
    }

    .entry-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .entry-row {
      display: flex;
      align-items: safe center;
      gap: 16px;
      padding: 16px 18px;
      border-radius: var(--radius);
      background: var(--surface);
      border: 1px solid var(--border);
    }

    .entry-row[hidden] {
      display: none;
    }

    .entry-body {
      flex: 1 1 auto;
      min-inline-size: 0;
    }

    .entry-thumb-link {
      flex: 0 0 144px;
      inline-size: 144px;
      aspect-ratio: 16 / 9;
      border-radius: 8px;
      overflow: clip;
      background: var(--surface-muted);
      border: 1px solid var(--border);
    }

    .entry-thumb-link[hidden] {
      display: none;
    }

    .entry-thumb {
      display: block;
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }

    @media (max-width: 560px) {
      .entry-row {
        flex-direction: column-reverse;
        align-items: stretch;
      }

      .entry-thumb-link {
        flex: none;
        inline-size: 100%;
      }
    }

    .entry-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: safe center;
      gap: 8px 10px;
      margin-block-end: 6px;
      font-size: 0.8rem;
      color: var(--ink-muted);
    }

    .lab-badge {
      display: inline-flex;
      align-items: safe center;
      padding-block: 2px;
      padding-inline: 9px;
      border-radius: 999px;
      font-weight: 700;
      font-size: 0.75rem;
      color: #ffffff;
      background: var(--badge-color, var(--brand));
    }

    .tag-row {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }

    .tag {
      padding-block: 1px;
      padding-inline: 7px;
      border-radius: 6px;
      background: var(--surface-muted);
      color: var(--ink-muted);
      font-size: 0.74rem;
    }

    .entry-title {
      display: inline-block;
      font-size: 1.03rem;
      font-weight: 700;
      text-decoration: none;
      margin-block-end: 4px;
    }

    .entry-title:hover {
      color: var(--brand);
      text-decoration: underline;
    }

    .entry-snippet {
      margin: 0;
      font-size: 0.88rem;
      color: var(--ink-muted);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      line-clamp: 2;
      overflow: clip;
    }

    footer {
      margin-block-start: 48px;
      padding-block-start: 20px;
      border-block-start: 1px solid var(--border);
      font-size: 0.82rem;
      color: var(--ink-muted);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 10px;
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="hero">
      <div class="top-bar">
        <a class="brand-link" href="${esc(allHref)}">
          <span class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>Frontier AI RSS Hub</span>
        </a>
        <nav class="page-nav" aria-label="ページ切替">
          <ul>
            <li><a class="nav-link" href="${esc(allHref)}"${activePage === 'all' ? ' aria-current="page"' : ''}>すべてのフィード</a></li>
            <li><a class="nav-link" href="${esc(labsHref)}"${activePage === 'labs' ? ' aria-current="page"' : ''}>ラボ別フィード一覧</a></li>
          </ul>
        </nav>
      </div>
      ${heroExtraHtml}
    </header>

    <main>
      ${mainHtml}
    </main>

    <footer>
      <span>タイトル・リンク・短い抜粋のみを配信しています。各記事の著作権は元のAIラボに帰属します。</span>
      <span>Powered by Node.js <code>feed</code> + GitHub Pages</span>
    </footer>
  </div>

  <script>
    (function () {
      document.querySelectorAll('[data-copy]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var url = btn.getAttribute('data-copy');
          if (!url) return;
          var original = btn.textContent;
          function notify() {
            btn.textContent = 'コピー済み ✓';
            setTimeout(function () { btn.textContent = original; }, 1600);
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(notify);
          }
        });
      });

      var pills = document.querySelectorAll('.filter-pill');
      var dateSections = document.querySelectorAll('.date-section');
      pills.forEach(function (pill) {
        pill.addEventListener('click', function () {
          var target = pill.getAttribute('data-filter');
          pills.forEach(function (p) {
            p.setAttribute('aria-pressed', p === pill ? 'true' : 'false');
          });
          dateSections.forEach(function (sec) {
            var secRows = sec.querySelectorAll('.entry-row');
            var visibleCount = 0;
            secRows.forEach(function (row) {
              var show = target === 'all' || row.getAttribute('data-lab') === target;
              row.hidden = !show;
              if (show) visibleCount += 1;
            });
            sec.hidden = visibleCount === 0;
            var badge = sec.querySelector('[data-date-count]');
            if (badge) badge.textContent = visibleCount + '件';
          });
        });
      });
    })();
  </script>
</body>
</html>
`;
}

export interface BuildIndexHtmlParams {
  siteConfig: HtmlSiteInfo;
  siteUrl: string;
  labs: HtmlLabInfo[];
  combinedItems: FeedItem[];
  latestDate: Date;
}

/**
 * Render `public/index.html` — Initial screen focused directly on All Feeds timeline.
 */
export function buildIndexHtml({
  siteConfig,
  siteUrl,
  labs,
  combinedItems,
  latestDate,
}: BuildIndexHtmlParams): string {
  const base = siteUrl.replace(/\/$/, '');
  const updatedIso = latestDate.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

  const filterButtonsHtml = [
    `<button class="filter-pill" type="button" data-filter="all" aria-pressed="true">すべて (${combinedItems.length})</button>`,
    ...labs.map((lab) => {
      const count = combinedItems.filter((i) => i.labId === lab.id).length;
      return `<button class="filter-pill" type="button" data-filter="${esc(lab.id)}" aria-pressed="false">${esc(shortLabLabel(lab.id, lab.name))} (${count})</button>`;
    }),
  ].join('\n          ');

  const labColorMap: Record<string, string> = Object.fromEntries(labs.map((l) => [l.id, l.badgeColor]));

  // Group combined items by UTC date (YYYY-MM-DD) for clear visual date sectioning
  const groupedByDate = new Map<string, FeedItem[]>();
  for (const item of combinedItems) {
    const dateKey = formatShortDate(item.publishedAt);
    const list = groupedByDate.get(dateKey);
    if (list) {
      list.push(item);
    } else {
      groupedByDate.set(dateKey, [item]);
    }
  }

  const dateSectionsHtml = [...groupedByDate.entries()]
    .map(([dateKey, dayItems]) => {
      const headingId = `date-${dateKey}`;
      const humanDate = formatJapaneseDateWithWeekday(dateKey);
      const rowsHtml = dayItems
        .map((item) => {
          const badgeColor = labColorMap[item.labId] || '#6366f1';
          const tags = [...new Set([...(item.matchedTags || []), ...(item.categories || [])])].slice(0, 4);
          const tagsHtml = tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('');
          const thumbHtml = item.image
            ? `<a class="entry-thumb-link" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true"><img class="entry-thumb" src="${esc(item.image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentElement.hidden=true"></a>`
            : '';
          return `
            <li class="entry-row" data-lab="${esc(item.labId)}">
              <div class="entry-body">
                <div class="entry-meta">
                  <span class="lab-badge" style="--badge-color: ${esc(badgeColor)}">${esc(shortLabLabel(item.labId, item.labName))}</span>
                  <div class="tag-row">${tagsHtml}</div>
                </div>
                <a class="entry-title" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
                <p class="entry-snippet">${esc(item.summary)}</p>
              </div>
              ${thumbHtml}
            </li>`;
        })
        .join('\n');

      return `
        <section class="date-section" data-date="${esc(dateKey)}" aria-labelledby="${esc(headingId)}">
          <div class="date-divider">
            <h3 class="date-heading" id="${esc(headingId)}">
              <span class="date-marker" aria-hidden="true"></span>
              <time datetime="${esc(dateKey)}">${esc(humanDate)}</time>
            </h3>
            <span class="date-rule" aria-hidden="true"></span>
            <span class="date-count" data-date-count>${dayItems.length}件</span>
          </div>
          <ul class="entry-list">
            ${rowsHtml}
          </ul>
        </section>`;
    })
    .join('\n');

  const heroExtraHtml = `
      <h1>${esc(siteConfig.title)}</h1>
      <p class="hero-desc">${esc(siteConfig.description)}</p>

      <div class="primary-feed-box">
        <input
          class="feed-url-input mono"
          type="text"
          readonly
          aria-label="統合RSSフィードURL"
          value="${esc(`${base}/feed.xml`)}"
        >
        <div class="btn-group">
          <button class="btn btn-primary" type="button" data-copy="${esc(`${base}/feed.xml`)}">統合RSS URLをコピー</button>
          <a class="btn btn-outline" href="feed.xml">RSS 2.0</a>
          <a class="btn" href="atom.xml">Atom 1.0</a>
          <a class="btn" href="feed.json">JSON Feed</a>
          <a class="btn" href="feeds.opml" download="frontier-ai-feeds.opml">OPML一括購読</a>
        </div>
      </div>

      <div class="status-bar">
        <span>最新記事日時: <strong class="mono">${esc(updatedIso)}</strong></span>
        <span>12時間おき自動更新 (08:23 / 20:23 JST)</span>
        <a href="labs/" style="color: var(--brand); font-weight: 700;">ラボ別の個別フィードはこちら →</a>
      </div>`;

  const mainHtml = `
      <section aria-labelledby="recent-heading">
        <div class="section-head">
          <h2 id="recent-heading">最新のフロンティアモデル・研究トピック</h2>
        </div>
        <div class="filter-bar" role="group" aria-label="AIラボ別フィルタ">
          ${filterButtonsHtml}
        </div>
        <div class="timeline" id="entryTimeline">
          ${dateSectionsHtml}
        </div>
      </section>`;

  return renderShell({
    pageTitle: siteConfig.title,
    siteConfig,
    siteUrl,
    labs,
    activePage: 'all',
    rootPrefix: './',
    heroExtraHtml,
    mainHtml,
  });
}

export interface BuildLabsHtmlParams {
  siteConfig: HtmlSiteInfo;
  siteUrl: string;
  labs: HtmlLabInfo[];
  labItemsMap: Map<string, FeedItem[]>;
}

/**
 * Render `public/labs/index.html` — Dedicated screen for Per-Lab individual feeds.
 */
export function buildLabsHtml({ siteConfig, siteUrl, labs, labItemsMap }: BuildLabsHtmlParams): string {
  const base = siteUrl.replace(/\/$/, '');

  const labCardsHtml = labs
    .map((lab) => {
      const items = labItemsMap.get(lab.id) || [];
      const latest = items[0] ? formatShortDate(items[0].publishedAt) : '—';
      const rssUrl = `${base}/feeds/${lab.id}.xml`;
      const previewItemsHtml = items
        .slice(0, 3)
        .map(
          (it) =>
            `<li class="lab-preview-item"><time class="mono" datetime="${esc(it.publishedAt.toISOString())}">${esc(formatShortDate(it.publishedAt).slice(5))}</time><a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a></li>`
        )
        .join('');

      return `
      <article class="lab-card" style="--lab-accent: ${esc(lab.badgeColor)}">
        <div class="lab-card-head">
          <span class="lab-dot" aria-hidden="true"></span>
          <h3>${esc(lab.name)}</h3>
          <span class="lab-count">${items.length}件</span>
        </div>
        <p class="lab-tagline">${esc(lab.tagline)}</p>
        <div class="lab-meta">
          <span>最終記事: <time>${esc(latest)}</time></span>
          <a href="${esc(lab.homepage)}" target="_blank" rel="noopener noreferrer">公式ページ ↗</a>
        </div>
        <ul class="lab-preview-list" aria-label="${esc(lab.name)}の最新記事">
          ${previewItemsHtml}
        </ul>
        <div class="lab-actions">
          <a class="btn btn-outline" href="../feeds/${esc(lab.id)}.xml">RSS 2.0</a>
          <a class="btn btn-subtle" href="../feeds/${esc(lab.id)}.atom.xml">Atom</a>
          <a class="btn btn-subtle" href="../feeds/${esc(lab.id)}.json">JSON</a>
          <button class="btn btn-copy" type="button" data-copy="${esc(rssUrl)}" aria-label="${esc(lab.name)}のRSS URLをコピー">URLコピー</button>
        </div>
      </article>`;
    })
    .join('\n');

  const heroExtraHtml = `
      <h1>ラボ別フィード一覧</h1>
      <p class="hero-desc">特定のAIラボのみを個別に購読したい場合は、以下の各ラボ専用フィード（RSS 2.0 / Atom 1.0 / JSON Feed）または OPML ファイルをご利用ください。</p>
      <div class="btn-group">
        <a class="btn btn-primary" href="../feeds.opml" download="frontier-ai-feeds.opml">OPMLで全ラボを一括インポート</a>
        <a class="btn" href="../">← すべてのフィード一覧へ戻る</a>
      </div>`;

  const mainHtml = `
      <section aria-labelledby="labs-heading">
        <div class="section-head">
          <h2 id="labs-heading">配信中のAIラボ (${labs.length}社)</h2>
        </div>
        <div class="lab-grid">
          ${labCardsHtml}
        </div>
      </section>`;

  return renderShell({
    pageTitle: `ラボ別フィード一覧 — ${siteConfig.title}`,
    siteConfig,
    siteUrl,
    labs,
    activePage: 'labs',
    rootPrefix: '../',
    heroExtraHtml,
    mainHtml,
  });
}

function formatShortDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'] as const;

function formatJapaneseDateWithWeekday(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const w = WEEKDAYS_JA[utcDate.getUTCDay()];
  return `${y}年${m}月${d}日 (${w})`;
}

function esc(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
