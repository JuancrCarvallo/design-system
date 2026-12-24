// Validation of Design Tokens 2025.10 files (Format, Color and Resolver
// modules): every file parses, every token has a type, aliases resolve after
// the resolver combines the files (no cycles), values have the standard
// shapes, and names are legal.

import fs from 'node:fs';
import path from 'node:path';
import { TOKEN_TYPES, FONT_WEIGHT_KEYWORDS, STROKE_STYLES } from './values.mjs';
import { COLOR_SPACES } from './color.mjs';
import { toPosix } from './walk.mjs';

const TOKEN_PROPS = new Set(['$value', '$type', '$description', '$extensions', '$deprecated']);
const GROUP_PROPS = new Set(['$type', '$description', '$extensions', '$deprecated', '$root', '$extends']);
const ALIAS_RE = /^\{([^{}]+)\}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Lists the token and resolver files under a folder, as POSIX paths. */
export function readTokenDir(dir) {
  const files = new Map();
  const visit = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const abs = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) visit(abs);
      else if (/\.(tokens|resolver)\.json$/.test(e.name)) files.set(toPosix(path.relative(dir, abs)), fs.readFileSync(abs, 'utf8'));
    }
  };
  visit(dir);
  return files;
}

export function validateDir(dir) {
  return validateFiles(readTokenDir(dir));
}

/**
 * @param {Map<string, string>} files  relative POSIX path -> text
 * @returns {{ ok: boolean, errors: {file:string,path:string,message:string}[], warnings: string[], contexts: string[] }}
 */
export function validateFiles(files) {
  const errors = [];
  const warnings = [];
  const seen = new Set();
  const err = (file, p, message) => {
    const k = `${file}\u0000${p}\u0000${message}`;
    if (seen.has(k)) return;
    seen.add(k);
    errors.push({ file, path: p, message });
  };

  const docs = new Map();
  const resolvers = [];
  for (const [file, text] of files) {
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      err(file, '', `invalid JSON: ${e.message}`);
      continue;
    }
    if (file.endsWith('.resolver.json')) resolvers.push({ file, json });
    else docs.set(file, json);
  }
  if (docs.size === 0 && resolvers.length === 0) {
    err('', '', 'no .tokens.json or .resolver.json files found');
    return { ok: false, errors, warnings, contexts: [] };
  }

  // ---- structure of each token file
  const tokensByFile = new Map();
  for (const [file, doc] of docs) tokensByFile.set(file, collectTokens(doc, file, err));

  // ---- combinations to check
  const combos = [];
  if (resolvers.length === 0) {
    combos.push({ name: '', sources: [...docs.keys()].sort().map((f) => ({ file: f })) });
  } else {
    if (resolvers.length > 1) warnings.push(`${resolvers.length} resolver files; each is checked on its own`);
    for (const r of resolvers) combos.push(...resolverCombos(r, docs, tokensByFile, err));
    const referenced = new Set(combos.flatMap((c) => c.sources.map((s) => s.file)));
    for (const f of docs.keys()) if (!referenced.has(f)) warnings.push(`${f} is not referenced by the resolver`);
  }

  for (const combo of combos) {
    const merged = new Map();
    for (const src of combo.sources) {
      const list = src.tokens ?? tokensByFile.get(src.file) ?? [];
      for (const t of list) merged.set(t.path, t);
    }
    checkCombined(merged, combo.name, err);
  }

  return { ok: errors.length === 0, errors, warnings, contexts: combos.map((c) => c.name).filter(Boolean) };
}

function legalName(name) {
  if (name === '$root') return null;
  if (name.startsWith('$')) return `"${name}" is not a token property and names cannot start with $`;
  if (/[{}.]/.test(name)) return `name "${name}" contains { } or .`;
  if (name === '') return 'empty name';
  return null;
}

/** Walks a document; returns its tokens with their type as written or inherited. */
function collectTokens(doc, file, err, prefix = []) {
  const out = [];
  if (!isObj(doc)) {
    err(file, '', 'a token file must be a JSON object');
    return out;
  }
  const walk = (node, p, inherited, inheritedDeprecated) => {
    const ps = p.join('.');
    if (!isObj(node)) {
      err(file, ps, 'expected a token or group object');
      return;
    }
    if (Object.prototype.hasOwnProperty.call(node, '$value')) {
      for (const k of Object.keys(node)) {
        if (TOKEN_PROPS.has(k)) continue;
        if (k.startsWith('$')) err(file, ps, `unknown token property ${k}`);
        else err(file, ps, `a token cannot contain "${k}"; tokens and groups are separate`);
      }
      if (node.$type !== undefined && !TOKEN_TYPES.has(node.$type)) err(file, ps, `unknown $type "${node.$type}"`);
      if (node.$description !== undefined && typeof node.$description !== 'string') err(file, ps, '$description must be a string');
      if (node.$deprecated !== undefined && typeof node.$deprecated !== 'boolean' && typeof node.$deprecated !== 'string') err(file, ps, '$deprecated must be a boolean or a string');
      if (node.$extensions !== undefined && !isObj(node.$extensions)) err(file, ps, '$extensions must be an object');
      out.push({ file, path: ps, type: node.$type ?? inherited ?? null, explicit: node.$type !== undefined, value: node.$value });
      return;
    }
    if (node.$type !== undefined && !TOKEN_TYPES.has(node.$type)) err(file, ps, `unknown $type "${node.$type}"`);
    if (node.$extensions !== undefined && !isObj(node.$extensions)) err(file, ps, '$extensions must be an object');
    if (node.$extends !== undefined && (typeof node.$extends !== 'string' || !ALIAS_RE.test(node.$extends))) err(file, ps, '$extends must be a reference such as "{group.name}"');
    const type = TOKEN_TYPES.has(node.$type) ? node.$type : inherited;
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$') && k !== '$root') {
        if (!GROUP_PROPS.has(k) && !(p.length === 0 && k === '$schema')) err(file, ps, `unknown group property ${k}`);
        continue;
      }
      const bad = legalName(k);
      if (bad) {
        err(file, [...p, k].join('.'), bad);
        continue;
      }
      if (k === '$root' && !(isObj(v) && '$value' in v)) {
        err(file, [...p, k].join('.'), '$root must be a token');
        continue;
      }
      walk(v, [...p, k], type, inheritedDeprecated);
    }
  };
  walk(doc, prefix, null, false);
  return out;
}

function pointer(json, ptr) {
  if (!ptr.startsWith('#/')) return undefined;
  let cur = json;
  for (const raw of ptr.slice(2).split('/')) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object' || !(seg in cur)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

/** Expands a resolver into the list of source combinations to check. */
function resolverCombos({ file, json }, docs, tokensByFile, err) {
  const dir = path.posix.dirname(file);
  if (!isObj(json)) {
    err(file, '', 'a resolver must be a JSON object');
    return [];
  }
  if (json.version !== '2025.10') err(file, 'version', `version must be "2025.10" (found ${JSON.stringify(json.version)})`);
  if (!Array.isArray(json.resolutionOrder) || json.resolutionOrder.length === 0) {
    err(file, 'resolutionOrder', 'resolutionOrder must be a non-empty array');
    return [];
  }
  const sourceList = (sources, where) => {
    const out = [];
    if (!Array.isArray(sources)) {
      err(file, where, 'sources must be an array');
      return out;
    }
    sources.forEach((s, i) => {
      if (isObj(s) && typeof s.$ref === 'string' && !s.$ref.startsWith('#')) {
        const [rel] = s.$ref.split('#');
        const target = path.posix.normalize(dir === '.' ? rel : `${dir}/${rel}`);
        if (!docs.has(target)) err(file, `${where}.${i}`, `source ${s.$ref} does not exist or does not parse`);
        else out.push({ file: target });
      } else if (isObj(s) && !('$ref' in s)) {
        out.push({ file: `${file}#/${where.replace(/\./g, '/')}/${i}`, tokens: collectTokens(s, `${file}#/${where.replace(/\./g, '/')}/${i}`, err) });
      } else err(file, `${where}.${i}`, 'a source must be { "$ref": "<file>.tokens.json" } or an inline token object');
    });
    return out;
  };
  // Each step is either a set (fixed sources) or a modifier (one context chosen).
  const steps = [];
  json.resolutionOrder.forEach((entry, i) => {
    const where = `resolutionOrder.${i}`;
    let target = entry;
    let name = null;
    let kind = null;
    if (isObj(entry) && typeof entry.$ref === 'string') {
      target = pointer(json, entry.$ref);
      const m = /^#\/(sets|modifiers)\/(.+)$/.exec(entry.$ref);
      if (!m || target === undefined) {
        err(file, where, `reference ${entry.$ref} does not resolve`);
        return;
      }
      kind = m[1] === 'sets' ? 'set' : 'modifier';
      name = m[2];
    } else if (isObj(entry)) {
      kind = entry.type === 'modifier' || entry.contexts ? 'modifier' : 'set';
      name = entry.name ?? `#${i}`;
    }
    if (!isObj(target)) {
      err(file, where, 'expected a set or modifier object');
      return;
    }
    if (kind === 'set') steps.push({ kind, sources: sourceList(target.sources, `sets.${name}.sources`) });
    else {
      if (!isObj(target.contexts) || Object.keys(target.contexts).length === 0) {
        err(file, `modifiers.${name}.contexts`, 'a modifier needs at least one context');
        return;
      }
      if (target.default !== undefined && !(target.default in target.contexts)) err(file, `modifiers.${name}.default`, `default "${target.default}" is not one of its contexts`);
      const contexts = Object.entries(target.contexts).map(([ctx, sources]) => ({ ctx, sources: sourceList(sources, `modifiers.${name}.contexts.${ctx}`) }));
      steps.push({ kind, name, contexts });
    }
  });
  let combos = [{ name: '', sources: [] }];
  for (const step of steps) {
    if (step.kind === 'set') combos = combos.map((c) => ({ ...c, sources: [...c.sources, ...step.sources] }));
    else {
      const next = [];
      for (const c of combos) for (const { ctx, sources } of step.contexts) next.push({ name: c.name ? `${c.name}, ${step.name}=${ctx}` : `${step.name}=${ctx}`, sources: [...c.sources, ...sources] });
      combos = next.slice(0, 256);
    }
  }
  return combos;
}

/** Type, alias and value-shape checks once files are combined. */
function checkCombined(merged, contextName, err) {
  const where = (msg) => (contextName ? `${msg} [${contextName}]` : msg);

  const resolveAlias = (ref, chain = []) => {
    const target = merged.get(ref);
    if (!target) {
      const asGroup = [...merged.keys()].some((k) => k.startsWith(`${ref}.`));
      return { error: asGroup ? `{${ref}} points at a group, not a token` : `{${ref}} does not resolve to a token` };
    }
    if (chain.includes(ref)) return { error: `circular reference: ${[...chain, ref].map((x) => `{${x}}`).join(' → ')}` };
    if (typeof target.value === 'string' && ALIAS_RE.test(target.value)) {
      return resolveAlias(ALIAS_RE.exec(target.value)[1], [...chain, ref]);
    }
    return { token: target };
  };

  const typeOf = (t, stack = []) => {
    if (t.type) return t.type;
    if (typeof t.value === 'string' && ALIAS_RE.test(t.value)) {
      const ref = ALIAS_RE.exec(t.value)[1];
      const target = merged.get(ref);
      if (!target || stack.includes(ref)) return null;
      return typeOf(target, [...stack, ref]);
    }
    return null;
  };

  for (const t of merged.values()) {
    const type = typeOf(t);
    if (!type) {
      err(t.file, t.path, where('token has no $type (set it on the token or on a parent group)'));
      continue;
    }
    if (typeof t.value === 'string' && ALIAS_RE.test(t.value)) {
      const r = resolveAlias(ALIAS_RE.exec(t.value)[1], [t.path]);
      if (r.error) {
        err(t.file, t.path, where(r.error));
        continue;
      }
      const targetType = typeOf(r.token);
      if (t.type && targetType && targetType !== t.type) err(t.file, t.path, where(`$type ${t.type} does not match the ${targetType} token it refers to`));
      continue;
    }
    const subCheck = (expected, v, p) => {
      if (typeof v === 'string' && ALIAS_RE.test(v)) {
        const r = resolveAlias(ALIAS_RE.exec(v)[1], [t.path]);
        if (r.error) return `${p}: ${r.error}`;
        const tt = typeOf(r.token);
        if (tt && tt !== expected) return `${p} refers to a ${tt} token; expected ${expected}`;
        return null;
      }
      return shapeError(expected, v, p, subCheck);
    };
    const e = shapeError(type, t.value, '$value', subCheck);
    if (e) err(t.file, t.path, where(e));
  }
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);

/** Returns a message when a value does not have its type's standard shape. */
export function shapeError(type, v, p = '$value', sub = (t, x, q) => shapeError(t, x, q, sub)) {
  if (typeof v === 'string' && /[{}]/.test(v) && !ALIAS_RE.test(v) && type !== 'fontFamily') return `${p}: a reference must be the whole value`;
  if (isObj(v) && typeof v.$ref === 'string' && Object.keys(v).length === 1) return null; // JSON Pointer reference
  switch (type) {
    case 'color': {
      if (!isObj(v)) return `${p}: a colour must be an object { colorSpace, components, alpha?, hex? }`;
      if (!COLOR_SPACES.has(v.colorSpace)) return `${p}.colorSpace: unknown colour space ${JSON.stringify(v.colorSpace)}`;
      if (!Array.isArray(v.components) || v.components.length !== 3) return `${p}.components: must be an array of 3 numbers`;
      for (const c of v.components) if (!(num(c) || c === 'none')) return `${p}.components: must hold numbers or "none"`;
      if (v.colorSpace === 'srgb' && v.components.some((c) => num(c) && (c < 0 || c > 1))) return `${p}.components: srgb components must be between 0 and 1`;
      if (v.alpha !== undefined && !(num(v.alpha) && v.alpha >= 0 && v.alpha <= 1)) return `${p}.alpha: must be a number between 0 and 1`;
      if (v.hex !== undefined && !(typeof v.hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.hex))) return `${p}.hex: must be "#rrggbb"`;
      return null;
    }
    case 'dimension':
      if (!isObj(v) || !num(v.value) || !['px', 'rem'].includes(v.unit)) return `${p}: a dimension must be { "value": <number>, "unit": "px" | "rem" }`;
      return null;
    case 'duration':
      if (!isObj(v) || !num(v.value) || !['ms', 's'].includes(v.unit)) return `${p}: a duration must be { "value": <number>, "unit": "ms" | "s" }`;
      return null;
    case 'number':
      return num(v) ? null : `${p}: must be a number`;
    case 'fontFamily':
      if (typeof v === 'string' && v.trim() !== '') return null;
      if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.trim() !== '')) return null;
      return `${p}: a font family must be a string or an array of strings`;
    case 'fontWeight':
      if (num(v) && v >= 1 && v <= 1000) return null;
      if (typeof v === 'string' && Object.prototype.hasOwnProperty.call(FONT_WEIGHT_KEYWORDS, v)) return null;
      return `${p}: a font weight must be a number from 1 to 1000 or a standard keyword`;
    case 'cubicBezier':
      if (!Array.isArray(v) || v.length !== 4 || !v.every(num)) return `${p}: a cubic Bézier must be an array of 4 numbers`;
      if (v[0] < 0 || v[0] > 1 || v[2] < 0 || v[2] > 1) return `${p}: the x coordinates must be between 0 and 1`;
      return null;
    case 'strokeStyle':
      if (typeof v === 'string') return STROKE_STYLES.has(v) ? null : `${p}: unknown stroke style "${v}"`;
      if (isObj(v) && Array.isArray(v.dashArray) && ['round', 'butt', 'square'].includes(v.lineCap)) {
        for (let i = 0; i < v.dashArray.length; i++) {
          const e = sub('dimension', v.dashArray[i], `${p}.dashArray.${i}`);
          if (e) return e;
        }
        return null;
      }
      return `${p}: a stroke style must be a keyword or { dashArray, lineCap }`;
    case 'border':
      if (!isObj(v)) return `${p}: a border must be { color, width, style }`;
      return sub('color', v.color, `${p}.color`) ?? sub('dimension', v.width, `${p}.width`) ?? sub('strokeStyle', v.style, `${p}.style`);
    case 'transition':
      if (!isObj(v)) return `${p}: a transition must be { duration, delay, timingFunction }`;
      return sub('duration', v.duration, `${p}.duration`) ?? sub('duration', v.delay, `${p}.delay`) ?? sub('cubicBezier', v.timingFunction, `${p}.timingFunction`);
    case 'shadow': {
      const layers = Array.isArray(v) ? v : [v];
      if (layers.length === 0) return `${p}: a shadow list cannot be empty`;
      for (let i = 0; i < layers.length; i++) {
        const s = layers[i];
        const q = Array.isArray(v) ? `${p}.${i}` : p;
        if (!isObj(s)) return `${q}: a shadow must be { color, offsetX, offsetY, blur, spread, inset? }`;
        const e =
          sub('color', s.color, `${q}.color`) ??
          sub('dimension', s.offsetX, `${q}.offsetX`) ??
          sub('dimension', s.offsetY, `${q}.offsetY`) ??
          sub('dimension', s.blur, `${q}.blur`) ??
          sub('dimension', s.spread, `${q}.spread`) ??
          (s.inset !== undefined && typeof s.inset !== 'boolean' ? `${q}.inset: must be true or false` : null);
        if (e) return e;
      }
      return null;
    }
    case 'gradient':
      if (!Array.isArray(v) || v.length === 0) return `${p}: a gradient must be a non-empty array of stops`;
      for (let i = 0; i < v.length; i++) {
        const s = v[i];
        if (!isObj(s)) return `${p}.${i}: a stop must be { color, position }`;
        const e = sub('color', s.color, `${p}.${i}.color`) ?? (typeof s.position === 'string' ? sub('number', s.position, `${p}.${i}.position`) : num(s.position) && s.position >= 0 && s.position <= 1 ? null : `${p}.${i}.position: must be a number from 0 to 1`);
        if (e) return e;
      }
      return null;
    case 'typography':
      if (!isObj(v)) return `${p}: typography must be { fontFamily, fontSize, fontWeight, letterSpacing, lineHeight }`;
      return (
        sub('fontFamily', v.fontFamily, `${p}.fontFamily`) ??
        sub('dimension', v.fontSize, `${p}.fontSize`) ??
        sub('fontWeight', v.fontWeight, `${p}.fontWeight`) ??
        sub('dimension', v.letterSpacing, `${p}.letterSpacing`) ??
        sub('number', v.lineHeight, `${p}.lineHeight`)
      );
    default:
      return `${p}: unknown type ${type}`;
  }
}
