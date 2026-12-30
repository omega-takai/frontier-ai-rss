import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { compile } from 'tailwindcss';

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
  /* BRUTUS typography: Tsukushi Gothic Pro B/E/H (sans-serif fallback only) + Futura PT */
  --font-sans: "FOT-筑紫ゴシック Pro B", sans-serif;
  --font-subhead: "FOT-筑紫ゴシック Pro E", sans-serif;
  --font-heading: "FOT-筑紫ゴシック Pro H", sans-serif;
  --font-display: futura-pt, Futura, sans-serif;
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;

  --color-canvas: var(--token-canvas);
  --color-surface: var(--token-surface);
  --color-surface-muted: var(--token-surface-muted);
  --color-ink: var(--token-ink);
  --color-ink-muted: var(--token-ink-muted);
  --color-line: var(--token-line);
  --color-line-subtle: var(--token-line-subtle);
  --color-band: var(--token-band);
  --color-lang-bg: var(--token-lang-bg);
  --color-beige: var(--token-beige);
  --color-cream: var(--token-cream);
  --color-footer: var(--token-footer);
  --color-footer-ink: var(--token-footer-ink);
  --color-brand: var(--token-brand);
  --color-on-brand: var(--token-on-brand);
  --color-brand-surface: var(--token-brand-surface);
  --color-danger: var(--token-danger);
  --color-success: var(--token-success);
}

@layer base {
  :root {
    color-scheme: light dark;

    /* BRUTUS palette — Page White / Brutus Ink / Charcoal / Magazine Beige / Soft Cream / Footer Slate */
    --token-canvas-light: #ffffff;
    --token-canvas-dark: #101010;
    --token-surface-light: #ffffff;
    --token-surface-dark: #191919;
    --token-surface-muted-light: #eaeaea;
    --token-surface-muted-dark: #242424;
    --token-ink-light: #101010;
    --token-ink-dark: #ffffff;
    --token-ink-muted-light: #595959;
    --token-ink-muted-dark: #b3b3b3;
    --token-line-light: #191919;
    --token-line-dark: #333333;
    --token-line-subtle-light: #eaeaea;
    --token-line-subtle-dark: #2a2a2a;
    --token-band-light: #191919;
    --token-band-dark: #0a0a0a;
    --token-lang-bg-light: #212729;
    --token-lang-bg-dark: #212729;
    --token-beige-light: #e2dfd7;
    --token-beige-dark: #24221d;
    --token-cream-light: #f4f3ef;
    --token-cream-dark: #161614;
    --token-footer-light: #394045;
    --token-footer-dark: #212729;
    --token-footer-ink-light: #2e2e2e;
    --token-footer-ink-dark: #141414;
    --token-brand-light: #191919;
    --token-brand-dark: #ffffff;
    --token-on-brand-light: #ffffff;
    --token-on-brand-dark: #101010;
    --token-brand-surface-light: #e2dfd7;
    --token-brand-surface-dark: #2c2924;
    --token-danger-light: #e63946;
    --token-danger-dark: #ff6b74;
    --token-success-light: #00c6ac;
    --token-success-dark: #00c6ac;

    --token-canvas: var(--token-canvas-light);
    --token-surface: var(--token-surface-light);
    --token-surface-muted: var(--token-surface-muted-light);
    --token-ink: var(--token-ink-light);
    --token-ink-muted: var(--token-ink-muted-light);
    --token-line: var(--token-line-light);
    --token-line-subtle: var(--token-line-subtle-light);
    --token-band: var(--token-band-light);
    --token-lang-bg: var(--token-lang-bg-light);
    --token-beige: var(--token-beige-light);
    --token-cream: var(--token-cream-light);
    --token-footer: var(--token-footer-light);
    --token-footer-ink: var(--token-footer-ink-light);
    --token-brand: var(--token-brand-light);
    --token-on-brand: var(--token-on-brand-light);
    --token-brand-surface: var(--token-brand-surface-light);
    --token-danger: var(--token-danger-light);
    --token-success: var(--token-success-light);

    /* Fluid spacing tokens (viewport fallback, enhanced to container units on .page-shell) */
    --space-page-x: clamp(1rem, 4dvw, 3.5rem);
    --space-section-y: clamp(2.5rem, 4.5dvw, 4.5rem);
    --space-card: clamp(1rem, 2dvw, 1.5rem);
    --space-gap: clamp(1rem, 2dvw, 1.5rem);

    @media (prefers-color-scheme: dark) {
      --token-canvas: var(--token-canvas-dark);
      --token-surface: var(--token-surface-dark);
      --token-surface-muted: var(--token-surface-muted-dark);
      --token-ink: var(--token-ink-dark);
      --token-ink-muted: var(--token-ink-muted-dark);
      --token-line: var(--token-line-dark);
      --token-line-subtle: var(--token-line-subtle-dark);
      --token-band: var(--token-band-dark);
      --token-lang-bg: var(--token-lang-bg-dark);
      --token-beige: var(--token-beige-dark);
      --token-cream: var(--token-cream-dark);
      --token-footer: var(--token-footer-dark);
      --token-footer-ink: var(--token-footer-ink-dark);
      --token-brand: var(--token-brand-dark);
      --token-on-brand: var(--token-on-brand-dark);
      --token-brand-surface: var(--token-brand-surface-dark);
      --token-danger: var(--token-danger-dark);
      --token-success: var(--token-success-dark);
    }

    @supports (color: light-dark(white, black)) {
      --token-canvas: light-dark(var(--token-canvas-light), var(--token-canvas-dark));
      --token-surface: light-dark(var(--token-surface-light), var(--token-surface-dark));
      --token-surface-muted: light-dark(var(--token-surface-muted-light), var(--token-surface-muted-dark));
      --token-ink: light-dark(var(--token-ink-light), var(--token-ink-dark));
      --token-ink-muted: light-dark(var(--token-ink-muted-light), var(--token-ink-muted-dark));
      --token-line: light-dark(var(--token-line-light), var(--token-line-dark));
      --token-line-subtle: light-dark(var(--token-line-subtle-light), var(--token-line-subtle-dark));
      --token-band: light-dark(var(--token-band-light), var(--token-band-dark));
      --token-lang-bg: light-dark(var(--token-lang-bg-light), var(--token-lang-bg-dark));
      --token-beige: light-dark(var(--token-beige-light), var(--token-beige-dark));
      --token-cream: light-dark(var(--token-cream-light), var(--token-cream-dark));
      --token-footer: light-dark(var(--token-footer-light), var(--token-footer-dark));
      --token-footer-ink: light-dark(var(--token-footer-ink-light), var(--token-footer-ink-dark));
      --token-brand: light-dark(var(--token-brand-light), var(--token-brand-dark));
      --token-on-brand: light-dark(var(--token-on-brand-light), var(--token-on-brand-dark));
      --token-brand-surface: light-dark(var(--token-brand-surface-light), var(--token-brand-surface-dark));
      --token-danger: light-dark(var(--token-danger-light), var(--token-danger-dark));
      --token-success: light-dark(var(--token-success-light), var(--token-success-dark));
    }

    accent-color: var(--token-brand);
  }

  html {
    word-break: normal;
    overflow-wrap: break-word;
  }

  .page-shell {
    container-type: inline-size;
    container-name: page;
  }

  @supports (width: 1cqi) {
    .page-shell {
      --space-page-x: clamp(1rem, 4cqi, 3.5rem);
      --space-card: clamp(1rem, 2cqi, 1.5rem);
      --space-gap: clamp(1rem, 2cqi, 1.5rem);
    }
  }

  .fluid-wrap-balance {
    flex-wrap: wrap;
    flex-wrap: balance;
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

  /* Same-cascade fallback before subgrid so article card tracks align even on older engines */
  .entry-grid > .entry-row {
    grid-template-rows: auto auto auto 1fr auto;
    grid-template-rows: subgrid;
  }

  /* グローバルナビを含むヘッダーを下流タイムラインのタイル破棄・再ペイントから構造的に隔離 */
  .site-header {
    contain: layout style paint;
    will-change: transform;
    backface-visibility: hidden;
    overflow-anchor: none;
  }

  /* 画像の遅延デコードやエラー削除が親 subgrid のトラック計算へ波及しないよう封じ込める */
  .entry-cover {
    contain: layout paint;
  }

  /* ファーストビューより下のカードグリッドのみオフスクリーン描画を遅延し、実測高さを auto で記憶する */
  .entry-grid-deferred {
    content-visibility: auto;
    contain-intrinsic-width: auto none;
    contain-intrinsic-height: auto var(--grid-intrinsic-h, 420px);
  }

  @supports not (content-visibility: auto) {
    .entry-grid-deferred {
      contain: layout style paint;
    }
  }

  /* Guarantee hidden filtered cards leave the subgrid flow cleanly */
  .entry-row[hidden],
  .date-section[hidden] {
    display: none !important;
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

export function getTailwindCompiler(): Promise<TailwindCompiler> {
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
