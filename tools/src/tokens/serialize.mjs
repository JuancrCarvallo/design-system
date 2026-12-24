// Deterministic JSON output for token files: fixed key order ($type first,
// then $value, $description, $deprecated, $extensions), children sorted with a
// stable, human-friendly order, and short arrays of numbers kept on one line.

import { materialize } from './model.mjs';

export const PLUGIN_KEY = 'design-system-plugin';

const TSHIRT = /^(?:(\d+)(?=x[sl]$)|)(x*)(s|sm|small|m|md|medium|base|l|lg|large)$/;

function tshirtRank(seg) {
  const m = TSHIRT.exec(seg);
  if (!m) return null;
  const letter = /^(s|sm|small)$/.test(m[3]) ? -1 : /^(l|lg|large)$/.test(m[3]) ? 1 : 0;
  if (letter === 0 && m[2].length > 0) return null;
  const count = m[1] ? Number(m[1]) : m[2].length;
  return letter * (1 + count);
}

const isNum = (s) => /^-?\d+([._]\d+)?$/.test(s);

/** Total order for sibling names. */
export function compareSegments(a, b) {
  const cls = (s) => (s === '$root' ? 0 : isNum(s) ? 1 : tshirtRank(s) !== null ? 2 : 3);
  const ca = cls(a);
  const cb = cls(b);
  if (ca !== cb) return ca - cb;
  if (ca === 1) {
    const d = parseFloat(a.replace('_', '.')) - parseFloat(b.replace('_', '.'));
    if (d !== 0) return d;
  }
  if (ca === 2) {
    const d = tshirtRank(a) - tshirtRank(b);
    if (d !== 0) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function comparePaths(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const c = compareSegments(a[i], b[i]);
    if (c !== 0) return c;
  }
  return a.length - b.length;
}

function provenance(p) {
  const out = new Map();
  for (const k of ['source', 'cssVar', 'scssVar', 'scssMapKey', 'tailwind', 'tailwindTheme', 'themePath']) if (p && p[k] !== undefined) out.set(k, p[k]);
  return out;
}

function tokenNode(t, withType) {
  const m = new Map();
  if (withType) m.set('$type', t.type);
  m.set('$value', materialize(t.value));
  if (t.description) m.set('$description', t.description);
  if (t.deprecated !== undefined && t.deprecated !== false) m.set('$deprecated', t.deprecated);
  const ext = new Map();
  if (t.extensions) for (const [k, v] of Object.entries(t.extensions)) if (k !== PLUGIN_KEY) ext.set(k, v);
  if (t.provenance) ext.set(PLUGIN_KEY, provenance(t.provenance));
  const sorted = new Map([...ext.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  if (sorted.size > 0) m.set('$extensions', sorted);
  return m;
}

/**
 * Builds the document tree for a list of tokens. Top-level groups whose
 * tokens all share one type carry `$type` once; otherwise each token does.
 */
export function buildDocument(tokens) {
  const sorted = [...tokens].sort((a, b) => comparePaths(a.path, b.path));
  const byTop = new Map();
  for (const t of sorted) {
    const top = t.path[0];
    if (!byTop.has(top)) byTop.set(top, []);
    byTop.get(top).push(t);
  }
  const doc = new Map();
  for (const [top, list] of byTop) {
    const types = new Set(list.map((t) => t.type));
    const groupType = types.size === 1 && list.every((t) => t.path.length > 1) ? [...types][0] : null;
    if (list.length === 1 && list[0].path.length === 1) {
      doc.set(top, tokenNode(list[0], true));
      continue;
    }
    const group = new Map();
    if (groupType) group.set('$type', groupType);
    for (const t of list) {
      let node = group;
      for (const seg of t.path.slice(1, -1)) {
        if (!node.has(seg)) node.set(seg, new Map());
        node = node.get(seg);
      }
      node.set(t.path[t.path.length - 1], tokenNode(t, !groupType));
    }
    doc.set(top, group);
  }
  return doc;
}

function isPrimitive(v) {
  return v === null || typeof v !== 'object';
}

/** JSON.stringify with Map support, 2-space indent, inline primitive arrays. */
export function stringify(value, indent = '') {
  const next = `${indent}  `;
  if (value instanceof Map) {
    if (value.size === 0) return '{}';
    const lines = [...value.entries()].map(([k, v]) => `${next}${JSON.stringify(k)}: ${stringify(v, next)}`);
    return `{\n${lines.join(',\n')}\n${indent}}`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every(isPrimitive)) return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
    return `[\n${value.map((v) => `${next}${stringify(v, next)}`).join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') return stringify(new Map(Object.entries(value)), indent);
  return JSON.stringify(value);
}

export function toJson(value) {
  return `${stringify(value)}\n`;
}

/** The resolver document combining the token files. */
export function buildResolver({ themes, defaultTheme }) {
  const doc = new Map();
  doc.set('version', '2025.10');
  doc.set('sets', new Map([['base', new Map([['sources', [{ $ref: 'primitives.tokens.json' }, { $ref: 'semantic.tokens.json' }]]])]]));
  const order = [{ $ref: '#/sets/base' }];
  if (themes.length > 0) {
    const contexts = new Map();
    for (const name of themes) contexts.set(name, [{ $ref: `themes/${name}.tokens.json` }]);
    doc.set('modifiers', new Map([['theme', new Map([['contexts', contexts], ['default', defaultTheme]])]]));
    order.push({ $ref: '#/modifiers/theme' });
  }
  doc.set('resolutionOrder', order);
  return doc;
}
