import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { compile } from 'tailwindcss';

import { shortLabLabel } from './render-feeds.ts';
import type { BenchmarkLink, FeedItem, LabConfig, SiteConfig } from './types.ts';

type HtmlLabInfo = Pick<LabConfig, 'id' | 'name' | 'tagline' | 'homepage' | 'badgeColor'> &
  Partial<Pick<LabConfig, 'sources'>>;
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
  jsonLd?: Record<string, unknown>;
}

function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const require = createRequire(import.meta.url);
const TAILWIND_INDEX_CSS_PATH = require.resolve('tailwindcss/index.css');
const TAILWIND_PKG_DIR = dirname(TAILWIND_INDEX_CSS_PATH);

/**
 * Tailwind CSS v4 CSS-first configuration (`@theme` + `light-dark()` semantic tokens with `@media` fallback).
 * Compiled in-memory during `generate.ts` via pure-JS `tailwindcss` (zero subdependencies, zero separate build step,
 * zero client-side JS runtime, zero FOUC, zero external CDN dependency).
 */
const TAILWIND_INPUT_CSS = `
@import "tailwindcss";

@theme {
  --font-sans: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", system-ui, -apple-system, sans-serif;
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;

  --color-canvas: var(--token-canvas);
  --color-surface: var(--token-surface);
  --color-surface-muted: var(--token-surface-muted);
  --color-ink: var(--token-ink);
  --color-ink-muted: var(--token-ink-muted);
  --color-line: var(--token-line);
  --color-brand: var(--token-brand);
  --color-brand-surface: var(--token-brand-surface);
}

@layer base {
  :root {
    color-scheme: light dark;

    --token-canvas-light: #f6f7f9;
    --token-canvas-dark: #0d1015;
    --token-surface-light: #ffffff;
    --token-surface-dark: #161b22;
    --token-surface-muted-light: #eef1f5;
    --token-surface-muted-dark: #1f2630;
    --token-ink-light: #15181e;
    --token-ink-dark: #eef2f7;
    --token-ink-muted-light: #525b68;
    --token-ink-muted-dark: #9aa5b4;
    --token-line-light: #d7dde5;
    --token-line-dark: #2b3441;
    --token-brand-light: #d94e14;
    --token-brand-dark: #ff7f47;
    --token-brand-surface-light: #fff1ea;
    --token-brand-surface-dark: #2a1a13;

    --token-canvas: var(--token-canvas-light);
    --token-surface: var(--token-surface-light);
    --token-surface-muted: var(--token-surface-muted-light);
    --token-ink: var(--token-ink-light);
    --token-ink-muted: var(--token-ink-muted-light);
    --token-line: var(--token-line-light);
    --token-brand: var(--token-brand-light);
    --token-brand-surface: var(--token-brand-surface-light);

    @media (prefers-color-scheme: dark) {
      --token-canvas: var(--token-canvas-dark);
      --token-surface: var(--token-surface-dark);
      --token-surface-muted: var(--token-surface-muted-dark);
      --token-ink: var(--token-ink-dark);
      --token-ink-muted: var(--token-ink-muted-dark);
      --token-line: var(--token-line-dark);
      --token-brand: var(--token-brand-dark);
      --token-brand-surface: var(--token-brand-surface-dark);
    }

    @supports (color: light-dark(white, black)) {
      --token-canvas: light-dark(var(--token-canvas-light), var(--token-canvas-dark));
      --token-surface: light-dark(var(--token-surface-light), var(--token-surface-dark));
      --token-surface-muted: light-dark(var(--token-surface-muted-light), var(--token-surface-muted-dark));
      --token-ink: light-dark(var(--token-ink-light), var(--token-ink-dark));
      --token-ink-muted: light-dark(var(--token-ink-muted-light), var(--token-ink-muted-dark));
      --token-line: light-dark(var(--token-line-light), var(--token-line-dark));
      --token-brand: light-dark(var(--token-brand-light), var(--token-brand-dark));
      --token-brand-surface: light-dark(var(--token-brand-surface-light), var(--token-brand-surface-dark));
    }

    accent-color: var(--token-brand);
  }

  :focus-visible {
    outline: 2px solid var(--token-brand);
    outline-offset: 2px;
  }

  @media (forced-colors: active) {
    [aria-current="page"] {
      outline: 2px solid Highlight;
    }
  }

  /* Auto-hide date section when client-side lab filter hides every entry inside it */
  .date-section:not(:has(.entry-row:not([hidden]))) {
    display: none;
  }

  /* Zero-FOUC language visibility controlled by <html data-feed-lang="ja|en"> */
  :root[data-feed-lang="ja"] [data-lang-text="en"] {
    display: none;
  }

  :root:not([data-feed-lang="ja"]) [data-lang-text="ja"] {
    display: none;
  }
}

/* Anchored date-jump popover (CSS Anchor Positioning with progressive fixed fallback) */
@supports (position-area: block-end) {
  #date-jump-popover {
    position-anchor: --active-date-trigger;
    inset: auto;
    margin: 0;
    margin-block-start: 6px;
    position-area: block-end span-inline-end;
    position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
  }
}

@supports not (position-area: block-end) {
  #date-jump-popover {
    position: fixed;
    inset: auto;
    margin: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  @supports selector(:popover-open) {
    #date-jump-popover {
      opacity: 0;
      transition: opacity 0.14s ease, display 0.14s ease allow-discrete, overlay 0.14s ease allow-discrete;
    }

    #date-jump-popover:popover-open {
      opacity: 1;
    }

    @starting-style {
      #date-jump-popover:popover-open {
        opacity: 0;
      }
    }
  }
}
`;

type TailwindCompiler = Awaited<ReturnType<typeof compile>>;
let cachedCompilerPromise: Promise<TailwindCompiler> | null = null;

function getTailwindCompiler(): Promise<TailwindCompiler> {
  if (!cachedCompilerPromise) {
    cachedCompilerPromise = (async () => {
      const twIndexContent = await readFile(TAILWIND_INDEX_CSS_PATH, 'utf8');
      return compile(TAILWIND_INPUT_CSS, {
        base: TAILWIND_PKG_DIR,
        loadStylesheet: async (id, base) => {
          if (id === 'tailwindcss' || id === 'tailwindcss/index.css') {
            return {
              path: TAILWIND_INDEX_CSS_PATH,
              base: TAILWIND_PKG_DIR,
              content: twIndexContent,
            };
          }
          throw new Error(`Unexpected stylesheet import "${id}" from "${base}"`);
        },
      });
    })();
  }
  return cachedCompilerPromise;
}

/**
 * Extract unique sorted Tailwind utility candidates from `class="..."` attributes in rendered HTML.
 */
export function extractTailwindCandidates(htmlFragment: string): string[] {
  const candidates = new Set<string>();
  const classAttrRe = /\bclass="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = classAttrRe.exec(htmlFragment)) !== null) {
    for (const token of match[1].split(/\s+/)) {
      if (token) candidates.add(token);
    }
  }
  return [...candidates].sort();
}

async function renderShell({
  pageTitle,
  siteConfig,
  siteUrl,
  labs,
  activePage,
  rootPrefix,
  heroExtraHtml = '',
  mainHtml,
  jsonLd,
}: RenderShellParams): Promise<string> {
  const base = siteUrl.replace(/\/$/, '');
  const canonicalUrl = activePage === 'all' ? `${base}/` : `${base}/labs/`;
  const ogImageUrl = `${base}/og-image.png`;

  const autodiscoveryLinks = [
    `<link rel="alternate" type="application/rss+xml" hreflang="ja" title="${esc(siteConfig.title)} — 日本語 (RSS 2.0)" href="${esc(`${base}/feed.ja.xml`)}">`,
    `<link rel="alternate" type="application/atom+xml" hreflang="ja" title="${esc(siteConfig.title)} — 日本語 (Atom 1.0)" href="${esc(`${base}/atom.ja.xml`)}">`,
    `<link rel="alternate" type="application/feed+json" hreflang="ja" title="${esc(siteConfig.title)} — 日本語 (JSON Feed)" href="${esc(`${base}/feed.ja.json`)}">`,
    `<link rel="alternate" type="application/rss+xml" hreflang="en" title="${esc(siteConfig.title)} — English (RSS 2.0)" href="${esc(`${base}/feed.xml`)}">`,
    `<link rel="alternate" type="application/atom+xml" hreflang="en" title="${esc(siteConfig.title)} — English (Atom 1.0)" href="${esc(`${base}/atom.xml`)}">`,
    `<link rel="alternate" type="application/feed+json" hreflang="en" title="${esc(siteConfig.title)} — English (JSON Feed)" href="${esc(`${base}/feed.json`)}">`,
    ...labs.flatMap((lab) => [
      `<link rel="alternate" type="application/rss+xml" hreflang="ja" title="${esc(lab.name)} Frontier Models — 日本語 (RSS 2.0)" href="${esc(`${base}/feeds/${lab.id}.ja.xml`)}">`,
      `<link rel="alternate" type="application/rss+xml" hreflang="en" title="${esc(lab.name)} Frontier Models — English (RSS 2.0)" href="${esc(`${base}/feeds/${lab.id}.xml`)}">`,
    ]),
  ].join('\n  ');

  const allHref = activePage === 'all' ? './' : `${rootPrefix}`;
  const labsHref = activePage === 'labs' ? './' : `${rootPrefix}labs/`;
  const navLinkClass =
    'inline-flex min-h-9 items-center rounded-lg border-b-2 border-transparent px-3.5 py-1.5 text-sm font-semibold text-ink-muted transition-colors hover:text-ink aria-[current=page]:border-b-brand aria-[current=page]:bg-surface aria-[current=page]:font-extrabold aria-[current=page]:text-ink aria-[current=page]:shadow-2xs';
  const langBtnClass =
    'inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-transparent px-3 py-1 text-xs font-semibold text-ink-muted transition-colors hover:text-ink aria-pressed:border-brand aria-pressed:bg-brand-surface aria-pressed:font-extrabold aria-pressed:text-brand aria-pressed:shadow-2xs';

  const bodyMarkup = `<body class="min-h-dvh bg-canvas font-sans leading-relaxed text-ink antialiased">
  <a href="#main-content" class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-brand focus:px-3.5 focus:py-2 focus:text-sm focus:font-bold focus:text-white">メインコンテンツへスキップ</a>
  <div id="copy-status-live" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
  <div class="mx-auto w-full max-w-5xl px-5 pb-20">
    <header class="border-b border-line pt-7 pb-6">
      <div class="mb-4.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <a class="inline-flex items-center gap-2 no-underline" href="${esc(allHref)}">
          <span class="inline-flex items-center gap-2 rounded-full border border-line bg-brand-surface px-3 py-1 text-xs font-bold text-brand">
            <span class="size-2 rounded-full bg-brand" aria-hidden="true"></span>
            Frontier AI RSS Hub
          </span>
        </a>
        <div class="flex flex-wrap items-center gap-2">
          <nav aria-label="ページ切替">
            <ul class="flex flex-wrap gap-1 rounded-xl border border-line bg-surface-muted p-1">
              <li><a class="${navLinkClass}" href="${esc(allHref)}"${activePage === 'all' ? ' aria-current="page"' : ''}>すべてのフィード</a></li>
              <li><a class="${navLinkClass}" href="${esc(labsHref)}"${activePage === 'labs' ? ' aria-current="page"' : ''}>ラボ別フィード一覧</a></li>
            </ul>
          </nav>
          <div class="flex items-center gap-1 rounded-xl border border-line bg-surface-muted p-1" role="group" aria-label="フィード言語切替">
            <button type="button" class="${langBtnClass}" data-lang-switch="ja" aria-pressed="true">日本語</button>
            <button type="button" class="${langBtnClass}" data-lang-switch="en" aria-pressed="false">English</button>
          </div>
        </div>
      </div>
      ${heroExtraHtml}
    </header>

    <main id="main-content">
      ${mainHtml}
    </main>

    <footer class="mt-12 flex flex-wrap justify-between gap-2.5 border-t border-line pt-5 text-xs text-ink-muted">
      <span>タイトル・リンク・短い抜粋のみを配信しています。各記事の著作権は元のAIラボに帰属します。</span>
      <span>Powered by Node.js <code class="font-mono">feed</code> + Tailwind CSS v4 + GitHub Pages</span>
    </footer>
  </div>

  <script>
    (function () {
      var LANG_STORAGE_KEY = 'frontier-ai-feed-lang';
      var langButtons = document.querySelectorAll('[data-lang-switch]');
      var langInputs = document.querySelectorAll('[data-value-ja][data-value-en]');
      var langCopyButtons = document.querySelectorAll('[data-copy-ja][data-copy-en]');
      var langLinks = document.querySelectorAll('[data-href-ja][data-href-en]');

      function applyFeedLanguage(rawLang, persist) {
        var lang = rawLang === 'en' ? 'en' : 'ja';
        document.documentElement.setAttribute('data-feed-lang', lang);
        document.documentElement.lang = lang;
        langButtons.forEach(function (btn) {
          btn.setAttribute('aria-pressed', btn.getAttribute('data-lang-switch') === lang ? 'true' : 'false');
        });
        langInputs.forEach(function (el) {
          var nextVal = el.getAttribute(lang === 'ja' ? 'data-value-ja' : 'data-value-en');
          if (nextVal) el.value = nextVal;
          el.scrollLeft = el.scrollWidth;
        });
        langCopyButtons.forEach(function (el) {
          var nextCopy = el.getAttribute(lang === 'ja' ? 'data-copy-ja' : 'data-copy-en');
          if (nextCopy) el.setAttribute('data-copy', nextCopy);
        });
        langLinks.forEach(function (el) {
          var nextHref = el.getAttribute(lang === 'ja' ? 'data-href-ja' : 'data-href-en');
          if (nextHref) el.setAttribute('href', nextHref);
          var nextDownload = el.getAttribute(lang === 'ja' ? 'data-download-ja' : 'data-download-en');
          if (nextDownload) el.setAttribute('download', nextDownload);
        });
        if (persist) {
          try {
            localStorage.setItem(LANG_STORAGE_KEY, lang);
          } catch (e) {
            // ignore storage blocks
          }
        }
      }

      var initialLang = document.documentElement.getAttribute('data-feed-lang') === 'en' ? 'en' : 'ja';
      applyFeedLanguage(initialLang, false);

      langButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
          applyFeedLanguage(btn.getAttribute('data-lang-switch'), true);
        });
      });

      window.addEventListener('storage', function (e) {
        if (e.key === LANG_STORAGE_KEY && (e.newValue === 'ja' || e.newValue === 'en')) {
          applyFeedLanguage(e.newValue, false);
        }
      });

      var liveRegion = document.getElementById('copy-status-live');
      document.querySelectorAll('[data-copy]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var url = btn.getAttribute('data-copy');
          if (!url) return;
          var original = btn.textContent;
          var isEn = document.documentElement.getAttribute('data-feed-lang') === 'en';
          function notify(ok) {
            var msg = ok ? (isEn ? 'Copied ✓' : 'コピー済み ✓') : (isEn ? 'Copy failed' : 'コピー失敗');
            btn.textContent = msg;
            if (liveRegion) liveRegion.textContent = ok ? (isEn ? 'Copied to clipboard' : 'クリップボードにコピーしました') : msg;
            setTimeout(function () { btn.textContent = original; }, 1600);
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(function () { notify(true); }).catch(function () { notify(false); });
          } else {
            notify(false);
          }
        });
      });

      var pills = document.querySelectorAll('[data-filter]');
      var dateSections = document.querySelectorAll('.date-section');
      var datePopover = document.getElementById('date-jump-popover');
      var dateTriggers = document.querySelectorAll('.date-jump-trigger');
      var jumpItems = document.querySelectorAll('[data-jump-item]');
      var jumpLinks = document.querySelectorAll('[data-jump-date]');
      var jumpShortcuts = document.querySelectorAll('[data-jump-shortcut]');
      var hasNativePopover = Boolean(datePopover && typeof datePopover.showPopover === 'function');
      var activeTrigger = null;
      var openedViaKeyboard = false;
      var highlightTimer = null;

      function isPopoverOpen() {
        if (!datePopover) return false;
        if (hasNativePopover) {
          try {
            return datePopover.matches(':popover-open');
          } catch (e) {
            return false;
          }
        }
        return !datePopover.hidden;
      }

      function resetTriggerState() {
        if (!activeTrigger) return;
        activeTrigger.setAttribute('aria-expanded', 'false');
        activeTrigger.style.removeProperty('anchor-name');
        activeTrigger = null;
      }

      function closeDatePopover(restoreFocus) {
        if (!datePopover || !isPopoverOpen()) return;
        var prevTrigger = activeTrigger;
        if (hasNativePopover) {
          try {
            datePopover.hidePopover();
          } catch (e) {
            // ignore if already closed
          }
        } else {
          datePopover.hidden = true;
          resetTriggerState();
        }
        if (restoreFocus && prevTrigger && typeof prevTrigger.focus === 'function') {
          prevTrigger.focus({ preventScroll: true });
        }
      }

      function positionPopoverFallback(trigger) {
        if (!datePopover || !trigger) return;
        if (window.CSS && typeof CSS.supports === 'function' && CSS.supports('position-area: block-end')) {
          datePopover.style.removeProperty('left');
          datePopover.style.removeProperty('top');
          return;
        }
        var tRect = trigger.getBoundingClientRect();
        var pRect = datePopover.getBoundingClientRect();
        var margin = 12;
        var gap = 6;
        var left = Math.min(Math.max(margin, tRect.left), Math.max(margin, window.innerWidth - pRect.width - margin));
        var top = tRect.bottom + gap;
        if (top + pRect.height > window.innerHeight - margin && tRect.top - gap - pRect.height >= margin) {
          top = tRect.top - gap - pRect.height;
        } else if (top + pRect.height > window.innerHeight - margin) {
          top = Math.max(margin, window.innerHeight - pRect.height - margin);
        }
        datePopover.style.left = Math.round(left) + 'px';
        datePopover.style.top = Math.round(top) + 'px';
      }

      function getVisibleJumpControls() {
        if (!datePopover) return [];
        var list = [];
        datePopover.querySelectorAll('[data-jump-shortcut], [data-jump-date]').forEach(function (el) {
          if (el.hidden) return;
          var li = el.closest('[data-jump-item]');
          if (li && li.hidden) return;
          list.push(el);
        });
        return list;
      }

      function openDatePopover(trigger, focusItem) {
        if (!datePopover || !trigger) return;
        var targetDate = trigger.getAttribute('data-date-trigger');
        if (activeTrigger === trigger && isPopoverOpen()) {
          closeDatePopover(false);
          return;
        }
        if (isPopoverOpen()) {
          closeDatePopover(false);
        }

        jumpLinks.forEach(function (link) {
          var isCur = link.getAttribute('data-jump-date') === targetDate;
          link.setAttribute('data-current', isCur ? 'true' : 'false');
          var chk = link.querySelector('[data-jump-check]');
          if (chk) chk.hidden = !isCur;
        });

        activeTrigger = trigger;
        openedViaKeyboard = Boolean(focusItem);
        trigger.style.setProperty('anchor-name', '--active-date-trigger');
        trigger.setAttribute('aria-expanded', 'true');

        if (hasNativePopover) {
          try {
            datePopover.showPopover({ source: trigger });
          } catch (err) {
            datePopover.showPopover();
          }
        } else {
          datePopover.hidden = false;
        }

        positionPopoverFallback(trigger);

        var currentLink = datePopover.querySelector('[data-jump-date][data-current="true"]');
        var currentRow = currentLink ? currentLink.closest('[data-jump-item]') : null;
        if (currentLink && (!currentRow || !currentRow.hidden)) {
          if (typeof currentLink.scrollIntoView === 'function') {
            currentLink.scrollIntoView({ block: 'nearest' });
          }
          if (openedViaKeyboard) {
            currentLink.focus({ preventScroll: true });
          }
        } else if (openedViaKeyboard) {
          var controls = getVisibleJumpControls();
          if (controls.length > 0) controls[0].focus({ preventScroll: true });
        }
      }

      function jumpToDate(dateKey) {
        if (!dateKey) return;
        closeDatePopover(false);
        var section = document.querySelector('.date-section[data-date="' + dateKey + '"]');
        if (!section || section.hidden) return;
        var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        section.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
        if (window.history && typeof window.history.replaceState === 'function') {
          window.history.replaceState(null, '', '#date-' + dateKey);
        }
        var landedTrigger = section.querySelector('.date-jump-trigger');
        if (landedTrigger) {
          landedTrigger.focus({ preventScroll: true });
          if (highlightTimer) clearTimeout(highlightTimer);
          document.querySelectorAll('.date-jump-trigger[data-highlighted="true"]').forEach(function (el) {
            el.setAttribute('data-highlighted', 'false');
          });
          landedTrigger.setAttribute('data-highlighted', 'true');
          highlightTimer = setTimeout(function () {
            landedTrigger.setAttribute('data-highlighted', 'false');
          }, 1200);
        }
      }

      pills.forEach(function (pill) {
        pill.addEventListener('click', function () {
          closeDatePopover(false);
          var target = pill.getAttribute('data-filter');
          pills.forEach(function (p) {
            p.setAttribute('aria-pressed', p === pill ? 'true' : 'false');
          });
          var visibleCountsByDate = {};
          var visibleDateCount = 0;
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
            var dKey = sec.getAttribute('data-date');
            if (dKey) visibleCountsByDate[dKey] = visibleCount;
            if (visibleCount > 0) visibleDateCount += 1;
          });
          jumpItems.forEach(function (item) {
            var dKey = item.getAttribute('data-jump-item');
            var count = dKey && Object.prototype.hasOwnProperty.call(visibleCountsByDate, dKey) ? visibleCountsByDate[dKey] : 0;
            item.hidden = count === 0;
            var countEl = item.querySelector('[data-jump-count]');
            if (countEl) countEl.textContent = count + '件';
          });
          jumpShortcuts.forEach(function (btn) {
            btn.hidden = visibleDateCount < 3;
          });
        });
      });

      if (!datePopover) return;

      if (!hasNativePopover) {
        datePopover.hidden = true;
        document.addEventListener('pointerdown', function (e) {
          if (!isPopoverOpen()) return;
          if (datePopover.contains(e.target)) return;
          if (e.target && e.target.closest && e.target.closest('.date-jump-trigger')) return;
          closeDatePopover(false);
        });
        document.addEventListener('keydown', function (e) {
          if (e.key === 'Escape' && isPopoverOpen()) {
            e.preventDefault();
            closeDatePopover(true);
          }
        });
      } else {
        datePopover.addEventListener('toggle', function (e) {
          if (e.newState === 'closed') {
            resetTriggerState();
          }
        });
      }

      dateTriggers.forEach(function (trigger) {
        trigger.addEventListener('click', function (e) {
          openDatePopover(trigger, e.detail === 0);
        });
        trigger.addEventListener('keydown', function (e) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            openDatePopover(trigger, true);
          }
        });
      });

      datePopover.addEventListener('keydown', function (e) {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
        var controls = getVisibleJumpControls();
        if (controls.length === 0) return;
        e.preventDefault();
        var idx = controls.indexOf(document.activeElement);
        var nextIdx = 0;
        if (e.key === 'Home') {
          nextIdx = 0;
        } else if (e.key === 'End') {
          nextIdx = controls.length - 1;
        } else if (e.key === 'ArrowDown') {
          nextIdx = idx >= 0 ? (idx + 1) % controls.length : 0;
        } else if (e.key === 'ArrowUp') {
          nextIdx = idx >= 0 ? (idx - 1 + controls.length) % controls.length : controls.length - 1;
        }
        controls[nextIdx].focus();
      });

      jumpLinks.forEach(function (link) {
        link.addEventListener('click', function (e) {
          e.preventDefault();
          jumpToDate(link.getAttribute('data-jump-date'));
        });
      });

      jumpShortcuts.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var mode = btn.getAttribute('data-jump-shortcut');
          var visibleSecs = Array.prototype.slice.call(dateSections).filter(function (sec) {
            return !sec.hidden;
          });
          if (visibleSecs.length === 0) return;
          var chosen = mode === 'oldest' ? visibleSecs[visibleSecs.length - 1] : visibleSecs[0];
          jumpToDate(chosen.getAttribute('data-date'));
        });
      });

      window.addEventListener('resize', function () {
        if (isPopoverOpen() && activeTrigger) {
          positionPopoverFallback(activeTrigger);
        }
      });
    })();
  </script>
</body>`;

  const compiler = await getTailwindCompiler();
  const candidates = extractTailwindCandidates(bodyMarkup);
  const compiledCss = compiler.build(candidates);

  return `<!doctype html>
<html lang="ja" data-feed-lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <script>try{var l=localStorage.getItem('frontier-ai-feed-lang');if(l==='en'||l==='ja'){document.documentElement.setAttribute('data-feed-lang',l);document.documentElement.lang=l;}}catch(e){}</script>
  <title>${esc(pageTitle)}</title>
  <meta name="description" content="${esc(siteConfig.description)}">
  <link rel="canonical" href="${esc(canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${esc(siteConfig.title)}">
  <meta property="og:locale" content="ja_JP">
  <meta property="og:title" content="${esc(pageTitle)}">
  <meta property="og:description" content="${esc(siteConfig.description)}">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta property="og:image" content="${esc(ogImageUrl)}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(siteConfig.title)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(pageTitle)}">
  <meta name="twitter:description" content="${esc(siteConfig.description)}">
  <meta name="twitter:image" content="${esc(ogImageUrl)}">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23e85d1f'/%3E%3Ccircle cx='10' cy='22' r='3' fill='white'/%3E%3Cpath d='M7 13a12 12 0 0 1 12 12M7 7a18 18 0 0 1 18 18' stroke='white' stroke-width='3' stroke-linecap='round' fill='none'/%3E%3C/svg%3E">
  ${autodiscoveryLinks}${jsonLd ? `\n  <script type="application/ld+json">${serializeJsonLd(jsonLd)}</script>` : ''}
  <style>${compiledCss}</style>
</head>
${bodyMarkup}
</html>
`;
}

export interface BuildIndexHtmlParams {
  siteConfig: HtmlSiteInfo;
  siteUrl: string;
  labs: HtmlLabInfo[];
  combinedItems: FeedItem[];
  latestDate: Date;
  checkedAt?: Date;
  excludedCategories?: string[];
  benchmarks?: BenchmarkLink[];
}

function renderBenchmarksSection(benchmarks: BenchmarkLink[]): string {
  if (benchmarks.length === 0) return '';

  const byCategory = new Map<string, BenchmarkLink[]>();
  for (const b of benchmarks) {
    const group = byCategory.get(b.category);
    if (group) {
      group.push(b);
    } else {
      byCategory.set(b.category, [b]);
    }
  }

  const categoryCardsHtml = [...byCategory.entries()]
    .map(([category, items]) => {
      const linksHtml = items
        .map(
          (b) => `
            <li>
              <a class="group -mx-2 block rounded-lg px-2 py-1.5 no-underline transition-colors hover:bg-surface-muted" href="${esc(safeHttpUrl(b.url))}" target="_blank" rel="noopener noreferrer" title="${esc(b.description)}">
                <span class="block text-xs font-semibold text-ink transition-colors group-hover:text-brand">${esc(b.name)} ↗</span>
                <p class="line-clamp-1 text-[11px] text-ink-muted">${esc(b.description)}</p>
              </a>
            </li>`
        )
        .join('\n');

      return `
        <div class="rounded-xl border border-line bg-surface p-3">
          <h3 class="mb-2 text-xs font-bold text-ink-muted">${esc(category)}</h3>
          <ul class="flex flex-col gap-1.5">
            ${linksHtml}
          </ul>
        </div>`;
    })
    .join('\n');

  return `
      <section class="border-b border-line pt-5 pb-5" id="benchmarks" aria-labelledby="benchmarks-heading" data-benchmarks-section>
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-bold text-ink" id="benchmarks-heading">モデル比較ベンチマーク早見表 (${benchmarks.length}件)</h2>
          <details class="text-xs text-ink-muted">
            <summary class="cursor-pointer select-none font-medium text-brand hover:underline">おすすめのチェック手順</summary>
            <ol class="mt-2 list-inside list-decimal space-y-1 rounded-lg border border-line bg-surface p-3 text-ink-muted">
              <li>まず <strong class="font-semibold text-ink">LMArena</strong> と <strong class="font-semibold text-ink">Artificial Analysis</strong> で、候補モデルの「総合力・価格・速度」のバランスを把握する。</li>
              <li>コーディング用途なら <strong class="font-semibold text-ink">BuildBench (旧 CursorBench)</strong> を確認し、実務での強さをチェックする。</li>
              <li>最終的には、候補を2〜3モデルに絞って自分の実務プロンプトで試す。</li>
            </ol>
          </details>
        </div>
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          ${categoryCardsHtml}
        </div>
      </section>`;
}

function renderExcludedCategoriesNotice(excludedCategories: string[]): string {
  if (excludedCategories.length === 0) return '';
  const tagsHtml = excludedCategories
    .map(
      (tag) =>
        `<span class="rounded-md border border-line bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-ink-muted">${esc(tag)}</span>`
    )
    .join('\n          ');
  return `
      <details class="mt-3 rounded-lg border border-line bg-surface px-3.5 py-2 text-xs text-ink-muted" data-excluded-tags>
        <summary class="cursor-pointer select-none font-medium text-ink-muted transition-colors hover:text-ink">除外設定：研究・企業PRなど（${excludedCategories.length}タグ）を非表示にしています（対象タグを見る）</summary>
        <div class="mt-2.5 flex flex-wrap gap-1.5 border-t border-line pt-2.5">
          ${tagsHtml}
        </div>
      </details>`;
}

const BTN_BASE =
  'inline-flex min-h-9.5 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface px-3.5 py-1.5 text-sm font-semibold text-ink transition-colors hover:border-brand';
const BTN_PRIMARY =
  'inline-flex min-h-9.5 cursor-pointer items-center justify-center rounded-lg border border-transparent bg-brand px-3.5 py-1.5 text-sm font-semibold text-white transition-opacity hover:opacity-90';
const BTN_OUTLINE =
  'inline-flex min-h-9.5 cursor-pointer items-center justify-center rounded-lg border border-brand bg-brand-surface px-3.5 py-1.5 text-sm font-semibold text-brand transition-opacity hover:opacity-90';
const PILL_CLASS =
  'min-h-9 cursor-pointer rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink-muted transition-colors hover:border-brand aria-pressed:border-brand aria-pressed:bg-brand-surface aria-pressed:text-brand';

/**
 * Render `public/index.html` — Initial screen focused directly on All Feeds timeline.
 */
export async function buildIndexHtml({
  siteConfig,
  siteUrl,
  labs,
  combinedItems,
  latestDate,
  checkedAt = new Date(),
  excludedCategories = [],
  benchmarks = [],
}: BuildIndexHtmlParams): Promise<string> {
  const base = siteUrl.replace(/\/$/, '');
  const updatedJst = formatJstSlashDateTime(latestDate);
  const checkedJst = formatJstSlashDateTime(checkedAt);

  const filterButtonsHtml = [
    `<button class="${PILL_CLASS}" type="button" data-filter="all" aria-pressed="true">すべて (${combinedItems.length})</button>`,
    ...labs.map((lab) => {
      const count = combinedItems.filter((i) => i.labId === lab.id).length;
      return `<button class="${PILL_CLASS}" type="button" data-filter="${esc(lab.id)}" aria-pressed="false">${esc(shortLabLabel(lab.id, lab.name))} (${count})</button>`;
    }),
  ].join('\n          ');

  const labColorMap: Record<string, string> = Object.fromEntries(labs.map((l) => [l.id, l.badgeColor]));

  // Group combined items by JST date (YYYY-MM-DD, UTC+9) so timeline headers align with JST timestamps
  const groupedByDate = new Map<string, FeedItem[]>();
  for (const item of combinedItems) {
    const dateKey = formatJstDateKey(item.publishedAt);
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
          const itemJst = formatJstSlashDateTime(item.publishedAt);
          const tags = [...new Set([...(item.matchedTags || []), ...(item.categories || [])])].slice(0, 4);
          const tagsHtml = tags
            .map((t) =>
              t === 'Deprecation'
                ? `<span class="rounded-md border border-brand/40 bg-brand-surface px-2 py-0.5 text-xs font-bold text-brand">${esc(t)}</span>`
                : `<span class="rounded-md bg-surface-muted px-2 py-0.5 text-xs text-ink-muted">${esc(t)}</span>`
            )
            .join('');
          const titleJa = item.titleJa || item.title;
          const summaryJa = item.summaryJa || item.summary;
          const hasDistinctJaTitle = Boolean(item.titleJa && item.titleJa !== item.title);
          const originalSublineHtml = hasDistinctJaTitle
            ? `<span data-lang-text="ja" lang="en" class="mb-1 block truncate text-xs font-medium text-ink-muted">${esc(item.title)}</span>`
            : '';
          const safeItemUrl = safeHttpUrl(item.url);
          const safeImgUrl = item.image ? safeHttpUrl(item.image, '') : '';
          const thumbHtml = safeImgUrl
            ? `<a class="aspect-video w-full shrink-0 overflow-clip rounded-lg border border-line bg-surface-muted sm:w-36" href="${esc(safeItemUrl)}" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true"><img class="size-full object-cover" src="${esc(safeImgUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentElement.hidden=true"></a>`
            : '';
          return `
            <li class="entry-row flex flex-col gap-4 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:px-4.5" data-lab="${esc(item.labId)}">
              <div class="min-w-0 flex-1">
                <div class="mb-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-ink-muted">
                  <span class="inline-flex items-center rounded-full bg-(--badge-color) px-2.5 py-0.5 text-xs font-bold text-white" style="--badge-color: ${esc(badgeColor)}">${esc(shortLabLabel(item.labId, item.labName))}</span>
                  <time class="font-mono text-xs font-medium text-ink-muted" data-entry-time datetime="${esc(item.publishedAt.toISOString())}">${esc(itemJst)}</time>
                  <div class="flex flex-wrap gap-1.5">${tagsHtml}</div>
                </div>
                <a class="mb-1 inline-block text-base font-bold text-ink underline-offset-3 hover:text-brand hover:underline" href="${esc(safeItemUrl)}" target="_blank" rel="noopener noreferrer"><span data-lang-text="ja">${esc(titleJa)}</span><span data-lang-text="en" lang="en">${esc(item.title)}</span></a>
                ${originalSublineHtml}
                <p class="line-clamp-2 overflow-clip text-sm text-ink-muted"><span data-lang-text="ja">${esc(summaryJa)}</span><span data-lang-text="en" lang="en">${esc(item.summary)}</span></p>
              </div>
              ${thumbHtml}
            </li>`;
        })
        .join('\n');

      return `
        <section class="date-section scroll-mt-3 flex flex-col gap-3" data-date="${esc(dateKey)}" aria-labelledby="${esc(headingId)}">
          <div class="sticky top-0 z-10 flex items-center gap-3 bg-canvas/95 py-2 backdrop-blur-xs">
            <h3 class="m-0 flex items-center" id="${esc(headingId)}">
              <button
                type="button"
                class="date-jump-trigger group inline-flex min-h-8.5 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1 text-sm font-extrabold whitespace-nowrap text-ink shadow-2xs transition-colors hover:border-brand hover:text-brand aria-expanded:border-brand aria-expanded:bg-brand-surface aria-expanded:text-brand data-[highlighted=true]:ring-2 data-[highlighted=true]:ring-brand"
                data-date-trigger="${esc(dateKey)}"
                aria-controls="date-jump-popover"
                aria-expanded="false"
              >
                <span class="size-2 shrink-0 rounded-full bg-brand" aria-hidden="true"></span>
                <time datetime="${esc(dateKey)}">${esc(humanDate)}</time>
                <svg class="size-3.5 shrink-0 text-ink-muted transition-transform group-hover:text-brand group-aria-expanded:rotate-180 group-aria-expanded:text-brand" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>
            </h3>
            <span class="date-rule h-px flex-1 bg-line" aria-hidden="true"></span>
            <span class="shrink-0 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-xs font-bold text-ink-muted" data-date-count>${dayItems.length}件</span>
          </div>
          <ul class="flex flex-col gap-2.5">
            ${rowsHtml}
          </ul>
        </section>`;
    })
    .join('\n');

  const dateEntries = [...groupedByDate.entries()];
  const shortcutClass =
    'inline-flex min-h-8 flex-1 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface-muted px-2.5 py-1 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-brand';

  const dateJumpPopoverHtml =
    dateEntries.length > 0
      ? `
      <div
        id="date-jump-popover"
        popover="auto"
        class="w-72 max-w-[calc(100dvw-24px)] rounded-xl border border-line bg-surface p-2 text-ink shadow-lg"
      >
        <div class="px-2.5 py-1.5 text-xs font-bold tracking-wide text-ink-muted">
          日付へジャンプ
        </div>
        ${
          dateEntries.length >= 3
            ? `<div class="mb-1 flex gap-1.5 px-1">
          <button type="button" data-jump-shortcut="newest" class="${shortcutClass}">↑ 最新の日付</button>
          <button type="button" data-jump-shortcut="oldest" class="${shortcutClass}">↓ 最古の日付</button>
        </div>
        <hr aria-hidden="true" class="my-1 border-t border-line">`
            : ''
        }
        <nav aria-label="日付へジャンプ" class="max-h-72 overflow-y-auto overscroll-contain">
          <ul class="flex flex-col gap-0.5" id="dateJumpList">
            ${dateEntries
              .map(([dateKey, dayItems]) => {
                const humanDate = formatJapaneseDateWithWeekday(dateKey);
                return `<li data-jump-item="${esc(dateKey)}">
              <a
                href="#date-${esc(dateKey)}"
                data-jump-date="${esc(dateKey)}"
                data-current="false"
                class="flex min-h-9 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium text-ink no-underline transition-colors hover:bg-surface-muted data-[current=true]:bg-brand-surface data-[current=true]:font-bold data-[current=true]:text-brand"
              >
                <span class="inline-flex items-center gap-2">
                  <span data-jump-check hidden aria-hidden="true" class="font-mono text-xs font-extrabold text-brand">✓</span>
                  <span>${esc(humanDate)}</span>
                </span>
                <span class="rounded-full bg-surface-muted px-2 py-0.5 font-mono text-xs font-semibold text-ink-muted" data-jump-count="${esc(dateKey)}">${dayItems.length}件</span>
              </a>
            </li>`;
              })
              .join('\n            ')}
          </ul>
        </nav>
      </div>`
      : '';

  const heroExtraHtml = `
      <h1 class="mb-2.5 text-2xl leading-tight font-extrabold tracking-tight text-balance sm:text-4xl">${esc(siteConfig.title)}</h1>
      <p class="mb-4.5 max-w-2xl text-base text-ink-muted">${esc(siteConfig.description)}</p>

      <div class="flex flex-wrap items-center gap-2.5 rounded-xl border border-line bg-surface p-3.5 sm:px-4">
        <input
          class="min-w-0 flex-1 basis-70 rounded-lg border border-line bg-surface-muted px-3 py-2 text-right font-mono text-sm text-ink"
          type="text"
          readonly
          aria-label="統合RSSフィードURL"
          value="${esc(`${base}/feed.ja.xml`)}"
          data-value-ja="${esc(`${base}/feed.ja.xml`)}"
          data-value-en="${esc(`${base}/feed.xml`)}"
        >
        <div class="flex flex-wrap gap-2">
          <button class="${BTN_PRIMARY}" type="button" data-copy="${esc(`${base}/feed.ja.xml`)}" data-copy-ja="${esc(`${base}/feed.ja.xml`)}" data-copy-en="${esc(`${base}/feed.xml`)}">統合RSS URLをコピー</button>
          <button class="${BTN_BASE}" type="button" data-copy="${esc(`/feed subscribe ${base}/feed.ja.xml`)}" data-copy-ja="${esc(`/feed subscribe ${base}/feed.ja.xml`)}" data-copy-en="${esc(`/feed subscribe ${base}/feed.xml`)}" title="Slackのチャンネルに貼り付けて購読できる /feed subscribe コマンドをコピー">Slackコマンドをコピー</button>
          <a class="${BTN_OUTLINE}" href="feed.ja.xml" data-href-ja="feed.ja.xml" data-href-en="feed.xml">RSS 2.0</a>
          <a class="${BTN_BASE}" href="atom.ja.xml" data-href-ja="atom.ja.xml" data-href-en="atom.xml">Atom 1.0</a>
          <a class="${BTN_BASE}" href="feed.ja.json" data-href-ja="feed.ja.json" data-href-en="feed.json">JSON Feed</a>
          <a class="${BTN_BASE}" href="feeds.ja.opml" data-href-ja="feeds.ja.opml" data-href-en="feeds.opml" download="frontier-ai-feeds.ja.opml" data-download-ja="frontier-ai-feeds.ja.opml" data-download-en="frontier-ai-feeds.opml">OPML一括購読</a>
        </div>
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
        <span>確認日時: <time class="font-mono font-semibold text-ink" data-checked-at datetime="${esc(checkedAt.toISOString())}">${esc(checkedJst)}</time> (JST)</span>
        <span>最新記事日時: <time class="font-mono font-semibold text-ink" data-latest-at datetime="${esc(latestDate.toISOString())}">${esc(updatedJst)}</time> (JST)</span>
        <span>自動更新: 毎日 <span class="font-mono font-semibold text-ink">07:37</span>・<span class="font-mono font-semibold text-ink">18:17</span> (JST)</span>
        <a class="font-bold text-brand underline-offset-3 hover:underline" href="labs/">ラボ別の個別フィードはこちら →</a>
      </div>${renderExcludedCategoriesNotice(excludedCategories)}`;

  const mainHtml = `${renderBenchmarksSection(benchmarks)}
      <section class="pt-7" aria-labelledby="recent-heading">
        <div class="mb-4 flex flex-wrap items-baseline justify-between gap-3">
          <h2 class="text-xl font-bold" id="recent-heading">最新のAIモデル・リリース情報</h2>
        </div>
        <div class="mb-4.5 flex flex-wrap gap-2" role="group" aria-label="AIラボ別フィルタ">
          ${filterButtonsHtml}
        </div>
        <div class="flex flex-col gap-7" id="entryTimeline">
          ${dateSectionsHtml}
        </div>
        ${dateJumpPopoverHtml}
      </section>`;

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${base}/#website`,
        url: `${base}/`,
        name: siteConfig.title,
        description: siteConfig.description,
        inLanguage: 'ja',
      },
      {
        '@type': 'CollectionPage',
        '@id': `${base}/#webpage`,
        url: `${base}/`,
        name: siteConfig.title,
        description: siteConfig.description,
        inLanguage: 'ja',
        dateModified: latestDate.toISOString(),
        isPartOf: { '@id': `${base}/#website` },
        primaryImageOfPage: {
          '@type': 'ImageObject',
          url: `${base}/og-image.png`,
          width: 1200,
          height: 630,
        },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: Math.min(combinedItems.length, 20),
          itemListElement: combinedItems.slice(0, 20).map((item, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            item: {
              '@type': 'TechArticle',
              name: item.titleJa || item.title,
              url: item.url,
              datePublished: item.publishedAt.toISOString(),
              publisher: {
                '@type': 'Organization',
                name: item.labName,
              },
            },
          })),
        },
      },
    ],
  };

  return renderShell({
    pageTitle: siteConfig.title,
    siteConfig,
    siteUrl,
    labs,
    activePage: 'all',
    rootPrefix: './',
    heroExtraHtml,
    mainHtml,
    jsonLd,
  });
}

export interface BuildLabsHtmlParams {
  siteConfig: HtmlSiteInfo;
  siteUrl: string;
  labs: HtmlLabInfo[];
  labItemsMap: Map<string, FeedItem[]>;
  checkedAt?: Date;
  excludedCategories?: string[];
  benchmarks?: BenchmarkLink[];
}

const LAB_BTN_OUTLINE =
  'inline-flex min-h-8.5 cursor-pointer items-center justify-center rounded-lg border border-brand bg-brand-surface px-2.5 py-1 text-xs font-semibold text-brand transition-opacity hover:opacity-90';
const LAB_BTN_SUBTLE =
  'inline-flex min-h-8.5 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface-muted px-2.5 py-1 text-xs font-semibold text-ink-muted transition-colors hover:border-brand hover:text-ink';
const LAB_BTN_COPY =
  'ms-auto inline-flex min-h-8.5 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink transition-colors hover:border-brand';

/**
 * Render `public/labs/index.html` — Dedicated screen for Per-Lab individual feeds.
 */
export async function buildLabsHtml({
  siteConfig,
  siteUrl,
  labs,
  labItemsMap,
  checkedAt = new Date(),
  excludedCategories = [],
  benchmarks = [],
}: BuildLabsHtmlParams): Promise<string> {
  const base = siteUrl.replace(/\/$/, '');
  const checkedJst = formatJstSlashDateTime(checkedAt);

  const labCardsHtml = labs
    .map((lab) => {
      const items = labItemsMap.get(lab.id) || [];
      const latestItem = items[0] || null;
      const latest = latestItem ? formatJstSlashDateTime(latestItem.publishedAt) : '—';
      const rssJaUrl = `${base}/feeds/${lab.id}.ja.xml`;
      const rssEnUrl = `${base}/feeds/${lab.id}.xml`;
      const previewItemsHtml = items
        .slice(0, 3)
        .map(
          (it) =>
            `<li class="flex min-w-0 items-baseline gap-2"><time class="shrink-0 font-mono text-xs text-ink-muted" datetime="${esc(it.publishedAt.toISOString())}">${esc(formatJstSlashDateTime(it.publishedAt))}</time><a class="min-w-0 truncate underline-offset-3 hover:text-brand hover:underline" href="${esc(safeHttpUrl(it.url))}" target="_blank" rel="noopener noreferrer"><span data-lang-text="ja">${esc(it.titleJa || it.title)}</span><span data-lang-text="en" lang="en">${esc(it.title)}</span></a></li>`
        )
        .join('');

      return `
      <article class="row-span-5 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-3 overflow-hidden rounded-xl border border-line border-t-3 border-t-(--lab-accent) bg-surface p-5" style="--lab-accent: ${esc(lab.badgeColor)}">
        <div class="flex min-w-0 items-center gap-2">
          <span class="size-2.5 shrink-0 rounded-full bg-(--lab-accent)" aria-hidden="true"></span>
          <h3 class="min-w-0 truncate text-base font-bold">${esc(lab.name)}</h3>
          <span class="ms-auto shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-xs font-bold text-ink-muted">${items.length}件</span>
        </div>
        <p class="min-w-0 text-sm text-ink-muted">${esc(lab.tagline)}</p>
        <div class="flex min-w-0 items-center justify-between gap-2 text-xs text-ink-muted">
          <span class="min-w-0 truncate">最新記事: <time class="font-mono"${latestItem ? ` datetime="${esc(latestItem.publishedAt.toISOString())}"` : ''}>${esc(latest)}</time></span>
          <a class="shrink-0 font-semibold text-brand underline-offset-3 hover:underline" href="${esc(safeHttpUrl(lab.homepage))}" target="_blank" rel="noopener noreferrer">公式ページ ↗</a>
        </div>
        <ul class="flex min-w-0 flex-col gap-1.5 border-t border-line pt-2.5 text-xs" aria-label="${esc(lab.name)}の最新記事">
          ${previewItemsHtml}
        </ul>
        <div class="flex min-w-0 flex-wrap gap-1.5">
          <a class="${LAB_BTN_OUTLINE}" href="../feeds/${esc(lab.id)}.ja.xml" data-href-ja="../feeds/${esc(lab.id)}.ja.xml" data-href-en="../feeds/${esc(lab.id)}.xml">RSS 2.0</a>
          <a class="${LAB_BTN_SUBTLE}" href="../feeds/${esc(lab.id)}.ja.atom.xml" data-href-ja="../feeds/${esc(lab.id)}.ja.atom.xml" data-href-en="../feeds/${esc(lab.id)}.atom.xml">Atom</a>
          <a class="${LAB_BTN_SUBTLE}" href="../feeds/${esc(lab.id)}.ja.json" data-href-ja="../feeds/${esc(lab.id)}.ja.json" data-href-en="../feeds/${esc(lab.id)}.json">JSON</a>
          <button class="${LAB_BTN_COPY}" type="button" data-copy="${esc(rssJaUrl)}" data-copy-ja="${esc(rssJaUrl)}" data-copy-en="${esc(rssEnUrl)}" aria-label="${esc(lab.name)}のRSS URLをコピー">URLコピー</button>
          <button class="${LAB_BTN_SUBTLE}" type="button" data-copy="${esc(`/feed subscribe ${rssJaUrl}`)}" data-copy-ja="${esc(`/feed subscribe ${rssJaUrl}`)}" data-copy-en="${esc(`/feed subscribe ${rssEnUrl}`)}" aria-label="${esc(lab.name)}のSlack購読コマンドをコピー" title="Slackの /feed subscribe コマンドをコピー">Slack</button>
        </div>
      </article>`;
    })
    .join('\n');

  const heroExtraHtml = `
      <h1 class="mb-2.5 text-2xl leading-tight font-extrabold tracking-tight text-balance sm:text-4xl">ラボ別フィード一覧</h1>
      <p class="mb-4.5 max-w-2xl text-base text-ink-muted">特定のAIラボのみを個別に購読したい場合は、以下の各ラボ専用フィード（RSS 2.0 / Atom 1.0 / JSON Feed）または OPML ファイルをご利用ください。</p>
      <div class="flex flex-wrap gap-2">
        <a class="${BTN_PRIMARY}" href="../feeds.ja.opml" data-href-ja="../feeds.ja.opml" data-href-en="../feeds.opml" download="frontier-ai-feeds.ja.opml" data-download-ja="frontier-ai-feeds.ja.opml" data-download-en="frontier-ai-feeds.opml">OPMLで全ラボを一括インポート</a>
        <a class="${BTN_BASE}" href="../">← すべてのフィード一覧へ戻る</a>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
        <span>確認日時: <time class="font-mono font-semibold text-ink" data-checked-at datetime="${esc(checkedAt.toISOString())}">${esc(checkedJst)}</time> (JST)</span>
      </div>${renderExcludedCategoriesNotice(excludedCategories)}`;

  const totalSourcesCount = labs.reduce((sum, lab) => sum + (lab.sources?.length ?? 0), 0);

  const sourcesDirectoryHtml = labs
    .map((lab) => {
      const labSources = lab.sources ?? [];
      const rowsHtml = labSources
        .map((src) => {
          const typeLabel =
            src.type === 'rss' ? 'RSS' : src.type === 'rsshub' ? 'RSSHub' : 'HTML';
          const sourceUrl = src.url;
          return `
            <li class="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-xs">
              <div class="flex min-w-0 items-center gap-2">
                <span class="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">${typeLabel}</span>
                <span class="min-w-0 font-medium text-ink">${esc(src.label)}</span>
              </div>
              <a class="min-w-0 truncate text-right font-mono text-ink-muted underline-offset-3 [direction:rtl] hover:text-brand hover:underline" href="${esc(safeHttpUrl(sourceUrl))}" target="_blank" rel="noopener noreferrer"><bdi>${esc(sourceUrl)} ↗</bdi></a>
            </li>`;
        })
        .join('');

      return `
        <div class="min-w-0 rounded-xl border border-line bg-surface p-4" style="--lab-accent: ${esc(lab.badgeColor)}">
          <div class="mb-2 flex min-w-0 items-center gap-2">
            <span class="size-2.5 shrink-0 rounded-full bg-(--lab-accent)" aria-hidden="true"></span>
            <h3 class="min-w-0 truncate text-sm font-bold">${esc(lab.name)}</h3>
            <span class="ms-auto shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-xs font-bold text-ink-muted">${labSources.length}ソース</span>
          </div>
          <ul class="divide-y divide-line">
            ${rowsHtml}
          </ul>
        </div>`;
    })
    .join('\n');

  const mainHtml = `${renderBenchmarksSection(benchmarks)}
      <section class="pt-7" aria-labelledby="labs-heading">
        <div class="mb-4 flex flex-wrap items-baseline justify-between gap-3">
          <h2 class="text-xl font-bold" id="labs-heading">配信中のAIラボ (${labs.length}社)</h2>
        </div>
        <div class="lab-grid grid grid-cols-[repeat(auto-fit,minmax(290px,1fr))] gap-4">
          ${labCardsHtml}
        </div>
      </section>
      <section class="mt-10 border-t border-line pt-8" aria-labelledby="sources-heading">
        <div class="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-xl font-bold" id="sources-heading">収集元データソース一覧 (${totalSourcesCount}ソース)</h2>
          <p class="text-xs text-ink-muted">各AIラボの公式RSS・ブログ・リリースノートから並列収集して統合しています。</p>
        </div>
        <div class="flex flex-col gap-3">
          ${sourcesDirectoryHtml}
        </div>
      </section>`;

  const pageTitle = `ラボ別フィード一覧 — ${siteConfig.title}`;
  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${base}/#website`,
        url: `${base}/`,
        name: siteConfig.title,
        description: siteConfig.description,
        inLanguage: 'ja',
      },
      {
        '@type': 'CollectionPage',
        '@id': `${base}/labs/#webpage`,
        url: `${base}/labs/`,
        name: pageTitle,
        description: siteConfig.description,
        inLanguage: 'ja',
        dateModified: checkedAt.toISOString(),
        isPartOf: { '@id': `${base}/#website` },
        primaryImageOfPage: {
          '@type': 'ImageObject',
          url: `${base}/og-image.png`,
          width: 1200,
          height: 630,
        },
        breadcrumb: {
          '@type': 'BreadcrumbList',
          itemListElement: [
            {
              '@type': 'ListItem',
              position: 1,
              name: siteConfig.title,
              item: `${base}/`,
            },
            {
              '@type': 'ListItem',
              position: 2,
              name: 'ラボ別フィード一覧',
              item: `${base}/labs/`,
            },
          ],
        },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: labs.length,
          itemListElement: labs.map((lab, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            item: {
              '@type': 'Organization',
              name: lab.name,
              url: lab.homepage,
              description: lab.tagline,
            },
          })),
        },
      },
    ],
  };

  return renderShell({
    pageTitle,
    siteConfig,
    siteUrl,
    labs,
    activePage: 'labs',
    rootPrefix: '../',
    heroExtraHtml,
    mainHtml,
    jsonLd,
  });
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function formatJstDateKey(date: Date): string {
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function formatJstSlashDateTime(date: Date): string {
  const jstIso = new Date(date.getTime() + JST_OFFSET_MS).toISOString();
  return `${jstIso.slice(0, 10).replace(/-/g, '/')} ${jstIso.slice(11, 16)}`;
}

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'] as const;

function formatJapaneseDateWithWeekday(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const w = WEEKDAYS_JA[utcDate.getUTCDay()];
  return `${y}年${m}月${d}日 (${w})`;
}

function safeHttpUrl(url: unknown, fallback = '#'): string {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return fallback;
}

function esc(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
