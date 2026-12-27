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

export const CARD_IMAGE_WIDTHS = [480, 800, 1200] as const;
export const CARD_IMAGE_DEFAULT_WIDTH = 800;
// グリッド minmax(min(100%, 20rem), 1fr) + max-w-[88rem] に合わせた表示幅ヒント
export const CARD_IMAGE_SIZES =
  '(max-width: 44rem) calc(100vw - 4rem), (max-width: 67rem) calc(50vw - 4rem), 24rem';

const WP_IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif)$/i;

/**
 * URL パラメータのみでリサイズできる主要 CDN の画像 URL を指定幅へ書き換える。
 * 非対応・署名付き CDN や非画像（.mp4 等）は null を返し、元 URL を維持する。
 */
export function resizeCdnImageUrl(rawUrl: string, targetWidth: number): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;

  const host = u.hostname.toLowerCase();
  const wTarget = Math.max(1, Math.round(targetWidth));

  // 1. assets.claude.com (Anthropic / Sanity/imgix)
  if (host === 'assets.claude.com') {
    const rawW = u.searchParams.get('w');
    const rawH = u.searchParams.get('h');
    const origW = rawW ? Number.parseInt(rawW, 10) : NaN;
    const origH = rawH ? Number.parseInt(rawH, 10) : NaN;
    const hasOrigW = Number.isFinite(origW) && origW > 0;
    const hasOrigH = Number.isFinite(origH) && origH > 0;
    const nextW = hasOrigW ? Math.min(wTarget, origW) : wTarget;

    if (hasOrigW && hasOrigH) {
      const fit = u.searchParams.get('fit');
      const nextH =
        fit === 'crop'
          ? Math.round((nextW * 9) / 16)
          : Math.round((origH * nextW) / origW);
      u.searchParams.set('w', String(nextW));
      u.searchParams.set('h', String(nextH));
    } else if (rawW !== null) {
      u.searchParams.set('w', String(nextW));
    } else {
      u.searchParams.set('w', String(nextW));
      u.searchParams.set('fit', 'max');
    }
    return u.toString();
  }

  // 2. images.ctfassets.net (OpenAI / Contentful Images API)
  if (host === 'images.ctfassets.net') {
    const rawW = u.searchParams.get('w');
    const rawH = u.searchParams.get('h');
    const origW = rawW ? Number.parseInt(rawW, 10) : NaN;
    const origH = rawH ? Number.parseInt(rawH, 10) : NaN;
    const hasOrigW = Number.isFinite(origW) && origW > 0;
    const hasOrigH = Number.isFinite(origH) && origH > 0;
    const nextW = hasOrigW ? Math.min(wTarget, origW) : wTarget;
    u.searchParams.set('w', String(nextW));
    if (hasOrigW && hasOrigH) {
      u.searchParams.set('h', String(Math.round((origH * nextW) / origW)));
    }
    return u.toString();
  }

  // 3. media.x.ai (xAI / Cloudflare Image Resizing: /cdn-cgi/image/<opts>/<rest> のみ対象)
  if (host === 'media.x.ai') {
    const match = /^(\/cdn-cgi\/image\/)([^/]+)(\/.+)$/.exec(u.pathname);
    if (!match) return null;
    const [, prefix, optsStr, rest] = match;
    const opts = optsStr.split(',').filter(Boolean);
    const widthIdx = opts.findIndex((o) => /^width=\d+$/i.test(o));
    if (widthIdx >= 0) {
      opts[widthIdx] = `width=${wTarget}`;
    } else {
      opts.unshift(`width=${wTarget}`);
    }
    u.pathname = `${prefix}${opts.join(',')}${rest}`;
    return u.toString();
  }

  // 4. about.fb.com / engineering.fb.com (Meta / WordPress VIP Photon)
  if (host === 'about.fb.com' || host === 'engineering.fb.com') {
    if (!u.pathname.includes('/wp-content/uploads/')) return null;
    if (!WP_IMAGE_EXT_RE.test(u.pathname)) return null;
    const fitParam = u.searchParams.get('fit');
    if (fitParam) {
      const fitMatch = /^(\d+)\s*,\s*(\d+)$/.exec(fitParam.trim());
      if (fitMatch) {
        const origW = Number.parseInt(fitMatch[1], 10);
        const origH = Number.parseInt(fitMatch[2], 10);
        if (origW > 0 && origH > 0) {
          const nextW = Math.min(wTarget, origW);
          const nextH = Math.round((origH * nextW) / origW);
          u.searchParams.set('fit', `${nextW},${nextH}`);
          return u.toString();
        }
      }
    }
    const rawW = u.searchParams.get('w');
    const origW = rawW ? Number.parseInt(rawW, 10) : NaN;
    const nextW = Number.isFinite(origW) && origW > 0 ? Math.min(wTarget, origW) : wTarget;
    u.searchParams.set('w', String(nextW));
    return u.toString();
  }

  // 5. lh3.googleusercontent.com (Google 画像 CDN: 末尾 =w...-h... を 16:9 へ置換)
  if (host === 'lh3.googleusercontent.com') {
    const whMatch = /=w\d+-h\d+([^/]*)$/.exec(u.pathname);
    if (whMatch) {
      const nextH = Math.round((wTarget * 9) / 16);
      u.pathname = u.pathname.replace(/=w\d+-h\d+([^/]*)$/, `=w${wTarget}-h${nextH}${whMatch[1]}`);
      return u.toString();
    }
    if (/=w\d+([^/]*)$/.test(u.pathname)) {
      u.pathname = u.pathname.replace(/=w\d+([^/]*)$/, `=w${wTarget}$1`);
      return u.toString();
    }
    return null;
  }

  return null;
}

export interface ResponsiveImageAttrs {
  src: string;
  srcset?: string;
  sizes?: string;
}

/**
 * カード表示用の `<img>` 属性（src / srcset / sizes）を組み立てる。
 * リサイズ対応 CDN の場合のみ `srcset` / `sizes` を付与する。
 */
export function buildResponsiveCardImageAttrs(rawUrl: string): ResponsiveImageAttrs {
  const defaultUrl = resizeCdnImageUrl(rawUrl, CARD_IMAGE_DEFAULT_WIDTH);
  if (!defaultUrl) return { src: rawUrl };

  const seenUrls = new Set<string>();
  const candidates: string[] = [];
  for (const w of CARD_IMAGE_WIDTHS) {
    const resized = resizeCdnImageUrl(rawUrl, w);
    if (!resized || seenUrls.has(resized)) continue;
    seenUrls.add(resized);
    candidates.push(`${resized} ${w}w`);
  }

  if (candidates.length === 0) return { src: defaultUrl };
  return {
    src: defaultUrl,
    srcset: candidates.join(', '),
    sizes: CARD_IMAGE_SIZES,
  };
}
