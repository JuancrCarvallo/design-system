// Escaping for text that comes from canvases, registries and notes.
// Every value written into Markdown or HTML goes through one of these.

const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text for an HTML text node or a double-quoted attribute. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ENTITIES[c]);
}

/** Escapes text for an HTML attribute that sits inside a Markdown table cell. */
export function escapeHtmlInTable(value) {
  return escapeHtml(oneLine(value)).replace(/\|/g, '&#124;');
}

/** Collapses line breaks and control characters, so a value stays on one line. */
export function oneLine(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * Escapes text for inline Markdown (headings, table cells, list items, link text).
 * Raw HTML is turned into entities, and every character that could start emphasis,
 * code, a link, a table cell, strikethrough or math is backslash-escaped.
 */
export function mdText(value) {
  let s = oneLine(value);
  s = s
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]|~$]/g, '\\$&');
  // Characters that only matter at the start of a block (lists, headings, setext),
  // and a run of '#' at the end, which a heading would drop as its closing sequence.
  s = s
    .replace(/^([#+=-])/, '\\$1')
    .replace(/^(\d+)([.)])/, '$1\\$2')
    .replace(/(^|\s)(#+)$/, '$1\\$2');
  return s;
}

/** Percent-encodes characters that Markdown or a table cell would read as syntax. */
function encodeUnsafe(url) {
  return url.replace(/[\s()<>|[\]"'`$\\{}^]/g, (c) => {
    const hex = c.charCodeAt(0).toString(16).toUpperCase();
    return '%' + (hex.length < 2 ? '0' + hex : hex);
  });
}

/**
 * Returns a normalised http(s) URL that is safe as a Markdown link destination
 * or an HTML href, or null for anything else (javascript:, data:, relative, malformed).
 */
export function safeExternalUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return encodeUnsafe(url.href);
}

/** Encodes a relative POSIX path for use as a link, segment by segment. */
export function encodePath(relPath) {
  return String(relPath)
    .split('/')
    .map((seg) =>
      seg === '.' || seg === '..'
        ? seg
        : encodeURIComponent(seg).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()),
    )
    .join('/');
}

/** Lower-cases and strips accents, for search text that matches what the browser script does. */
export function fold(value) {
  return oneLine(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
