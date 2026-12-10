// Matches XML 1.0 illegal control characters (everything in U+0000..U+001F except TAB/LF/CR, plus DEL and C1 controls U+007F..U+009F)
// eslint-disable-next-line no-control-regex
export const INVALID_CONTROL_CHARS_RE = /[\x00-\x08\x0B-\x0C\x0E-\x1F\x7F-\x9F]/g;

/**
 * Remove XML-illegal control characters, BOM, and lone UTF-16 surrogates,
 * then collapse whitespace into single spaces.
 */
export function sanitizePlainText(input: unknown): string {
  if (input === null || input === undefined) return '';
  let str = String(input);
  if (typeof str.toWellFormed === 'function') {
    str = str.toWellFormed();
  }
  return str
    .replace(/\uFEFF/g, '')
    .replace(INVALID_CONTROL_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Escape plain text so it renders verbatim when parsed as HTML
 * (used for RSS `<description>`, Atom `<title type="html">` / `<summary type="html">`, and HTML snippets).
 */
export function escapeHtmlText(input: unknown): string {
  return sanitizePlainText(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Escape text for XML attributes (`"`, `'`, `&`, `<`, `>`).
 */
export function escapeXmlAttr(input: unknown): string {
  return sanitizePlainText(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
