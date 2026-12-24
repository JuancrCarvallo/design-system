// Template expressions for the browser runtime: {{holes}}, dotted lookups and literals.
// Pure functions, no DOM, so they are unit-tested in Node.

const HOLE_RE = /\{\{([\s\S]*?)\}\}/g;
const PATH_RE = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)*$/;
const NUM_RE = /^-?\d+(?:\.\d+)?$/;
const cache = new Map();

/**
 * Splits a string into literal parts and holes.
 * @returns {null | { parts: Array<string | { e: string }>, whole: string | null }}
 *   `whole` is the expression when the (trimmed) string is exactly one hole.
 */
export function parseHoles(str) {
  if (typeof str !== 'string' || str.indexOf('{{') === -1) return null;
  if (cache.has(str)) return cache.get(str);
  const parts = [];
  let last = 0;
  let holes = 0;
  HOLE_RE.lastIndex = 0;
  let m;
  while ((m = HOLE_RE.exec(str))) {
    if (m.index > last) parts.push(str.slice(last, m.index));
    parts.push({ e: m[1].trim() });
    holes++;
    last = HOLE_RE.lastIndex;
  }
  if (last < str.length) parts.push(str.slice(last));
  let result = null;
  if (holes) {
    const onlyHole = holes === 1 && parts.every((p) => typeof p !== 'string' || p.trim() === '');
    result = { parts, whole: onlyHole ? parts.find((p) => typeof p !== 'string').e : null };
  }
  cache.set(str, result);
  return result;
}

/** Root scope of one component render. */
export function makeScope(vals, props, state) {
  return { vars: null, parent: null, vals, props, state };
}

/** Scope for one iteration of <sc-for>. */
export function childScope(scope, vars) {
  return { vars, parent: scope, vals: scope.vals, props: scope.props, state: scope.state };
}

function lookupName(scope, name) {
  for (let s = scope; s; s = s.parent) {
    if (s.vars && Object.prototype.hasOwnProperty.call(s.vars, name)) return s.vars[name];
  }
  const v = scope.vals;
  if (v != null && typeof v === 'object' && name in v) return v[name];
  const p = scope.props;
  if (p != null && typeof p === 'object' && Object.prototype.hasOwnProperty.call(p, name)) return p[name];
  if (name === 'props') return p;
  if (name === 'state') return scope.state;
  return undefined;
}

/** Evaluates one hole: a literal or a dotted lookup. Anything else is undefined, as in the editor. */
export function evalExpr(expr, scope) {
  switch (expr) {
    case 'true': return true;
    case 'false': return false;
    case 'null': return null;
    case '':
    case 'undefined': return undefined;
  }
  if (NUM_RE.test(expr)) return Number(expr);
  const q = expr[0];
  if ((q === "'" || q === '"') && expr.length >= 2 && expr[expr.length - 1] === q) return expr.slice(1, -1);
  if (!PATH_RE.test(expr)) return undefined;
  const segs = expr.split('.');
  let v = lookupName(scope, segs[0]);
  for (let i = 1; i < segs.length; i++) {
    if (v == null) return undefined;
    v = v[segs[i]];
  }
  return v;
}

/** What a hole shows as text: nothing for null, undefined, booleans, objects and functions. */
export function toText(v) {
  if (v == null || typeof v === 'boolean' || typeof v === 'function') return '';
  if (Array.isArray(v)) return v.map(toText).join('');
  if (typeof v === 'object') return '';
  return String(v);
}

function toAttrText(v) {
  if (v == null || typeof v === 'function') return '';
  if (Array.isArray(v)) return v.map(toAttrText).join(' ');
  if (typeof v === 'object') return '';
  return String(v);
}

export function interpolateText(ph, scope) {
  let s = '';
  for (const p of ph.parts) s += typeof p === 'string' ? p : toText(evalExpr(p.e, scope));
  return s;
}

/**
 * Value of an attribute: `x="{{ path }}"` gives the raw value, `x="a {{p}} b"` an interpolated
 * string, and a literal stays a string.
 */
export function attrValue(raw, scope) {
  const ph = parseHoles(raw);
  if (!ph) return raw;
  if (ph.whole !== null) return evalExpr(ph.whole, scope);
  let s = '';
  for (const p of ph.parts) s += typeof p === 'string' ? p : toAttrText(evalExpr(p.e, scope));
  return s;
}

export function kebabToCamel(s) {
  return s.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
}

const TEXT_INPUTS = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number', 'date', 'month',
  'week', 'time', 'datetime-local', 'datetime', 'color', 'range']);
const RENAMED = { doubleclick: 'dblclick', focus: 'focusin', blur: 'focusout' };

/**
 * DOM event type for a React-style handler attribute (onClick, onChange, onKeyDown…).
 * onChange on text fields fires on every keystroke, as in React; onFocus and onBlur bubble.
 */
export function eventType(attr, tag, inputType) {
  let n = attr.slice(2);
  if (n.length > 7 && n.endsWith('Capture')) n = n.slice(0, -7);
  const lower = n.toLowerCase();
  if (lower === 'change') {
    const t = String(inputType || '').toLowerCase();
    if (tag === 'textarea' || (tag === 'input' && TEXT_INPUTS.has(t))) return 'input';
    return 'change';
  }
  return RENAMED[lower] || lower;
}

/** <sc-for> list: arrays as they are, other iterables copied, a number n gives 0..n-1. */
export function toList(v) {
  if (Array.isArray(v)) return v;
  if (v == null || typeof v === 'string' || typeof v === 'boolean') return [];
  if (typeof v === 'number') return v > 0 && v < 1e5 ? Array.from({ length: Math.floor(v) }, (_, i) => i) : [];
  if (typeof v[Symbol.iterator] === 'function') return Array.from(v);
  return [];
}

/**
 * Resolves a link to an artboard written in the component at `fromPath`, against the page map
 * (`{ "<path>.dc.html": "<Name>.html" }`). Other URLs come back unchanged.
 */
export function resolveDcHref(href, fromPath, pages) {
  if (typeof href !== 'string' || href.indexOf('.dc.html') === -1) return href;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.slice(0, 2) === '//') return href;
  const i = href.search(/[?#]/);
  const p = i === -1 ? href : href.slice(0, i);
  const suffix = i === -1 ? '' : href.slice(i);
  if (!/\.dc\.html$/.test(p)) return href;
  const out = p[0] === '/' ? [] : String(fromPath || '').split('/').slice(0, -1);
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!out.length) return '#';
      out.pop();
    } else out.push(seg);
  }
  const target = out.join('/');
  const file = (pages && pages[target]) || target.slice(0, -'.dc.html'.length).split('/').join('-') + '.html';
  return encodeURIComponent(file.slice(0, -'.html'.length)) + '.html' + suffix;
}
