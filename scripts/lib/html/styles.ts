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
  --font-serif: "Yu Mincho", "YuMincho", "游明朝", "Hiragino Mincho ProN", "Shippori Mincho", "Noto Serif JP", serif;
  --font-display: "Gill Sans Nova", "Gill Sans", "Gill Sans MT", "Avenir Next", "Helvetica Neue", sans-serif;
  --font-sans: var(--font-serif);
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;

  --color-canvas: var(--token-canvas);
  --color-surface: var(--token-surface);
  --color-surface-muted: var(--token-surface-muted);
  --color-ink: var(--token-ink);
  --color-ink-muted: var(--token-ink-muted);
  --color-line: var(--token-line);
  --color-line-subtle: var(--token-line-subtle);
  --color-brand: var(--token-brand);
  --color-on-brand: var(--token-on-brand);
  --color-brand-surface: var(--token-brand-surface);
  --color-danger: var(--token-danger);
}

@layer base {
  :root {
    color-scheme: light dark;

    /* BAKE INC. palette — Paper Cream / Pure Black / Charcoal / Semantic Danger */
    --token-canvas-light: #f0f0e9;
    --token-canvas-dark: #141412;
    --token-surface-light: #ffffff;
    --token-surface-dark: #1c1c19;
    --token-surface-muted-light: #e7e7de;
    --token-surface-muted-dark: #262622;
    --token-ink-light: #000000;
    --token-ink-dark: #f0f0e9;
    --token-ink-muted-light: #424242;
    --token-ink-muted-dark: #b8b8ae;
    --token-line-light: #000000;
    --token-line-dark: #5c5c53;
    --token-line-subtle-light: #c8c8bc;
    --token-line-subtle-dark: #383832;
    --token-brand-light: #000000;
    --token-brand-dark: #f0f0e9;
    --token-on-brand-light: #ffffff;
    --token-on-brand-dark: #141412;
    --token-brand-surface-light: #e4e4da;
    --token-brand-surface-dark: #2c2c27;
    --token-danger-light: #a83232;
    --token-danger-dark: #e06c6c;

    --token-canvas: var(--token-canvas-light);
    --token-surface: var(--token-surface-light);
    --token-surface-muted: var(--token-surface-muted-light);
    --token-ink: var(--token-ink-light);
    --token-ink-muted: var(--token-ink-muted-light);
    --token-line: var(--token-line-light);
    --token-line-subtle: var(--token-line-subtle-light);
    --token-brand: var(--token-brand-light);
    --token-on-brand: var(--token-on-brand-light);
    --token-brand-surface: var(--token-brand-surface-light);
    --token-danger: var(--token-danger-light);

    /* Fluid spacing tokens (viewport fallback, enhanced to container units on .page-shell) */
    --space-page-x: clamp(1.25rem, 4dvw, 4rem);
    --space-section-y: clamp(2.5rem, 5dvw, 5rem);
    --space-card: clamp(1.25rem, 2.5dvw, 1.75rem);
    --space-gap: clamp(1rem, 2.2dvw, 1.75rem);

    @media (prefers-color-scheme: dark) {
      --token-canvas: var(--token-canvas-dark);
      --token-surface: var(--token-surface-dark);
      --token-surface-muted: var(--token-surface-muted-dark);
      --token-ink: var(--token-ink-dark);
      --token-ink-muted: var(--token-ink-muted-dark);
      --token-line: var(--token-line-dark);
      --token-line-subtle: var(--token-line-subtle-dark);
      --token-brand: var(--token-brand-dark);
      --token-on-brand: var(--token-on-brand-dark);
      --token-brand-surface: var(--token-brand-surface-dark);
      --token-danger: var(--token-danger-dark);
    }

    @supports (color: light-dark(white, black)) {
      --token-canvas: light-dark(var(--token-canvas-light), var(--token-canvas-dark));
      --token-surface: light-dark(var(--token-surface-light), var(--token-surface-dark));
      --token-surface-muted: light-dark(var(--token-surface-muted-light), var(--token-surface-muted-dark));
      --token-ink: light-dark(var(--token-ink-light), var(--token-ink-dark));
      --token-ink-muted: light-dark(var(--token-ink-muted-light), var(--token-ink-muted-dark));
      --token-line: light-dark(var(--token-line-light), var(--token-line-dark));
      --token-line-subtle: light-dark(var(--token-line-subtle-light), var(--token-line-subtle-dark));
      --token-brand: light-dark(var(--token-brand-light), var(--token-brand-dark));
      --token-on-brand: light-dark(var(--token-on-brand-light), var(--token-on-brand-dark));
      --token-brand-surface: light-dark(var(--token-brand-surface-light), var(--token-brand-surface-dark));
      --token-danger: light-dark(var(--token-danger-light), var(--token-danger-dark));
    }

    accent-color: var(--token-brand);
  }

  html {
    font-feature-settings: "palt";
    word-break: normal;
    overflow-wrap: break-word;
    line-break: strict;
  }

  .page-shell {
    container-type: inline-size;
    container-name: page;
  }

  @supports (width: 1cqi) {
    .page-shell {
      --space-page-x: clamp(1.25rem, 4.5cqi, 4rem);
      --space-card: clamp(1.25rem, 2.5cqi, 1.75rem);
      --space-gap: clamp(1rem, 2.2cqi, 1.75rem);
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
