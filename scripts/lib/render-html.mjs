import { shortLabLabel } from './render-feeds.mjs';

/**
 * Render static `public/index.html` catalog & preview page.
 * Follows modern-web-guidance (color-scheme + light-dark() with @media fallback, CSS Grid + subgrid,
 * logical properties, flex-wrap: balance, line-clamp with overflow: clip) and RSS autodiscovery spec.
 */
export function buildIndexHtml({ siteConfig, siteUrl, labs, labItemsMap, combinedItems, latestDate }) {
  const base = siteUrl.replace(/\/$/, '');
  const updatedIso = latestDate.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

  const autodiscoveryLinks = [
    `<link rel="alternate" type="application/rss+xml" title="${esc(siteConfig.title)} (RSS 2.0)" href="${esc(`${base}/feed.xml`)}">`,
    `<link rel="alternate" type="application/atom+xml" title="${esc(siteConfig.title)} (Atom 1.0)" href="${esc(`${base}/atom.xml`)}">`,
    `<link rel="alternate" type="application/feed+json" title="${esc(siteConfig.title)} (JSON Feed)" href="${esc(`${base}/feed.json`)}">`,
    ...labs.map(
      (lab) =>
        `<link rel="alternate" type="application/rss+xml" title="${esc(lab.name)} Frontier Models (RSS 2.0)" href="${esc(`${base}/feeds/${lab.id}.xml`)}">`
    ),
  ].join('\n  ');

  const labCardsHtml = labs
    .map((lab) => {
      const items = labItemsMap.get(lab.id) || [];
      const latest = items[0] ? formatShortDate(items[0].publishedAt) : '—';
      const rssUrl = `${base}/feeds/${lab.id}.xml`;
      const atomUrl = `${base}/feeds/${lab.id}.atom.xml`;
      const jsonUrl = `${base}/feeds/${lab.id}.json`;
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
        <div class="lab-actions">
          <a class="btn btn-outline" href="feeds/${esc(lab.id)}.xml">RSS 2.0</a>
          <a class="btn btn-subtle" href="feeds/${esc(lab.id)}.atom.xml">Atom</a>
          <a class="btn btn-subtle" href="feeds/${esc(lab.id)}.json">JSON</a>
          <button class="btn btn-copy" type="button" data-copy="${esc(rssUrl)}" aria-label="${esc(lab.name)}のRSS URLをコピー">URLコピー</button>
        </div>
      </article>`;
    })
    .join('\n');

  const filterButtonsHtml = [
    `<button class="filter-pill" type="button" data-filter="all" aria-pressed="true">すべて (${combinedItems.length})</button>`,
    ...labs.map((lab) => {
      const count = combinedItems.filter((i) => i.labId === lab.id).length;
      return `<button class="filter-pill" type="button" data-filter="${esc(lab.id)}" aria-pressed="false">${esc(shortLabLabel(lab.id, lab.name))} (${count})</button>`;
    }),
  ].join('\n        ');

  const labColorMap = Object.fromEntries(labs.map((l) => [l.id, l.badgeColor]));

  // Group combined items by UTC date (YYYY-MM-DD) for clear visual date sectioning
  const groupedByDate = new Map();
  for (const item of combinedItems) {
    const dateKey = formatShortDate(item.publishedAt);
    if (!groupedByDate.has(dateKey)) {
      groupedByDate.set(dateKey, []);
    }
    groupedByDate.get(dateKey).push(item);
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

  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${esc(siteConfig.title)}</title>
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

    .container {
      inline-size: min(1040px, 100%);
      margin-inline: auto;
      padding-inline: 20px;
      padding-block-end: 72px;
    }

    header.hero {
      padding-block: 44px 28px;
      border-block-end: 1px solid var(--border);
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

    h1 {
      font-size: clamp(1.75rem, 4vw, 2.5rem);
      line-height: 1.25;
      margin-block: 14px 10px;
      text-wrap: balance;
    }

    .hero-desc {
      margin-block: 0 20px;
      color: var(--ink-muted);
      max-inline-size: 68ch;
      font-size: 1rem;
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
      padding-block-start: 36px;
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
      font-size: 1.3rem;
      margin: 0;
    }

    .lab-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 14px;
    }

    .lab-card {
      grid-row: span 4;
      display: grid;
      grid-template-rows: auto 1fr auto auto;
      grid-template-rows: subgrid;
      row-gap: 10px;
      padding: 18px;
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
      font-size: 1.02rem;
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
      margin-block-end: 16px;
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
      <span class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>Frontier AI RSS Hub</span>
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
        <span>配信方式: GitHub Actions (cron) + GitHub Pages 静的配信</span>
        <span>フィルタ: フロンティアモデル・APIリリース・先端研究抽出</span>
      </div>
    </header>

    <main>
      <section aria-labelledby="labs-heading">
        <div class="section-head">
          <h2 id="labs-heading">ラボ別フィード一覧</h2>
        </div>
        <div class="lab-grid">
          ${labCardsHtml}
        </div>
      </section>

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
      </section>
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

function formatShortDate(date) {
  return date.toISOString().slice(0, 10);
}

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

function formatJapaneseDateWithWeekday(yyyyMmDd) {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const w = WEEKDAYS_JA[utcDate.getUTCDay()];
  return `${y}年${m}月${d}日 (${w})`;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
