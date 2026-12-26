import type { BenchmarkLink } from '../types.ts';
import { bi, esc, safeHttpUrl } from './utils.ts';

const BENCHMARK_CATEGORY_EN: Record<string, string> = {
  '1. 実務コーディング': '1. Practical Coding',
  '2. 総合力・体感品質': '2. Overall Quality & Arena',
  '3. コスパ・速度 (API選定)': '3. Speed & Cost (API)',
  '4. 高度な推論・業務自動化': '4. Deep Reasoning & Agents',
};

export function renderBenchmarksSection(benchmarks: BenchmarkLink[]): string {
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
      const categoryEn = BENCHMARK_CATEGORY_EN[category] || category;
      const linksHtml = items
        .map(
          (b) => `
            <li>
              <a class="group block rounded-none py-1.5 no-underline transition-opacity hover:opacity-75" href="${esc(safeHttpUrl(b.url))}" target="_blank" rel="noopener noreferrer" title="${esc(b.description)}">
                <span class="block font-subhead text-sm font-bold leading-[1.45] text-ink underline-offset-2 group-hover:underline">${esc(b.name)} ↗</span>
                <p class="mt-0.5 line-clamp-1 font-sans text-xs leading-[1.5] text-ink-muted">${esc(b.description)}</p>
              </a>
            </li>`
        )
        .join('\n');

      return `
        <div class="rounded-none bg-surface p-[var(--space-card)]">
          <h3 class="mb-3 border-b border-line-subtle pb-1.5 font-subhead text-xs font-bold text-ink">${bi(category, categoryEn)}</h3>
          <ul class="flex flex-col gap-2">
            ${linksHtml}
          </ul>
        </div>`;
    })
    .join('\n');

  return `
      <section class="bg-beige py-[var(--space-section-y)]" id="benchmarks" aria-labelledby="benchmarks-heading" data-benchmarks-section>
        <div class="page-shell mx-auto w-full max-w-[88rem] px-[var(--space-page-x)]">
          <div class="mb-6 flex flex-wrap items-baseline justify-between gap-3">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span class="font-display text-[clamp(1.0625rem,1rem+0.4dvw,1.25rem)] font-extrabold leading-none uppercase text-ink" aria-hidden="true">RECOMMEND</span>
              <h2 class="font-heading text-[clamp(1.25rem,1.1rem+0.6dvw,1.5rem)] font-extrabold leading-[1.5] text-ink" id="benchmarks-heading">${bi(`モデル比較ベンチマーク早見表 (${benchmarks.length}件)`, `AI Model Benchmarks Quick Reference (${benchmarks.length})`)}</h2>
            </div>
            <details class="font-sans text-xs text-ink-muted">
              <summary class="cursor-pointer select-none font-subhead font-bold text-ink underline-offset-2 hover:underline">${bi('おすすめのチェック手順', 'How to compare models')}</summary>
              <ol class="mt-3 list-inside list-decimal space-y-1.5 rounded-none bg-surface p-4 leading-[1.5] text-ink">
                <li>${bi('まず LMArena と Artificial Analysis で、候補モデルの「総合力・価格・速度」のバランスを把握する。', 'Start with LMArena and Artificial Analysis to compare quality, latency, and API pricing.')}</li>
                <li>${bi('コーディング用途なら BuildBench (旧 CursorBench) を確認し、実務での強さをチェックする。', 'For software engineering, check BuildBench (formerly CursorBench) for real-world coding strength.')}</li>
                <li>${bi('最終的には、候補を2〜3モデルに絞って自分の実務プロンプトで試す。', 'Narrow down to 2-3 finalists and test them on your own production prompts.')}</li>
              </ol>
            </details>
          </div>
          <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-[var(--space-gap)]">
            ${categoryCardsHtml}
          </div>
        </div>
      </section>`;
}

export function renderExcludedCategoriesNotice(excludedCategories: string[]): string {
  if (excludedCategories.length === 0) return '';
  const tagsHtml = excludedCategories
    .map(
      (tag) =>
        `<span class="rounded-none bg-surface px-2 py-0.5 font-display text-xs font-semibold text-ink-muted">${esc(tag)}</span>`
    )
    .join('\n          ');
  return `
      <details class="mt-4 rounded-none border border-line-subtle bg-surface-muted px-4 py-3 font-sans text-xs text-ink-muted" data-excluded-tags>
        <summary class="cursor-pointer select-none font-sans text-ink transition-opacity hover:opacity-75">${bi(`除外設定：研究・企業PRなど（${excludedCategories.length}タグ）を非表示にしています（対象タグを見る）`, `Filtered out: ${excludedCategories.length} research/PR categories hidden (view tags)`)}</summary>
        <div class="fluid-wrap-balance mt-3 flex gap-1.5 border-t border-line-subtle pt-3">
          ${tagsHtml}
        </div>
      </details>`;
}
