// Turns raw definitions (CSS custom properties, SCSS variables, Tailwind and
// theme-object entries) into typed tokens: resolves references into aliases,
// names each token, merges duplicates by priority, splits primitives from
// semantic tokens, and separates themed tokens.

import { parseRef, parseTyped, valueKey } from './values.mjs';
import { categoryCandidates, FALLBACK_GROUPS, restToPath, sanitizeSegment, nameWords, isRoleName, pathKey, isNumericStep } from './names.mjs';

const ALIAS = '$alias';

export function isAlias(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v[ALIAS]);
}
export const alias = (path) => ({ [ALIAS]: path });

/** Name used in reports for a definition. */
export function defName(d) {
  if (d.cssVar) return d.cssVar;
  if (d.scssVar) return d.scssMapKey ? `${d.scssVar}.${d.scssMapKey}` : d.scssVar;
  if (d.tailwind) return `tailwind ${d.tailwind}`;
  if (d.themePath) return d.themePath;
  return '?';
}

function keysToPath(keys) {
  if (keys.length === 0) return ['$root'];
  const head = keys.slice(0, -1).map((k) => (k === 'DEFAULT' ? '$root' : sanitizeSegment(k))).filter(Boolean);
  const last = keys[keys.length - 1];
  if (last === 'DEFAULT') return [...head, '$root'];
  const tail = /^\d/.test(String(last)) ? [sanitizeSegment(last)] : restToPath(nameWords(last));
  return [...head, ...tail].filter((s) => s !== '');
}

/** Replaces { $ref } placeholders inside a composite value using `fn`. */
function mapRefs(value, fn) {
  if (Array.isArray(value)) {
    const out = [];
    for (const v of value) {
      const m = mapRefs(v, fn);
      if (m === undefined) return undefined;
      out.push(m);
    }
    return out;
  }
  if (value && typeof value === 'object') {
    if (value.$ref) return fn(value.$ref);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const m = mapRefs(v, fn);
      if (m === undefined) return undefined;
      out[k] = m;
    }
    return out;
  }
  return value;
}

/** A trailing $root is implied: `color.brand.$root` and `color.brand` name the same token. */
function norm(path) {
  const out = [...path];
  while (out.length > 1 && out[out.length - 1] === '$root') out.pop();
  return out;
}

const SUB_TYPES = { color: 'color', offsetX: 'dimension', offsetY: 'dimension', blur: 'dimension', spread: 'dimension', width: 'dimension' };

/**
 * @param {object[]} defs  sorted by priority, then file, then line
 * @param {{ channelVars?: Map<string,string> }} opts
 */
export function buildModel(defs, { channelVars = new Map() } = {}) {
  const unresolved = [];
  const conflicts = [];
  defs.forEach((d, i) => {
    d.order = i;
  });

  const byCss = new Map();
  const byScss = new Map();
  const byScssMap = new Map();
  const byTw = new Map();
  const add = (map, key, d) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(d);
  };
  for (const d of defs) {
    if (d.cssVar) add(byCss, d.cssVar, d);
    if (d.scssVar && !d.scssMapKey) add(byScss, d.scssVar, d);
    if (d.scssVar && d.scssMapKey) add(byScssMap, `${d.scssVar}|${d.scssMapKey}`, d);
    if (d.tailwind) add(byTw, d.tailwind, d);
  }

  function findTarget(ref, context) {
    let list;
    if (ref.kind === 'css') list = byCss.get(ref.name);
    else if (ref.kind === 'scss') list = byScss.get(ref.name);
    else if (ref.kind === 'scss-map') list = byScssMap.get(`${ref.name}|${ref.keys.join('.')}`);
    else if (ref.kind === 'tailwind') list = byTw.get(ref.key) ?? byTw.get(ref.key.replace(/\.DEFAULT$/, '')) ?? byTw.get(`${ref.key}.DEFAULT`);
    if (!list || list.length === 0) return null;
    if (context) {
      const same = list.find((d) => d.context === context);
      if (same) return same;
    }
    return list.find((d) => d.context === null) ?? null;
  }

  const refName = (ref) => (ref.kind === 'tailwind' ? `theme('${ref.key}')` : ref.kind === 'scss-map' ? `${ref.name}.${ref.keys.join('.')}` : ref.name);

  const memo = new Map();
  const visiting = new Set();

  function resolve(def) {
    if (memo.has(def)) return memo.get(def);
    if (visiting.has(def)) return { status: 'unresolved', reason: 'circular reference' };
    visiting.add(def);
    let r;
    try {
      const ref = typeof def.input === 'string' ? parseRef(def.input) : null;
      r = ref ? resolveRef(def, ref) : resolveLiteral(def, def.input);
    } finally {
      visiting.delete(def);
    }
    memo.set(def, r);
    return r;
  }

  function resolveSubRefs(def, value) {
    let failure = null;
    const out = mapRefs(value, (ref) => {
      const target = findTarget(ref, def.context);
      if (!target) {
        failure = `refers to ${refName(ref)}, which is not defined in the scanned code`;
        return undefined;
      }
      const tr = resolve(target);
      if (tr.status === 'unresolved') {
        failure = `refers to ${refName(ref)}: ${tr.reason}`;
        return undefined;
      }
      return { $sub: tr };
    });
    if (failure || out === undefined) return { failure: failure ?? 'unresolvable reference' };
    // type-check the sub-references
    let bad = null;
    const check = (v, key) => {
      if (Array.isArray(v)) return v.map((x) => check(x, key));
      if (v && typeof v === 'object' && v.$sub) {
        const want = SUB_TYPES[key];
        if (want && v.$sub.type !== want) bad = `${key} refers to a ${v.$sub.type} token`;
        return alias(v.$sub.path);
      }
      if (v && typeof v === 'object' && !isAlias(v)) {
        const o = {};
        for (const [k, x] of Object.entries(v)) o[k] = check(x, k);
        return o;
      }
      return v;
    };
    const checked = check(out, null);
    if (bad) return { failure: bad };
    return { value: checked };
  }

  function typedFor(def, type, input) {
    const channelsFn = def.cssVar ? channelVars.get(def.cssVar) ?? null : null;
    let v = parseTyped(type, input, { channelsFn });
    if (v === null) return null;
    if (typeof v === 'object' && JSON.stringify(v).includes('"$ref"')) {
      const r = resolveSubRefs(def, v);
      if (r.failure) return { failure: r.failure };
      v = r.value;
    }
    return { value: v };
  }

  function resolveLiteral(def, input) {
    if (input === null || input === undefined || input === '') return { status: 'unresolved', reason: 'empty value' };
    // var() inside a composite (shadows, borders) is allowed; math and mixing are not tokens
    if (typeof input === 'string' && /\b(calc|min|max|clamp|color-mix|env)\(/i.test(input)) return { status: 'unresolved', reason: `computed value "${String(input).slice(0, 60)}"` };
    let lastFailure = null;
    if (def.structured) {
      const cat = def.structured.category;
      for (const type of cat.types) {
        const r = typedFor(def, type, input);
        if (r && r.failure) lastFailure = r.failure;
        if (r && r.value !== undefined) return { status: 'ok', path: norm([...cat.group, ...keysToPath(def.structured.keys)]), type, value: r.value };
      }
      return { status: 'unresolved', reason: lastFailure ?? `not a ${cat.types.join(' or ')} value: "${String(input).slice(0, 60)}"` };
    }
    const words = def.words ?? [];
    for (const c of categoryCandidates(words)) {
      for (const type of c.types) {
        const r = typedFor(def, type, input);
        if (r && r.failure) lastFailure = r.failure;
        if (r && r.value !== undefined) return { status: 'ok', path: norm([...c.group, ...restToPath(c.rest)]), type, value: r.value };
      }
    }
    for (const fb of FALLBACK_GROUPS) {
      if (fb.strict && !(typeof input === 'string' && /^cubic-bezier\(/i.test(input.trim()))) continue;
      const r = typedFor(def, fb.type, input);
      if (r && r.failure) lastFailure = r.failure;
      if (r && r.value !== undefined) return { status: 'ok', path: norm([...fb.group, ...restToPath(words)]), type: fb.type, value: r.value };
    }
    return { status: 'unresolved', reason: lastFailure ?? `no token type for "${String(input).slice(0, 60)}"` };
  }

  function aliasPath(def, targetType, targetPath) {
    const p = aliasPathRaw(def, targetType, targetPath);
    return p ? norm(p) : null;
  }

  function aliasPathRaw(def, targetType, targetPath) {
    if (def.structured) {
      const cat = def.structured.category;
      if (cat.types.includes(targetType)) return [...cat.group, ...keysToPath(def.structured.keys)];
      return null;
    }
    const words = def.words ?? [];
    for (const c of categoryCandidates(words)) if (c.types.includes(targetType)) return [...c.group, ...restToPath(c.rest)];
    const fb = FALLBACK_GROUPS.find((f) => f.type === targetType);
    const group = fb ? fb.group : [targetPath[0]];
    return [...group, ...restToPath(words)];
  }

  function resolveRef(def, ref) {
    const target = findTarget(ref, def.context);
    if (!target || target === def) {
      if (ref.fallback) {
        const fbRef = parseRef(ref.fallback);
        if (fbRef) {
          const t2 = findTarget(fbRef, def.context);
          if (t2 && t2 !== def) return resolveRef(def, fbRef);
        } else return resolveLiteral(def, ref.fallback);
      }
      if (ref.kind === 'tailwind') return { status: 'unresolved', reason: `refers to ${refName(ref)}, which is not in the config (Tailwind's default theme is not read)` };
      return { status: 'unresolved', reason: `refers to ${refName(ref)}, which is not defined in the scanned code` };
    }
    let tr = resolve(target);
    if (tr.status === 'unresolved') return { status: 'unresolved', reason: `refers to ${refName(ref)}: ${tr.reason}` };
    const path = aliasPath(def, tr.type, tr.path);
    if (!path) return { status: 'unresolved', reason: `refers to ${refName(ref)}, a ${tr.type} token, but its name says ${def.structured.category.types.join(' or ')}` };
    const into = tr.into ?? target;
    if (pathKey(path) === pathKey(tr.path) && (def.context ?? null) === (into.context ?? null)) {
      return { status: 'merged', path: tr.path, type: tr.type, into, context: def.context };
    }
    return { status: 'ok', path, type: tr.type, value: alias(tr.path), context: def.context };
  }

  // ---- resolve everything
  const resolved = [];
  for (const d of defs) {
    const r = resolve(d);
    if (r.status === 'unresolved') {
      unresolved.push({ source: `${d.file}:${d.line}`, name: defName(d), reason: r.reason });
      continue;
    }
    resolved.push({ def: d, ...r, context: d.context ?? null });
  }

  // ---- merge by context + path
  const winners = new Map();
  const extraProv = new Map(); // def -> provenance additions from merged defs
  for (const r of resolved) {
    if (r.status === 'merged') {
      if (!extraProv.has(r.into)) extraProv.set(r.into, []);
      extraProv.get(r.into).push(r.def);
      continue;
    }
    const key = `${r.context ?? ''}\u0000${pathKey(r.path)}`;
    const prev = winners.get(key);
    if (!prev) {
      winners.set(key, r);
      continue;
    }
    const a = prev;
    const b = r;
    const winner = a.def.priority < b.def.priority || (a.def.priority === b.def.priority && a.def.order <= b.def.order) ? a : b;
    const loser = winner === a ? b : a;
    winners.set(key, winner);
    const same = winner.type === loser.type && valueKey(winner.type, winner.value) === valueKey(loser.type, loser.value);
    if (!same) {
      conflicts.push({
        path: pathKey(winner.path) + (winner.context ? `@${winner.context}` : ''),
        kept: `${winner.def.file}:${winner.def.line}`,
        ignored: `${loser.def.file}:${loser.def.line}`,
      });
    }
    if (!extraProv.has(winner.def)) extraProv.set(winner.def, []);
    extraProv.get(winner.def).push(loser.def);
  }

  const tokens = [...winners.values()].map((r) => {
    const d = r.def;
    const prov = { source: `${d.file}:${d.line}` };
    const fill = (x) => {
      if (x.cssVar && !prov.cssVar) prov.cssVar = x.cssVar;
      if (x.scssVar && !prov.scssVar) {
        prov.scssVar = x.scssVar;
        if (x.scssMapKey) prov.scssMapKey = x.scssMapKey;
      }
      if (x.tailwind && !prov.tailwind) prov.tailwind = x.tailwind;
      if (x.themePath && !prov.themePath) prov.themePath = x.themePath;
      if (x.twTheme) prov.tailwindTheme = true;
    };
    fill(d);
    for (const x of (extraProv.get(d) ?? []).sort((p, q) => p.order - q.order)) fill(x);
    return { path: r.path, type: r.type, value: r.value, context: r.context, provenance: prov, priority: d.priority, order: d.order, fromTwTheme: !!d.twTheme };
  });

  return { tokens, unresolved, conflicts };
}

/**
 * Splits tokens into primitives, semantic and theme files.
 * Role-named literals that equal a primitive become aliases to it.
 */
export function layerTokens(tokens, { defaultThemeHints = [] } = {}) {
  const base = tokens.filter((t) => t.context === null);
  const themed = tokens.filter((t) => t.context !== null);

  const primitivesByValue = new Map();
  for (const t of base) {
    if (isAlias(t.value) || isRoleName(t.path)) continue;
    const k = `${t.type}|${valueKey(t.type, t.value)}`;
    if (!primitivesByValue.has(k)) primitivesByValue.set(k, []);
    primitivesByValue.get(k).push(t);
  }
  const rank = (t) => [isNumericStep(t.path[t.path.length - 1]) ? 0 : 1, t.path.length, pathKey(t.path)];
  const cmp = (a, b) => {
    const x = rank(a);
    const y = rank(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  };
  const toAlias = (t) => {
    if (isAlias(t.value) || !isRoleName(t.path)) return;
    const group = (x) => (x.path[0] === 'font' ? x.path.slice(0, 2).join('.') : x.path[0]);
    const cands = (primitivesByValue.get(`${t.type}|${valueKey(t.type, t.value)}`) ?? []).filter((p) => pathKey(p.path) !== pathKey(t.path) && group(p) === group(t));
    if (cands.length === 0) return;
    cands.sort(cmp);
    t.value = alias(cands[0].path);
    t.derived = true;
  };
  for (const t of base) toAlias(t);
  for (const t of themed) toAlias(t);

  const themeNames = [...new Set(themed.map((t) => t.context))].sort();
  let defaultName = null;
  const themes = new Map();
  let baseTokens = base;
  if (themeNames.length > 0) {
    const hint = defaultThemeHints.find((h) => h) ?? null;
    if (hint) defaultName = hint;
    else if (themeNames.includes('dark') && !themeNames.includes('light')) defaultName = 'light';
    else if (themeNames.includes('light') && !themeNames.includes('dark')) defaultName = 'dark';
    else defaultName = themeNames.includes('default') ? 'base' : 'default';
    const names = [defaultName, ...themeNames.filter((n) => n !== defaultName)];
    const themedPaths = [...new Set(themed.map((t) => pathKey(t.path)))];
    const themedSet = new Set(themedPaths);
    const baseByPath = new Map(base.map((t) => [pathKey(t.path), t]));
    for (const name of names) {
      const list = [];
      for (const p of themedPaths) {
        const own = themed.find((t) => t.context === name && pathKey(t.path) === p);
        const fromBase = baseByPath.get(p);
        const t = own ?? fromBase;
        if (t) list.push({ ...t, context: name });
      }
      themes.set(name, list);
    }
    baseTokens = base.filter((t) => !themedSet.has(pathKey(t.path)));
    // The default context is listed first; others alphabetically.
  }
  const primitives = baseTokens.filter((t) => !isAlias(t.value));
  const semantic = baseTokens.filter((t) => isAlias(t.value));
  return { primitives, semantic, themes, defaultTheme: defaultName };
}

/**
 * Moves any token whose path is a prefix of another token's path under
 * `$root`, so a name is never both a token and a group. Returns a function
 * that maps old paths to new ones (for aliases).
 */
export function rootify(allTokens) {
  const tokenPaths = new Set(allTokens.map((t) => pathKey(t.path)));
  const prefixes = new Set();
  for (const k of tokenPaths) {
    const parts = k.split('.');
    for (let i = 1; i < parts.length; i++) prefixes.add(parts.slice(0, i).join('.'));
  }
  const renamed = new Map();
  for (const k of tokenPaths) if (prefixes.has(k)) renamed.set(k, [...k.split('.'), '$root']);
  for (const t of allTokens) {
    const k = pathKey(t.path);
    if (renamed.has(k)) t.path = renamed.get(k);
  }
  const mapPath = (p) => renamed.get(pathKey(p)) ?? p;
  for (const t of allTokens) t.value = remapAliases(t.value, mapPath);
  return mapPath;
}

function remapAliases(v, mapPath) {
  if (isAlias(v)) return alias(mapPath(v[ALIAS]));
  if (Array.isArray(v)) return v.map((x) => remapAliases(x, mapPath));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = remapAliases(x, mapPath);
    return o;
  }
  return v;
}

/** Turns internal alias objects into "{a.b.c}" strings. */
export function materialize(v) {
  if (isAlias(v)) return `{${v[ALIAS].join('.')}}`;
  if (Array.isArray(v)) return v.map(materialize);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = materialize(x);
    return o;
  }
  return v;
}
