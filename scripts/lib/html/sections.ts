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
              <a class="group -mx-2 block rounded-lg px-2 py-1.5 no-underline transition-colors hover:bg-surface-muted" href="${esc(safeHttpUrl(b.url))}" target="_blank" rel="noopener noreferrer" title="${esc(b.description)}">
                <span class="block text-xs font-semibold text-ink transition-colors group-hover:text-brand">${esc(b.name)} ↗</span>
                <p class="line-clamp-1 text-[11px] text-ink-muted">${esc(b.description)}</p>
              </a>
            </li>`
        )
        .join('\n');

      return `
        <div class="rounded-xl border border-line bg-surface p-3">
          <h3 class="mb-2 text-xs font-bold text-ink-muted">${bi(category, categoryEn)}</h3>
          <ul class="flex flex-col gap-1.5">
            ${linksHtml}
          </ul>
        </div>`;
    })
    .join('\n');

  return `
      <section class="border-b border-line pt-5 pb-5" id="benchmarks" aria-labelledby="benchmarks-heading" data-benchmarks-section>
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-bold text-ink" id="benchmarks-heading">${bi(`モデル比較ベンチマーク早見表 (${benchmarks.length}件)`, `AI Model Benchmarks Quick Reference (${benchmarks.length})`)}</h2>
          <details class="text-xs text-ink-muted">
            <summary class="cursor-pointer select-none font-medium text-brand hover:underline">${bi('おすすめのチェック手順', 'How to compare models')}</summary>
            <ol class="mt-2 list-inside list-decimal space-y-1 rounded-lg border border-line bg-surface p-3 text-ink-muted">
              <li>${bi('まず LMArena と Artificial Analysis で、候補モデルの「総合力・価格・速度」のバランスを把握する。', 'Start with LMArena and Artificial Analysis to compare quality, latency, and API pricing.')}</li>
              <li>${bi('コーディング用途なら BuildBench (旧 CursorBench) を確認し、実務での強さをチェックする。', 'For software engineering, check BuildBench (formerly CursorBench) for real-world coding strength.')}</li>
              <li>${bi('最終的には、候補を2〜3モデルに絞って自分の実務プロンプトで試す。', 'Narrow down to 2-3 finalists and test them on your own production prompts.')}</li>
            </ol>
          </details>
        </div>
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          ${categoryCardsHtml}
        </div>
      </section>`;
}

export function renderExcludedCategoriesNotice(excludedCategories: string[]): string {
  if (excludedCategories.length === 0) return '';
  const tagsHtml = excludedCategories
    .map(
      (tag) =>
        `<span class="rounded-md border border-line bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-ink-muted">${esc(tag)}</span>`
    )
    .join('\n          ');
  return `
      <details class="mt-3 rounded-lg border border-line bg-surface px-3.5 py-2 text-xs text-ink-muted" data-excluded-tags>
        <summary class="cursor-pointer select-none font-medium text-ink-muted transition-colors hover:text-ink">${bi(`除外設定：研究・企業PRなど（${excludedCategories.length}タグ）を非表示にしています（対象タグを見る）`, `Filtered out: ${excludedCategories.length} research/PR categories hidden (view tags)`)}</summary>
        <div class="mt-2.5 flex flex-wrap gap-1.5 border-t border-line pt-2.5">
          ${tagsHtml}
        </div>
      </details>`;
}
