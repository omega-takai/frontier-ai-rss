export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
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
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function formatJapaneseDateWithWeekday(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const w = WEEKDAYS_JA[utcDate.getUTCDay()];
  return `${y}年${m}月${d}日 (${w})`;
}

export function formatEnglishDateWithWeekday(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const w = WEEKDAYS_EN[utcDate.getUTCDay()];
  const mon = MONTHS_EN[m - 1] || String(m);
  return `${mon} ${d}, ${y} (${w})`;
}

export function safeHttpUrl(url: unknown, fallback = '#'): string {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return fallback;
}

export function esc(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 日英バイリンガル表示用のインラインスパンを生成する（CSS `:root[data-feed-lang]` でゼロFOUC切替）。
 */
export function bi(ja: string, en: string): string {
  return `<span data-lang-text="ja">${esc(ja)}</span><span data-lang-text="en" lang="en">${esc(en)}</span>`;
}

export interface CategoryColorPair {
  bg: string;
  fg: string;
}

const BRUTUS_LAB_CATEGORY_COLORS: Record<string, CategoryColorPair> = {
  openai: { bg: '#00c6ac', fg: '#101010' },    // Turquoise
  anthropic: { bg: '#b87333', fg: '#101010' }, // Copper
  google: { bg: '#275ba1', fg: '#ffffff' },    // Deep Navy
  xai: { bg: '#191919', fg: '#ffffff' },       // Charcoal
  amazon: { bg: '#ab9a86', fg: '#101010' },    // Magazine Beige
  meta: { bg: '#5fb7ff', fg: '#101010' },      // Sky Blue
  mistral: { bg: '#e63946', fg: '#ffffff' },   // Tomato Red
};

const BRUTUS_FALLBACK_CATEGORY_COLOR: CategoryColorPair = {
  bg: '#577590', // Slate Blue
  fg: '#ffffff',
};

/**
 * BRUTUS の特集カテゴリカラーパレットをラボ ID に割り当てる。
 */
export function getBrutusLabCategoryColor(labId: string): CategoryColorPair {
  return BRUTUS_LAB_CATEGORY_COLORS[labId] || BRUTUS_FALLBACK_CATEGORY_COLOR;
}
