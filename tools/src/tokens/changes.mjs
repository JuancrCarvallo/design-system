// Compares a new extraction with the token files already in --out: what was
// added, removed or changed. A token the code no longer has is kept for one
// sync with $deprecated, then removed. Unknown $extensions keys written by
// other tools are preserved.

import fs from 'node:fs';
import path from 'node:path';
import { alias, isAlias, materialize } from './model.mjs';
import { PLUGIN_KEY } from './serialize.mjs';
import { pathKey } from './names.mjs';

export const DEPRECATED_NOTE = 'No longer found in the code; removed on the next sync.';
const ALIAS_RE = /^\{([^{}]+)\}$/;

function readJson(abs) {
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch {
    return null;
  }
}

function toInternal(v) {
  if (typeof v === 'string' && ALIAS_RE.test(v)) return alias(ALIAS_RE.exec(v)[1].split('.'));
  if (Array.isArray(v)) return v.map(toInternal);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = toInternal(x);
    return o;
  }
  return v;
}

/** Flattens a token document into tokens with inherited types. */
export function flattenDoc(doc) {
  const out = [];
  const walk = (node, p, type) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    if ('$value' in node) {
      const ext = node.$extensions && typeof node.$extensions === 'object' ? node.$extensions : {};
      const { [PLUGIN_KEY]: prov, ...others } = ext;
      out.push({
        path: p,
        type: node.$type ?? type ?? null,
        value: toInternal(node.$value),
        description: node.$description,
        deprecated: node.$deprecated,
        provenance: prov && typeof prov === 'object' ? prov : null,
        extensions: Object.keys(others).length ? others : null,
      });
      return;
    }
    const t = node.$type ?? type;
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$') && k !== '$root') continue;
      walk(v, [...p, k], t);
    }
  };
  walk(doc, [], null);
  return out;
}

/** Reads the token files a previous extraction wrote. */
export function readPrevious(tokensDir) {
  const prev = { primitives: [], semantic: [], themes: new Map(), exists: false };
  const p = readJson(path.join(tokensDir, 'primitives.tokens.json'));
  const s = readJson(path.join(tokensDir, 'semantic.tokens.json'));
  if (p) prev.primitives = flattenDoc(p);
  if (s) prev.semantic = flattenDoc(s);
  prev.exists = !!(p || s);
  let names = [];
  try {
    names = fs.readdirSync(path.join(tokensDir, 'themes')).filter((n) => n.endsWith('.tokens.json')).sort();
  } catch {
    // no themes
  }
  for (const n of names) {
    const doc = readJson(path.join(tokensDir, 'themes', n));
    if (doc) prev.themes.set(n.replace(/\.tokens\.json$/, ''), flattenDoc(doc));
  }
  return prev;
}

const sig = (t) => JSON.stringify([t.type, materialize(t.value)]);

/**
 * Adds deprecated carry-overs to `layers` (mutating it) and returns the
 * change lists. Keys are token paths, with "@<theme>" for theme files.
 */
export function applyChanges(layers, prev) {
  const next = new Map();
  const put = (t, ctx) => next.set(`${pathKey(t.path)}${ctx ? `@${ctx}` : ''}`, t);
  for (const t of [...layers.primitives, ...layers.semantic]) put(t, null);
  for (const [name, list] of layers.themes) for (const t of list) put(t, name);
  const presentAnywhere = new Set([...next.keys()].map((k) => k.split('@')[0]));

  const old = new Map();
  const where = new Map();
  for (const t of prev.primitives) {
    old.set(pathKey(t.path), t);
    where.set(pathKey(t.path), 'primitives');
  }
  for (const t of prev.semantic) {
    old.set(pathKey(t.path), t);
    where.set(pathKey(t.path), 'semantic');
  }
  for (const [name, list] of prev.themes) {
    for (const t of list) {
      old.set(`${pathKey(t.path)}@${name}`, t);
      where.set(`${pathKey(t.path)}@${name}`, name);
    }
  }

  // keep other tools' $extensions keys
  for (const [k, t] of next) {
    const o = old.get(k);
    if (o && o.extensions) t.extensions = { ...o.extensions };
  }

  const added = [];
  const changed = [];
  const removed = [];
  const deprecated = [];
  for (const [k, t] of next) {
    const o = old.get(k);
    if (!o) added.push(k);
    else if (sig(o) !== sig(t) || (o.deprecated !== undefined && o.deprecated !== false)) changed.push(k);
  }
  const carry = [];
  for (const [k, o] of old) {
    if (next.has(k)) continue;
    if (presentAnywhere.has(k.split('@')[0])) continue; // moved between base and themes
    removed.push(k);
    if (o.deprecated !== undefined && o.deprecated !== false) continue; // second sync without it: drop
    const ctx = where.get(k);
    if (ctx !== 'primitives' && ctx !== 'semantic' && !layers.themes.has(ctx)) continue;
    carry.push({ k, ctx, t: { ...o, deprecated: DEPRECATED_NOTE, context: ctx === 'primitives' || ctx === 'semantic' ? null : ctx, carried: true } });
  }
  // a carried token whose alias no longer resolves is dropped
  const known = new Set([...next.keys()].map((k) => k.split('@')[0]));
  let pending = carry;
  let changedSet = true;
  while (changedSet) {
    changedSet = false;
    const names = new Set([...known, ...pending.map((c) => c.k.split('@')[0])]);
    const keep = pending.filter((c) => aliasesOk(c.t.value, names));
    if (keep.length !== pending.length) changedSet = true;
    pending = keep;
  }
  for (const c of pending) {
    deprecated.push(c.k);
    if (c.ctx === 'primitives') layers.primitives.push(c.t);
    else if (c.ctx === 'semantic') layers.semantic.push(c.t);
    else layers.themes.get(c.ctx).push(c.t);
  }
  const sort = (a) => a.sort();
  return { added: sort(added), removed: sort(removed), changed: sort(changed), deprecated: sort(deprecated) };
}

function aliasesOk(v, names) {
  if (isAlias(v)) return names.has(pathKey(v.$alias));
  if (Array.isArray(v)) return v.every((x) => aliasesOk(x, names));
  if (v && typeof v === 'object') return Object.values(v).every((x) => aliasesOk(x, names));
  return true;
}
