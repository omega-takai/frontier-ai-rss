import { createRequire } from 'node:module';
import { extractTailwindCandidates, getTailwindCompiler } from './html/styles.ts';
import { renderBenchmarksSection, renderExcludedCategoriesNotice } from './html/sections.ts';
import {
  bi,
  buildResponsiveCardImageAttrs,
  esc,
  formatEnglishDateWithWeekday,
  formatJapaneseDateWithWeekday,
  formatJstDateKey,
  formatJstSlashDateTime,
  getBrutusLabCategoryColor,
  safeHttpUrl,
  serializeJsonLd,
} from './html/utils.ts';
import { shortLabLabel } from './render-feeds.ts';
import type { BenchmarkLink, FeedItem, LabConfig, SiteConfig } from './types.ts';

export { extractTailwindCandidates, formatJstDateKey, formatJstSlashDateTime };

const require = createRequire(import.meta.url);
// package.json を単一の参照元にしてバージョン表記の更新漏れを防ぐ
const packageMeta = require('../../package.json') as { version?: string };
export const DEFAULT_APP_VERSION =
  typeof packageMeta.version === 'string' && packageMeta.version.trim()
    ? packageMeta.version.trim()
    : '0.0.0';
export const GITHUB_REPO_URL = 'https://github.com/omega-takai/frontier-ai-rss';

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
  appVersion?: string;
  repoUrl?: string;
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
  appVersion = DEFAULT_APP_VERSION,
  repoUrl = GITHUB_REPO_URL,
}: RenderShellParams): Promise<string> {
  const normalizedVersion = appVersion.trim();
  const versionLabel = normalizedVersion.startsWith('v') ? normalizedVersion : `v${normalizedVersion}`;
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
    'inline-flex min-h-10 items-center rounded-none border-b-2 border-transparent px-3.5 py-2 font-display text-sm font-semibold tracking-[0.04em] uppercase text-white/75 transition-colors hover:text-white aria-[current=page]:border-b-white aria-[current=page]:text-white';
  const langBtnClass =
    'inline-flex min-h-9 cursor-pointer items-center rounded-none px-3 py-1.5 font-display text-xs font-semibold tracking-[0.04em] text-white/75 transition-colors hover:text-white aria-pressed:bg-white aria-pressed:text-[#101010]';

  const bodyMarkup = `<body class="min-h-dvh bg-canvas font-sans text-[clamp(0.9375rem,0.9rem+0.25dvw,1.125rem)] leading-[1.5] tracking-normal text-ink antialiased">
  <a href="#main-content" class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-none focus:bg-band focus:px-4 focus:py-2.5 focus:font-sans focus:text-sm focus:text-white">${bi('メインコンテンツへスキップ', 'Skip to main content')}</a>
  <div id="copy-status-live" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>

  <header class="site-header">
    <div class="bg-band text-white">
      <div class="page-shell mx-auto flex w-full max-w-[88rem] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-[var(--space-page-x)] py-3.5">
        <a class="inline-flex min-h-10 items-center font-display text-lg font-extrabold leading-none tracking-[0.06em] uppercase text-white no-underline hover:opacity-80" href="${esc(allHref)}">FRONTIER AI</a>
        <div class="flex flex-wrap items-center gap-4">
          <nav aria-label="ページ切替">
            <ul class="flex flex-wrap gap-1">
              <li><a class="${navLinkClass}" href="${esc(allHref)}" data-text-ja="すべてのフィード" data-text-en="All Feeds"${activePage === 'all' ? ' aria-current="page"' : ''}>すべてのフィード</a></li>
              <li><a class="${navLinkClass}" href="${esc(labsHref)}" data-text-ja="ラボ別フィード一覧" data-text-en="Per-Lab Feeds"${activePage === 'labs' ? ' aria-current="page"' : ''}>ラボ別フィード一覧</a></li>
            </ul>
          </nav>
          <div class="flex items-center bg-lang-bg p-0.5" role="group" aria-label="フィード言語切替">
            <button type="button" class="${langBtnClass}" data-lang-switch="ja" aria-pressed="true">日本語</button>
            <button type="button" class="${langBtnClass}" data-lang-switch="en" aria-pressed="false">English</button>
          </div>
        </div>
      </div>
    </div>
    <div class="bg-canvas py-[var(--space-section-y)]">
      <div class="page-shell mx-auto w-full max-w-[88rem] px-[var(--space-page-x)]">
        ${heroExtraHtml}
      </div>
    </div>
  </header>

  <main id="main-content">
    ${mainHtml}
  </main>

  <footer class="text-white">
    <div class="bg-footer">
      <div class="page-shell mx-auto flex w-full max-w-[88rem] flex-wrap items-baseline justify-between gap-4 px-[var(--space-page-x)] py-10">
        <span class="font-display text-base font-extrabold tracking-[0.06em] uppercase text-white">FRONTIER AI RSS HUB</span>
        <span class="font-sans text-xs leading-[1.5] text-white/85">${bi('タイトル・リンク・短い抜粋のみを配信しています。各記事の著作権は元のAIラボに帰属します。', 'Publishes titles, links, and short excerpts only. Original rights belong to respective AI labs.')}</span>
      </div>
    </div>
    <div class="bg-footer-ink">
      <div class="page-shell mx-auto flex w-full max-w-[88rem] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-[var(--space-page-x)] py-4 text-xs text-white/75">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="font-display font-semibold tracking-[0.04em] text-white/90">© OMEGA Takai</span>
          <span class="text-white/35" aria-hidden="true">·</span>
          <span class="font-display tracking-[0.04em]">Powered by Node.js <code class="font-mono">feed</code> + Tailwind CSS v4 + GitHub Pages</span>
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="font-mono text-white/85" data-app-version>${esc(versionLabel)}</span>
          <a
            class="inline-flex items-center gap-1.5 font-display font-semibold tracking-[0.04em] text-white/90 no-underline underline-offset-4 transition-colors hover:text-white hover:underline"
            href="${esc(safeHttpUrl(repoUrl))}"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub repository (omega-takai/frontier-ai-rss)"
          >
            <svg class="size-3.5 shrink-0 fill-current" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>
            <span>GitHub ↗</span>
          </a>
        </div>
      </div>
    </div>
  </footer>

  <script>
    (function () {
      var LANG_STORAGE_KEY = 'frontier-ai-feed-lang';
      var langButtons = document.querySelectorAll('[data-lang-switch]');
      var langInputs = document.querySelectorAll('[data-value-ja][data-value-en]');
      var langCopyButtons = document.querySelectorAll('[data-copy-ja][data-copy-en]');
      var langLinks = document.querySelectorAll('[data-href-ja][data-href-en]');
      var langTexts = document.querySelectorAll('[data-text-ja][data-text-en]');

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
        langTexts.forEach(function (el) {
          var nextText = el.getAttribute(lang === 'ja' ? 'data-text-ja' : 'data-text-en');
          if (nextText) el.textContent = nextText;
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
          var visibleCumulativeCards = 0;
          dateSections.forEach(function (sec) {
            var secRows = sec.querySelectorAll('.entry-row');
            var visibleCount = 0;
            secRows.forEach(function (row) {
              var show = target === 'all' || row.getAttribute('data-lab') === target;
              row.hidden = !show;
              if (show) visibleCount += 1;
            });
            sec.hidden = visibleCount === 0;
            var grid = sec.querySelector('.entry-grid');
            if (grid && visibleCount > 0) {
              // フィルタ後も先頭2セクションまたは累計12枚未満は遅延対象から外し、ファーストビューを保護
              var shouldDefer = visibleDateCount >= 2 && visibleCumulativeCards >= 12;
              if (shouldDefer) {
                grid.classList.add('entry-grid-deferred');
                var estimatedRows = Math.max(1, Math.ceil(visibleCount / 3));
                grid.style.setProperty('--grid-intrinsic-h', (estimatedRows * 420) + 'px');
              } else {
                grid.classList.remove('entry-grid-deferred');
                grid.style.removeProperty('--grid-intrinsic-h');
              }
            }
            var badge = sec.querySelector('[data-date-count]');
            if (badge) badge.textContent = visibleCount + '件';
            var dKey = sec.getAttribute('data-date');
            if (dKey) visibleCountsByDate[dKey] = visibleCount;
            if (visibleCount > 0) {
              visibleDateCount += 1;
              visibleCumulativeCards += visibleCount;
            }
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
  appVersion?: string;
  repoUrl?: string;
}

const BTN_BASE =
  'inline-flex min-h-10 cursor-pointer items-center justify-center rounded-none border border-line-subtle bg-surface px-4 py-2 font-sans text-sm font-normal text-ink transition-opacity hover:opacity-75';
const BTN_PRIMARY =
  'inline-flex min-h-10 cursor-pointer items-center justify-center rounded-none bg-band px-5 py-2 font-sans text-sm font-normal text-white transition-opacity hover:opacity-80';
const BTN_OUTLINE =
  'inline-flex min-h-10 cursor-pointer items-center justify-center rounded-none bg-brand-surface px-4 py-2 font-display text-sm font-semibold uppercase tracking-[0.04em] text-ink transition-opacity hover:opacity-80';
const PILL_CLASS =
  'min-h-9 cursor-pointer rounded-none bg-surface px-3.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.04em] text-ink transition-opacity hover:opacity-80 aria-pressed:bg-band aria-pressed:text-white';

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
  appVersion,
  repoUrl,
}: BuildIndexHtmlParams): Promise<string> {
  const base = siteUrl.replace(/\/$/, '');
  const updatedJst = formatJstSlashDateTime(latestDate);
  const checkedJst = formatJstSlashDateTime(checkedAt);

  const filterButtonsHtml = [
    `<button class="${PILL_CLASS}" type="button" data-filter="all" aria-pressed="true">${bi(`すべて (${combinedItems.length})`, `All (${combinedItems.length})`)}</button>`,
    ...labs.map((lab) => {
      const count = combinedItems.filter((i) => i.labId === lab.id).length;
      return `<button class="${PILL_CLASS}" type="button" data-filter="${esc(lab.id)}" aria-pressed="false">${esc(shortLabLabel(lab.id, lab.name))} (${count})</button>`;
    }),
  ].join('\n          ');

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

  let cumulativeCards = 0;
  let sectionIdx = 0;
  const dateSectionsHtml = [...groupedByDate.entries()]
    .map(([dateKey, dayItems]) => {
      // 先頭2セクションまたは累計12枚未満はファーストビュー保護のためオフスクリーン遅延を適用しない
      const shouldDeferGrid = sectionIdx >= 2 && cumulativeCards >= 12;
      const estimatedRows = Math.max(1, Math.ceil(dayItems.length / 3));
      const estimatedHeightPx = estimatedRows * 420;
      const gridDeferredAttrs = shouldDeferGrid
        ? ` entry-grid-deferred" style="--grid-intrinsic-h: ${estimatedHeightPx}px"`
        : '"';
      sectionIdx += 1;
      cumulativeCards += dayItems.length;

      const headingId = `date-${dateKey}`;
      const humanDateJa = formatJapaneseDateWithWeekday(dateKey);
      const humanDateEn = formatEnglishDateWithWeekday(dateKey);
      const rowsHtml = dayItems
        .map((item) => {
          const itemJst = formatJstSlashDateTime(item.publishedAt);
          const catColor = getBrutusLabCategoryColor(item.labId);
          const tags = [...new Set([...(item.matchedTags || []), ...(item.categories || [])])].slice(0, 4);
          const tagsHtml = tags
            .map((t) =>
              t === 'Deprecation'
                ? `<span class="rounded-none bg-danger px-2 py-0.5 font-display text-xs font-semibold uppercase tracking-[0.04em] text-white">${esc(t)}</span>`
                : `<span class="rounded-none bg-cream px-2 py-0.5 font-display text-xs font-normal text-ink-muted">${esc(t)}</span>`
            )
            .join('');
          const titleJa = item.titleJa || item.title;
          const summaryJa = item.summaryJa || item.summary;
          const hasDistinctJaTitle = Boolean(item.titleJa && item.titleJa !== item.title);
          const originalSublineHtml = hasDistinctJaTitle
            ? `<span data-lang-text="ja" lang="en" class="mb-1 block truncate font-display text-xs text-ink-muted">${esc(item.title)}</span>`
            : '';
          const safeItemUrl = safeHttpUrl(item.url);
          const safeImgUrl = item.image ? safeHttpUrl(item.image, '') : '';
          const labLabel = shortLabLabel(item.labId, item.labName);
          const imgAttrs = safeImgUrl ? buildResponsiveCardImageAttrs(safeImgUrl) : null;
          const imgExtraAttrs =
            imgAttrs?.srcset && imgAttrs?.sizes
              ? ` srcset="${esc(imgAttrs.srcset)}" sizes="${esc(imgAttrs.sizes)}"`
              : '';
          const coverHtml = imgAttrs
            ? `<a class="entry-cover block aspect-[16/9] w-full overflow-clip rounded-none bg-surface-muted" href="${esc(safeItemUrl)}" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true"><img class="size-full object-cover" src="${esc(imgAttrs.src)}"${imgExtraAttrs} width="800" height="450" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()"></a>`
            : `<a class="entry-cover flex aspect-[16/9] w-full items-end justify-between rounded-none bg-(--cat-bg) p-4 text-(--cat-fg) no-underline" style="--cat-bg: ${esc(catColor.bg)}; --cat-fg: ${esc(catColor.fg)}" href="${esc(safeItemUrl)}" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true"><span class="font-display text-xl font-extrabold leading-none uppercase tracking-[0.04em]">${esc(labLabel)}</span><span class="font-display text-xs font-semibold leading-none uppercase tracking-[0.06em] opacity-80">RELEASE</span></a>`;
          return `
            <li class="entry-row row-span-5 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-2.5 rounded-none bg-surface p-[var(--space-card)]" data-lab="${esc(item.labId)}">
              ${coverHtml}
              <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 self-start">
                <span class="inline-flex items-center rounded-none bg-(--cat-bg) px-2.5 py-1 font-display text-xs font-semibold leading-none uppercase tracking-[0.04em] text-(--cat-fg)" style="--cat-bg: ${esc(catColor.bg)}; --cat-fg: ${esc(catColor.fg)}">${esc(labLabel)}</span>
                <time class="font-display text-[13px] font-semibold leading-none text-ink-muted" data-entry-time datetime="${esc(item.publishedAt.toISOString())}">${esc(itemJst)}</time>
              </div>
              <div class="min-w-0">
                <a class="inline-block font-subhead text-base font-bold leading-[1.45] text-ink underline-offset-2 hover:underline" href="${esc(safeItemUrl)}" target="_blank" rel="noopener noreferrer"><span data-lang-text="ja">${esc(titleJa)}</span><span data-lang-text="en" lang="en">${esc(item.title)}</span></a>
                ${originalSublineHtml}
              </div>
              <p class="line-clamp-3 overflow-clip font-sans text-sm leading-[1.5] text-ink-muted"><span data-lang-text="ja">${esc(summaryJa)}</span><span data-lang-text="en" lang="en">${esc(item.summary)}</span></p>
              <div class="fluid-wrap-balance flex gap-1.5 self-end pt-1">${tagsHtml}</div>
            </li>`;
        })
        .join('\n');

      return `
        <section class="date-section scroll-mt-4 flex flex-col gap-4" data-date="${esc(dateKey)}" aria-labelledby="${esc(headingId)}">
          <div class="sticky top-0 z-10 flex items-center gap-3 bg-cream py-2">
            <h3 class="m-0 flex items-center" id="${esc(headingId)}">
              <button
                type="button"
                class="date-jump-trigger group inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-none bg-surface px-3.5 py-1.5 font-display text-sm font-semibold leading-none whitespace-nowrap text-ink transition-colors hover:bg-brand-surface aria-expanded:border-brand aria-expanded:bg-brand-surface aria-expanded:text-ink data-[highlighted=true]:ring-2 data-[highlighted=true]:ring-brand"
                data-date-trigger="${esc(dateKey)}"
                aria-controls="date-jump-popover"
                aria-expanded="false"
              >
                <time datetime="${esc(dateKey)}">${bi(humanDateJa, humanDateEn)}</time>
                <svg class="size-3.5 shrink-0 text-ink-muted transition-transform group-aria-expanded:rotate-180" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </button>
            </h3>
            <span class="date-rule h-px flex-1 bg-line-subtle" aria-hidden="true"></span>
            <span class="shrink-0 rounded-none bg-surface px-2.5 py-1 font-display text-xs font-semibold leading-none text-ink-muted" data-date-count>${dayItems.length}件</span>
          </div>
          <ul class="entry-grid grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-[var(--space-gap)]${gridDeferredAttrs}>
            ${rowsHtml}
          </ul>
        </section>`;
    })
    .join('\n');

  const dateEntries = [...groupedByDate.entries()];
  const shortcutClass =
    'inline-flex min-h-9 flex-1 cursor-pointer items-center justify-center rounded-none bg-cream px-2.5 py-1.5 font-sans text-xs font-normal text-ink transition-opacity hover:opacity-75';

  const dateJumpPopoverHtml =
    dateEntries.length > 0
      ? `
      <div
        id="date-jump-popover"
        popover="auto"
        class="w-72 max-w-[calc(100dvw-24px)] rounded-none border border-line-subtle bg-surface p-2 text-ink"
      >
        <div class="px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.04em] text-ink-muted">
          ${bi('日付へジャンプ', 'Jump to date')}
        </div>
        ${
          dateEntries.length >= 3
            ? `<div class="mb-1.5 flex gap-1.5 px-1">
          <button type="button" data-jump-shortcut="newest" class="${shortcutClass}">${bi('↑ 最新の日付', '↑ Newest')}</button>
          <button type="button" data-jump-shortcut="oldest" class="${shortcutClass}">${bi('↓ 最古の日付', '↓ Oldest')}</button>
        </div>
        <hr aria-hidden="true" class="my-1.5 border-t border-line-subtle">`
            : ''
        }
        <nav aria-label="日付へジャンプ" class="max-h-72 overflow-y-auto overscroll-contain">
          <ul class="flex flex-col gap-0.5" id="dateJumpList">
            ${dateEntries
              .map(([dateKey, dayItems]) => {
                const humanDateJa = formatJapaneseDateWithWeekday(dateKey);
                const humanDateEn = formatEnglishDateWithWeekday(dateKey);
                return `<li data-jump-item="${esc(dateKey)}">
              <a
                href="#date-${esc(dateKey)}"
                data-jump-date="${esc(dateKey)}"
                data-current="false"
                class="flex min-h-9 items-center justify-between gap-2 rounded-none px-2.5 py-1.5 font-sans text-sm text-ink no-underline transition-colors hover:bg-cream data-[current=true]:bg-brand-surface data-[current=true]:font-bold data-[current=true]:text-ink"
              >
                <span class="inline-flex items-center gap-2">
                  <span data-jump-check hidden aria-hidden="true" class="font-display text-xs font-extrabold text-ink">✓</span>
                  <span>${bi(humanDateJa, humanDateEn)}</span>
                </span>
                <span class="rounded-none bg-cream px-2 py-0.5 font-display text-xs font-semibold text-ink-muted" data-jump-count="${esc(dateKey)}">${dayItems.length}件</span>
              </a>
            </li>`;
              })
              .join('\n            ')}
          </ul>
        </nav>
      </div>`
      : '';

  const heroExtraHtml = `
      <div class="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="font-display text-[clamp(1.1875rem,1rem+0.6dvw,1.5rem)] font-extrabold leading-none uppercase text-ink" aria-hidden="true">FEATURE</span>
        <h1 class="font-heading text-[clamp(1.375rem,1.1rem+0.9dvw,1.75rem)] font-extrabold leading-[1.4] text-balance text-ink">${esc(siteConfig.title)}</h1>
      </div>
      <p class="mb-6 max-w-[68ch] font-sans text-[clamp(0.9375rem,0.9rem+0.25dvw,1.125rem)] leading-[1.5] tracking-normal text-ink-muted">${esc(siteConfig.description)}</p>

      <div class="flex flex-wrap items-center gap-2.5 rounded-none border border-line-subtle bg-cream p-[var(--space-card)]">
        <input
          class="min-w-0 flex-[1_1_min(100%,18rem)] rounded-none border border-line-subtle bg-surface px-3.5 py-2 text-right font-mono text-sm text-ink focus:border-ink"
          type="text"
          readonly
          aria-label="統合RSSフィードURL"
          value="${esc(`${base}/feed.ja.xml`)}"
          data-value-ja="${esc(`${base}/feed.ja.xml`)}"
          data-value-en="${esc(`${base}/feed.xml`)}"
        >
        <div class="flex flex-wrap gap-2">
          <button class="${BTN_PRIMARY}" type="button" data-copy="${esc(`${base}/feed.ja.xml`)}" data-copy-ja="${esc(`${base}/feed.ja.xml`)}" data-copy-en="${esc(`${base}/feed.xml`)}" data-text-ja="統合RSS URLをコピー" data-text-en="Copy RSS URL">統合RSS URLをコピー</button>
          <button class="${BTN_BASE}" type="button" data-copy="${esc(`/feed subscribe ${base}/feed.ja.xml`)}" data-copy-ja="${esc(`/feed subscribe ${base}/feed.ja.xml`)}" data-copy-en="${esc(`/feed subscribe ${base}/feed.xml`)}" data-text-ja="Slackコマンドをコピー" data-text-en="Copy Slack Command" title="Slackのチャンネルに貼り付けて購読できる /feed subscribe コマンドをコピー">Slackコマンドをコピー</button>
          <a class="${BTN_OUTLINE}" href="feed.ja.xml" data-href-ja="feed.ja.xml" data-href-en="feed.xml">RSS 2.0</a>
          <a class="${BTN_BASE}" href="atom.ja.xml" data-href-ja="atom.ja.xml" data-href-en="atom.xml">Atom 1.0</a>
          <a class="${BTN_BASE}" href="feed.ja.json" data-href-ja="feed.ja.json" data-href-en="feed.json">JSON Feed</a>
          <a class="${BTN_BASE}" href="feeds.ja.opml" data-href-ja="feeds.ja.opml" data-href-en="feeds.opml" download="frontier-ai-feeds.ja.opml" data-download-ja="frontier-ai-feeds.ja.opml" data-download-en="frontier-ai-feeds.opml" data-text-ja="OPML一括購読" data-text-en="OPML Bundle">OPML一括購読</a>
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 font-sans text-xs text-ink-muted">
        <span>${bi('確認日時:', 'Checked:')} <time class="font-display font-semibold text-ink" data-checked-at datetime="${esc(checkedAt.toISOString())}">${esc(checkedJst)}</time> (JST)</span>
        <span>${bi('最新記事日時:', 'Latest:')} <time class="font-display font-semibold text-ink" data-latest-at datetime="${esc(latestDate.toISOString())}">${esc(updatedJst)}</time> (JST)</span>
        <span>${bi('自動更新: 毎日', 'Auto-update: Daily')} <span class="font-display font-semibold text-ink">07:37</span>・<span class="font-display font-semibold text-ink">18:17</span> (JST)</span>
        <a class="font-subhead font-bold text-ink underline underline-offset-2 hover:opacity-70" href="labs/">${bi('ラボ別の個別フィードはこちら →', 'Browse per-lab feeds →')}</a>
      </div>${renderExcludedCategoriesNotice(excludedCategories)}`;

  const mainHtml = `${renderBenchmarksSection(benchmarks)}
      <section class="bg-cream py-[var(--space-section-y)]" aria-labelledby="recent-heading">
        <div class="page-shell mx-auto w-full max-w-[88rem] px-[var(--space-page-x)]">
          <div class="mb-6 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="font-display text-[clamp(1.0625rem,1rem+0.4dvw,1.25rem)] font-extrabold leading-none uppercase text-ink" aria-hidden="true">WHAT'S NEW</span>
            <h2 class="font-heading text-[clamp(1.25rem,1.1rem+0.6dvw,1.5rem)] font-extrabold leading-[1.5] text-ink" id="recent-heading">${bi('最新のAIモデル・リリース情報', 'Latest AI Model & Release Updates')}</h2>
          </div>
          <div class="fluid-wrap-balance mb-7 flex gap-2" role="group" aria-label="AIラボ別フィルタ">
            ${filterButtonsHtml}
          </div>
          <div class="flex flex-col gap-10" id="entryTimeline">
            ${dateSectionsHtml}
          </div>
          ${dateJumpPopoverHtml}
        </div>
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
    appVersion,
    repoUrl,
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
  appVersion?: string;
  repoUrl?: string;
}

const LAB_BTN_OUTLINE =
  'inline-flex min-h-9 cursor-pointer items-center justify-center rounded-none bg-brand-surface px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.04em] text-ink transition-opacity hover:opacity-80';
const LAB_BTN_SUBTLE =
  'inline-flex min-h-9 cursor-pointer items-center justify-center rounded-none bg-cream px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.04em] text-ink-muted transition-opacity hover:opacity-75';
const LAB_BTN_COPY =
  'ms-auto inline-flex min-h-9 cursor-pointer items-center justify-center rounded-none bg-band px-3 py-1.5 font-sans text-xs font-normal text-white transition-opacity hover:opacity-80';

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
  appVersion,
  repoUrl,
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
      const catColor = getBrutusLabCategoryColor(lab.id);
      const previewItemsHtml = items
        .slice(0, 3)
        .map(
          (it) =>
            `<li class="flex min-w-0 items-baseline gap-2.5"><time class="shrink-0 font-display text-xs font-semibold text-ink-muted" datetime="${esc(it.publishedAt.toISOString())}">${esc(formatJstSlashDateTime(it.publishedAt))}</time><a class="min-w-0 truncate font-sans underline-offset-2 hover:underline" href="${esc(safeHttpUrl(it.url))}" target="_blank" rel="noopener noreferrer"><span data-lang-text="ja">${esc(it.titleJa || it.title)}</span><span data-lang-text="en" lang="en">${esc(it.title)}</span></a></li>`
        )
        .join('');

      return `
      <article class="row-span-5 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-3.5 overflow-hidden rounded-none border-t-4 border-t-(--cat-bg) bg-surface p-[var(--space-card)]" style="--cat-bg: ${esc(catColor.bg)}">
        <div class="flex min-w-0 items-center gap-2.5">
          <h3 class="min-w-0 truncate font-subhead text-base font-bold text-ink">${esc(lab.name)}</h3>
          <span class="ms-auto shrink-0 rounded-none bg-(--cat-bg) px-2 py-0.5 font-display text-xs font-semibold text-(--cat-fg)" style="--cat-bg: ${esc(catColor.bg)}; --cat-fg: ${esc(catColor.fg)}">${items.length}件</span>
        </div>
        <p class="min-w-0 font-sans text-sm leading-[1.5] text-ink-muted">${esc(lab.tagline)}</p>
        <div class="flex min-w-0 items-center justify-between gap-2 font-sans text-xs text-ink-muted">
          <span class="min-w-0 truncate">${bi('最新記事:', 'Latest:')} <time class="font-display font-semibold"${latestItem ? ` datetime="${esc(latestItem.publishedAt.toISOString())}"` : ''}>${esc(latest)}</time></span>
          <a class="shrink-0 font-subhead font-bold text-ink underline underline-offset-2 hover:opacity-70" href="${esc(safeHttpUrl(lab.homepage))}" target="_blank" rel="noopener noreferrer">${bi('公式ページ ↗', 'Official ↗')}</a>
        </div>
        <ul class="flex min-w-0 flex-col gap-2 border-t border-line-subtle pt-3 text-xs" aria-label="${esc(lab.name)}の最新記事">
          ${previewItemsHtml}
        </ul>
        <div class="flex min-w-0 flex-wrap gap-1.5">
          <a class="${LAB_BTN_OUTLINE}" href="../feeds/${esc(lab.id)}.ja.xml" data-href-ja="../feeds/${esc(lab.id)}.ja.xml" data-href-en="../feeds/${esc(lab.id)}.xml">RSS 2.0</a>
          <a class="${LAB_BTN_SUBTLE}" href="../feeds/${esc(lab.id)}.ja.atom.xml" data-href-ja="../feeds/${esc(lab.id)}.ja.atom.xml" data-href-en="../feeds/${esc(lab.id)}.atom.xml">Atom</a>
          <a class="${LAB_BTN_SUBTLE}" href="../feeds/${esc(lab.id)}.ja.json" data-href-ja="../feeds/${esc(lab.id)}.ja.json" data-href-en="../feeds/${esc(lab.id)}.json">JSON</a>
          <button class="${LAB_BTN_COPY}" type="button" data-copy="${esc(rssJaUrl)}" data-copy-ja="${esc(rssJaUrl)}" data-copy-en="${esc(rssEnUrl)}" data-text-ja="URLコピー" data-text-en="Copy URL" aria-label="${esc(lab.name)}のRSS URLをコピー">URLコピー</button>
          <button class="${LAB_BTN_SUBTLE}" type="button" data-copy="${esc(`/feed subscribe ${rssJaUrl}`)}" data-copy-ja="${esc(`/feed subscribe ${rssJaUrl}`)}" data-copy-en="${esc(`/feed subscribe ${rssEnUrl}`)}" aria-label="${esc(lab.name)}のSlack購読コマンドをコピー" title="Slackの /feed subscribe コマンドをコピー">Slack</button>
        </div>
      </article>`;
    })
    .join('\n');

  const heroExtraHtml = `
      <div class="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="font-display text-[clamp(1.1875rem,1rem+0.6dvw,1.5rem)] font-extrabold leading-none uppercase text-ink" aria-hidden="true">DIRECTORY</span>
        <h1 class="font-heading text-[clamp(1.375rem,1.1rem+0.9dvw,1.75rem)] font-extrabold leading-[1.4] text-balance text-ink">${bi('ラボ別フィード一覧', 'Per-Lab Feeds')}</h1>
      </div>
      <p class="mb-6 max-w-[68ch] font-sans text-[clamp(0.9375rem,0.9rem+0.25dvw,1.125rem)] leading-[1.5] tracking-normal text-ink-muted">${bi('特定のAIラボのみを個別に購読したい場合は、以下の各ラボ専用フィード（RSS 2.0 / Atom 1.0 / JSON Feed）または OPML ファイルをご利用ください。', 'Subscribe to individual AI labs via RSS 2.0 / Atom 1.0 / JSON Feed, or import all feeds at once via OPML.')}</p>
      <div class="flex flex-wrap gap-2.5">
        <a class="${BTN_PRIMARY}" href="../feeds.ja.opml" data-href-ja="../feeds.ja.opml" data-href-en="../feeds.opml" download="frontier-ai-feeds.ja.opml" data-download-ja="frontier-ai-feeds.ja.opml" data-download-en="frontier-ai-feeds.opml" data-text-ja="OPMLで全ラボを一括インポート" data-text-en="Import All Labs (OPML)">OPMLで全ラボを一括インポート</a>
        <a class="${BTN_BASE}" href="../" data-text-ja="← すべてのフィード一覧へ戻る" data-text-en="← Back to All Feeds">← すべてのフィード一覧へ戻る</a>
      </div>
      <div class="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 font-sans text-xs text-ink-muted">
        <span>${bi('確認日時:', 'Checked:')} <time class="font-display font-semibold text-ink" data-checked-at datetime="${esc(checkedAt.toISOString())}">${esc(checkedJst)}</time> (JST)</span>
      </div>${renderExcludedCategoriesNotice(excludedCategories)}`;

  const totalSourcesCount = labs.reduce((sum, lab) => sum + (lab.sources?.length ?? 0), 0);

  const sourcesDirectoryHtml = labs
    .map((lab) => {
      const catColor = getBrutusLabCategoryColor(lab.id);
      const labSources = lab.sources ?? [];
      const rowsHtml = labSources
        .map((src) => {
          const typeLabel =
            src.type === 'rss' ? 'RSS' : src.type === 'rsshub' ? 'RSSHub' : 'HTML';
          const sourceUrl = src.url;
          return `
            <li class="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2.5 text-xs">
              <div class="flex min-w-0 items-center gap-2.5">
                <span class="shrink-0 rounded-none bg-surface px-1.5 py-0.5 font-display text-[11px] font-semibold uppercase text-ink-muted">${typeLabel}</span>
                <span class="min-w-0 font-sans text-ink">${esc(src.label)}</span>
              </div>
              <a class="min-w-0 truncate text-right font-mono text-ink-muted underline-offset-2 [direction:rtl] hover:text-ink hover:underline" href="${esc(safeHttpUrl(sourceUrl))}" target="_blank" rel="noopener noreferrer"><bdi>${esc(sourceUrl)} ↗</bdi></a>
            </li>`;
        })
        .join('');

      return `
        <div class="min-w-0 rounded-none bg-cream p-[var(--space-card)]">
          <div class="mb-3 flex min-w-0 items-center gap-2.5 border-b border-line-subtle pb-2">
            <span class="inline-block size-2.5 shrink-0 bg-(--cat-bg)" style="--cat-bg: ${esc(catColor.bg)}" aria-hidden="true"></span>
            <h3 class="min-w-0 truncate font-subhead text-sm font-bold text-ink">${esc(lab.name)}</h3>
            <span class="ms-auto shrink-0 rounded-none bg-surface px-2 py-0.5 font-display text-xs font-semibold text-ink-muted">${labSources.length}ソース</span>
          </div>
          <ul class="divide-y divide-line-subtle">
            ${rowsHtml}
          </ul>
        </div>`;
    })
    .join('\n');

  const mainHtml = `${renderBenchmarksSection(benchmarks)}
      <section class="bg-cream py-[var(--space-section-y)]" aria-labelledby="labs-heading">
        <div class="page-shell mx-auto w-full max-w-[88rem] px-[var(--space-page-x)]">
          <div class="mb-6 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="font-display text-[clamp(1.0625rem,1rem+0.4dvw,1.25rem)] font-extrabold leading-none uppercase text-ink" aria-hidden="true">LABS</span>
            <h2 class="font-heading text-[clamp(1.25rem,1.1rem+0.6dvw,1.5rem)] font-extrabold leading-[1.5] text-ink" id="labs-heading">${bi(`配信中のAIラボ (${labs.length}社)`, `Tracked AI Labs (${labs.length})`)}</h2>
          </div>
          <div class="lab-grid grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-[var(--space-gap)]">
            ${labCardsHtml}
          </div>
        </div>
      </section>
      <section class="bg-canvas py-[var(--space-section-y)]" aria-labelledby="sources-heading">
        <div class="page-shell mx-auto w-full max-w-[88rem] px-[var(--space-page-x)]">
          <div class="mb-6 flex flex-wrap items-baseline justify-between gap-3">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span class="font-display text-[clamp(1.0625rem,1rem+0.4dvw,1.25rem)] font-extrabold leading-none uppercase text-ink" aria-hidden="true">SOURCES</span>
              <h2 class="font-heading text-[clamp(1.25rem,1.1rem+0.6dvw,1.5rem)] font-extrabold leading-[1.5] text-ink" id="sources-heading">${bi(`収集元データソース一覧 (${totalSourcesCount}ソース)`, `Data Sources (${totalSourcesCount})`)}</h2>
            </div>
            <p class="font-sans text-xs text-ink-muted">${bi('各AIラボの公式RSS・ブログ・リリースノートから並列収集して統合しています。', 'Aggregated directly from official RSS feeds, blogs, and API changelogs.')}</p>
          </div>
          <div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,26rem),1fr))] gap-[var(--space-gap)]">
            ${sourcesDirectoryHtml}
          </div>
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
    appVersion,
    repoUrl,
  });
}
