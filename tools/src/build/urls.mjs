// Path and URL helpers for the build: safe canvas paths, artboard names,
// /_blob/ references and links between artboards.

import { posix } from 'node:path';

export const DC_EXT = '.dc.html';

/** A neutral grey image used where a /_blob/ image was not downloaded. No quotes, spaces or
 * parentheses, so it is safe inside HTML attributes, JS strings and unquoted CSS url(). */
export const PLACEHOLDER_IMAGE =
  'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2264%22%20height%3D%2264%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20fill%3D%22%23e4e4e7%22%2F%3E%3C%2Fsvg%3E';

export const BLOB_RE = /\/_blob\/([A-Za-z0-9_-]+)/g;

/**
 * A canvas path names a file only when it is relative, uses `/` separators and never
 * contains `..`, `\` or a leading `/`.
 */
export function isSafeRelPath(p) {
  if (typeof p !== 'string' || p === '') return false;
  if (p.includes('..') || p.includes('\\') || p.startsWith('/') || p.includes('\0')) return false;
  return p.split('/').every((seg) => seg !== '' && seg !== '.');
}

/** `orders/Detail.dc.html` -> `orders-Detail` */
export function artboardName(path) {
  const base = path.endsWith(DC_EXT) ? path.slice(0, -DC_EXT.length) : path;
  return base.split('/').join('-');
}

/** href for a built page, relative to the design folder (all pages sit at its root). */
export function pageHref(htmlFile) {
  return encodeURIComponent(htmlFile.slice(0, -'.html'.length)) + '.html';
}

export function splitUrl(u) {
  const i = u.search(/[?#]/);
  return i === -1 ? { path: u, suffix: '' } : { path: u.slice(0, i), suffix: u.slice(i) };
}

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/** True for a URL that points at a file inside the canvas (relative or canvas-root `/x`). */
export function isLocalUrl(u) {
  if (typeof u !== 'string') return false;
  const t = u.trim();
  if (!t || t.startsWith('#') || t.startsWith('?') || t.startsWith('//')) return false;
  if (SCHEME_RE.test(t) || t.includes('{{')) return false;
  if (t.startsWith('/_blob/')) return false;
  return true;
}

/**
 * Re-expresses a local URL written in a file at `fromDir` (canvas-relative folder, '' for the
 * root) relative to the canvas root, where every built page lives. Returns null when the URL
 * leaves the canvas.
 */
export function rebaseUrl(u, fromDir) {
  if (!isLocalUrl(u)) return u;
  const { path, suffix } = splitUrl(u.trim());
  if (path === '') return u;
  let target;
  if (path.startsWith('/')) target = posix.normalize(path.slice(1));
  else target = posix.normalize(posix.join(fromDir || '.', path));
  if (target === '..' || target.startsWith('../') || target.startsWith('/')) return null;
  if (target === '.') target = '';
  return target + suffix;
}

/**
 * Resolves a link to an artboard (`Cart.dc.html`, `/sub/Cart.dc.html`, `../Cart.dc.html`) written
 * in the file `fromPath`. Only maps onto known artboards; nothing is read from disk.
 * @returns {null | { target: string, href: string, known: boolean }}
 */
export function resolveDcLink(href, fromPath, pages) {
  if (typeof href !== 'string' || SCHEME_RE.test(href) || href.startsWith('//')) return null;
  const { path, suffix } = splitUrl(href.trim());
  if (!path.endsWith(DC_EXT)) return null;
  let target;
  if (path.startsWith('/')) target = posix.normalize(path.slice(1));
  else target = posix.normalize(posix.join(posix.dirname(fromPath), path));
  if (target.startsWith('../') || target === '..' || target.startsWith('/')) {
    return { target, href: '#', known: false };
  }
  const html = pages.get(target);
  if (html) return { target, href: pageHref(html) + suffix, known: true };
  return { target, href: pageHref(artboardName(target) + '.html') + suffix, known: false };
}

/** Replaces every /_blob/<id> in `text`. `toUrl(id)` returns the replacement URL. */
export function rewriteBlobs(text, toUrl) {
  if (typeof text !== 'string' || !text.includes('/_blob/')) return text;
  return text.replace(BLOB_RE, (_, id) => toUrl(id));
}

/** Every /_blob/ id referenced in `text`. */
export function blobIds(text) {
  const ids = [];
  if (typeof text !== 'string') return ids;
  for (const m of text.matchAll(BLOB_RE)) ids.push(m[1]);
  return ids;
}

// A link candidate is a run of [A-Za-z0-9_\-./] ending in `<word char or ->.dc.html`; it takes the
// whole run up to the run's last such ending (what /[\w\-./]*[\w-]\.dc\.html/g matches). Scanned
// in linear time: that regex is quadratic on long runs of word characters (hashes, base64url).
const isLinkChar = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45 || c === 46 || c === 47;
const isWordOrDash = (c) => isLinkChar(c) && c !== 46 && c !== 47;

/** Every artboard-link candidate in `src`, as [start, end) offsets, in order. */
export function scriptLinkSpans(src) {
  const spans = [];
  let pos = 0;
  for (let k = src.indexOf(DC_EXT, pos); k !== -1; k = src.indexOf(DC_EXT, pos)) {
    let start = k;
    while (start > pos && isLinkChar(src.charCodeAt(start - 1))) start--;
    let end = k + DC_EXT.length;
    while (end < src.length && isLinkChar(src.charCodeAt(end))) end++;
    // the last `.dc.html` in the run that follows a word character or `-`
    for (let j = src.lastIndexOf(DC_EXT, end - DC_EXT.length); ; j = src.lastIndexOf(DC_EXT, j - 1)) {
      if (j > start && isWordOrDash(src.charCodeAt(j - 1))) {
        spans.push([start, j + DC_EXT.length]);
        break;
      }
      if (j <= k) break;
    }
    pos = end;
  }
  return spans;
}

/**
 * Rewrites artboard links inside a canvas script's string literals (e.g. hrefs a logic class
 * returns from renderVals) when they name a known artboard. Unknown ones are left for the
 * browser runtime, which rewrites any href it renders.
 */
export function rewriteScriptLinks(src, fromPath, pages) {
  if (!src.includes(DC_EXT)) return src;
  let out = '';
  let copied = 0;
  for (const [start, end] of scriptLinkSpans(src)) {
    const m = src.slice(start, end);
    const r = resolveDcLink(m, fromPath, pages);
    out += src.slice(copied, start) + (r && r.known ? r.href : m);
    copied = end;
  }
  return out + src.slice(copied);
}
