// Parsing CSS-ish values into Design Tokens 2025.10 values, and formatting
// token values back into CSS strings for notes.
//
// Composite parsers accept references inside them (var(--x), $x): they
// return { $ref: { kind, name } } placeholders that the model later turns into
// "{alias}" strings once it knows which token the reference points at.

import valueParser from 'postcss-value-parser';
import { parseColor, colorToCss } from './color.mjs';

export const TOKEN_TYPES = new Set([
  'color', 'dimension', 'fontFamily', 'fontWeight', 'duration', 'cubicBezier', 'number',
  'strokeStyle', 'border', 'transition', 'shadow', 'gradient', 'typography',
]);

export const FONT_WEIGHT_KEYWORDS = {
  thin: 100, hairline: 100,
  'extra-light': 200, 'ultra-light': 200,
  light: 300,
  normal: 400, regular: 400, book: 400,
  medium: 500,
  'semi-bold': 600, 'demi-bold': 600,
  bold: 700,
  'extra-bold': 800, 'ultra-bold': 800,
  black: 900, heavy: 900,
  'extra-black': 950, 'ultra-black': 950,
};

export const STROKE_STYLES = new Set(['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'outset', 'inset']);

const EASINGS = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

const NUM = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const round = (x, d = 4) => {
  const f = 10 ** d;
  const r = Math.round(x * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

export function cleanValue(text) {
  return String(text)
    .replace(/\s*!(default|global|important)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A reference to another variable, when the whole value is one. */
export function parseRef(text) {
  const t = cleanValue(text);
  let m = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/s.exec(t);
  if (m) return { kind: 'css', name: m[1], fallback: m[2] ? m[2].trim() : null };
  m = /^(?:[\w-]+\.)?(\$[\w-]+)$/.exec(t);
  if (m) return { kind: 'scss', name: m[1] };
  m = /^(?:map-get|map\.get)\(\s*(?:[\w-]+\.)?(\$[\w-]+)\s*,\s*(.+)\)$/s.exec(t);
  if (m) {
    const keys = m[2].split(',').map((k) => k.trim().replace(/^['"]|['"]$/g, ''));
    if (keys.every((k) => /^[\w-]+$/.test(k))) return { kind: 'scss-map', name: m[1], keys };
  }
  m = /^theme\(\s*['"]?([\w.-]+(?:\[[^\]]+\])?)['"]?\s*\)$/.exec(t);
  if (m) return { kind: 'tailwind', key: m[1].replace(/\[([^\]]+)\]/g, '.$1') };
  m = /^(rgb|rgba|hsl|hsla)\(\s*var\(\s*(--[\w-]+)\s*\)\s*(?:\/\s*(<alpha-value>|[\d.]+%?))?\s*\)$/.exec(t);
  if (m) {
    if (m[3] && m[3] !== '<alpha-value>' && parseFloat(m[3]) !== 1 && m[3] !== '100%') return null;
    return { kind: 'css', name: m[2], fallback: null, channels: m[1].startsWith('hsl') ? 'hsl' : 'rgb' };
  }
  return null;
}

function refInPart(text) {
  const r = parseRef(text);
  return r ? { $ref: r } : null;
}

export function parseDimension(input) {
  if (typeof input === 'number') return input === 0 ? { value: 0, unit: 'px' } : null;
  const t = cleanValue(input);
  if (t === '0') return { value: 0, unit: 'px' };
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|rem)$/i.exec(t);
  if (!m) return null;
  return { value: round(parseFloat(m[1])), unit: m[2].toLowerCase() };
}

export function parseDuration(input) {
  if (typeof input === 'number') return null;
  const t = cleanValue(input);
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)$/i.exec(t);
  if (!m) return null;
  return { value: round(parseFloat(m[1])), unit: m[2].toLowerCase() };
}

export function parseCubicBezier(input) {
  if (Array.isArray(input)) return input.length === 4 && input.every((n) => typeof n === 'number') ? input : null;
  const t = cleanValue(input).toLowerCase();
  if (EASINGS[t]) return [...EASINGS[t]];
  const m = /^cubic-bezier\(([^)]*)\)$/.exec(t);
  if (!m) return null;
  const parts = m[1].split(',').map((p) => p.trim());
  if (parts.length !== 4 || !parts.every((p) => NUM.test(p))) return null;
  const v = parts.map((p) => round(parseFloat(p)));
  if (v[0] < 0 || v[0] > 1 || v[2] < 0 || v[2] > 1) return null;
  return v;
}

export function parseNumber(input) {
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  const t = cleanValue(input);
  return NUM.test(t) ? round(parseFloat(t)) : null;
}

export function parseFontWeight(input) {
  if (typeof input === 'number') return input >= 1 && input <= 1000 ? input : null;
  const t = cleanValue(input).toLowerCase();
  if (NUM.test(t)) {
    const n = parseFloat(t);
    return n >= 1 && n <= 1000 ? n : null;
  }
  const kw = t.replace(/[\s_]+/g, '-').replace(/^(extra|ultra|semi|demi)(?=[a-z])/, '$1-');
  return Object.prototype.hasOwnProperty.call(FONT_WEIGHT_KEYWORDS, kw) ? kw : null;
}

export function parseFontFamily(input) {
  let list;
  if (Array.isArray(input)) list = input.map((x) => String(x));
  else {
    const t = cleanValue(input);
    if (t === '') return null;
    list = [];
    let cur = '';
    let quote = null;
    for (const ch of t) {
      if (quote) {
        if (ch === quote) quote = null;
        else cur += ch;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ',') {
        list.push(cur);
        cur = '';
      } else cur += ch;
    }
    list.push(cur);
  }
  list = list.map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter((s) => s !== '');
  if (list.length === 0) return null;
  for (const f of list) {
    if (/^[+-]?[\d.]+([a-z%]+)?$/i.test(f)) return null; // a number or a length
    if (/[(){}$;:]/.test(f) || f.startsWith('#') || f.startsWith('--')) return null;
  }
  return list.length === 1 ? list[0] : list;
}

/** Splits a value on top-level commas. */
export function splitTopLevel(text, sep = ',') {
  const out = [];
  let depth = 0;
  let cur = '';
  let quote = null;
  for (const ch of String(text)) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === sep && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
}

/** Words and functions of one value, top level only, as source strings. */
function topLevelParts(text) {
  return valueParser(text)
    .nodes.filter((n) => n.type !== 'space' && n.type !== 'comment')
    .map((n) => valueParser.stringify(n));
}

function colorOrRef(part, opts) {
  return refInPart(part) ?? parseColor(part, opts);
}
function dimOrRef(part) {
  return refInPart(part) ?? parseDimension(part);
}

export function parseShadow(input) {
  const layers = splitTopLevel(cleanValue(input));
  if (layers.length === 0) return null;
  const out = [];
  for (const layer of layers) {
    const parts = topLevelParts(layer);
    let inset = false;
    let color = null;
    const lengths = [];
    for (const p of parts) {
      if (p.toLowerCase() === 'inset') {
        inset = true;
        continue;
      }
      const d = dimOrRef(p);
      if (d && !d.$ref) {
        lengths.push(d);
        continue;
      }
      const c = colorOrRef(p);
      if (c && color === null) {
        color = c;
        continue;
      }
      if (d && d.$ref && lengths.length < 4) {
        lengths.push(d);
        continue;
      }
      return null;
    }
    if (!color || lengths.length < 2 || lengths.length > 4) return null;
    const zero = { value: 0, unit: 'px' };
    const shadow = { color, offsetX: lengths[0], offsetY: lengths[1], blur: lengths[2] ?? zero, spread: lengths[3] ?? zero };
    if (inset) shadow.inset = true;
    out.push(shadow);
  }
  return out.length === 1 ? out[0] : out;
}

export function parseBorder(input) {
  const parts = topLevelParts(cleanValue(input));
  let width = null;
  let style = null;
  let color = null;
  for (const p of parts) {
    if (!style && STROKE_STYLES.has(p.toLowerCase())) {
      style = p.toLowerCase();
      continue;
    }
    if (!width) {
      const d = parseDimension(p);
      if (d) {
        width = d;
        continue;
      }
    }
    if (!color) {
      const c = colorOrRef(p);
      if (c) {
        color = c;
        continue;
      }
    }
    return null;
  }
  if (!width || !style || !color) return null;
  return { color, width, style };
}

export function parseTransition(input) {
  const t = cleanValue(input);
  if (splitTopLevel(t).length !== 1) return null;
  const parts = topLevelParts(t);
  const durations = [];
  let timing = null;
  for (const p of parts) {
    const d = parseDuration(p);
    if (d) {
      durations.push(d);
      continue;
    }
    const e = parseCubicBezier(p);
    if (e && !timing) {
      timing = e;
      continue;
    }
    if (/^[a-z-]+$/i.test(p) && durations.length === 0) continue; // the property name
    return null;
  }
  if (durations.length === 0) return null;
  return {
    duration: durations[0],
    delay: durations[1] ?? { value: 0, unit: 'ms' },
    timingFunction: timing ?? [...EASINGS.ease],
  };
}

export function parseStrokeStyle(input) {
  const t = cleanValue(input).toLowerCase();
  return STROKE_STYLES.has(t) ? t : null;
}

/** Parses a value as one token type. Returns the $value or null. */
export function parseTyped(type, input, opts = {}) {
  if (input === null || input === undefined) return null;
  switch (type) {
    case 'color':
      if (Array.isArray(input)) return null;
      return parseColor(String(input), opts);
    case 'dimension': return Array.isArray(input) ? null : parseDimension(input);
    case 'duration': return Array.isArray(input) ? null : parseDuration(input);
    case 'cubicBezier': return parseCubicBezier(input);
    case 'number': return Array.isArray(input) ? null : parseNumber(input);
    case 'fontWeight': return Array.isArray(input) ? null : parseFontWeight(input);
    case 'fontFamily': return parseFontFamily(input);
    case 'shadow': return typeof input === 'string' ? parseShadow(input) : null;
    case 'border': return typeof input === 'string' ? parseBorder(input) : null;
    case 'transition': return typeof input === 'string' ? parseTransition(input) : null;
    case 'strokeStyle': return typeof input === 'string' ? parseStrokeStyle(input) : null;
    default: return null;
  }
}

/** Number of px in a dimension, with 1rem = 16px, for comparisons only. */
export function toPx(d) {
  if (!d || typeof d !== 'object') return null;
  if (d.unit === 'px') return d.value;
  if (d.unit === 'rem') return d.value * 16;
  return null;
}

export function formatDimension(d) {
  return d && typeof d === 'object' ? `${d.value}${d.unit}` : String(d);
}

/** A CSS-like string for any token value (aliases are shown as written). */
export function formatValue(type, value) {
  if (typeof value === 'string' && /^\{.*\}$/.test(value)) return value;
  if (value === null || value === undefined) return '';
  const sub = (t, v) => formatValue(t, v);
  switch (type) {
    case 'color': return colorToCss(value);
    case 'dimension':
    case 'duration': return formatDimension(value);
    case 'cubicBezier': return Array.isArray(value) ? `cubic-bezier(${value.join(', ')})` : String(value);
    case 'fontFamily': return Array.isArray(value) ? value.map((f) => (/\s/.test(f) ? `"${f}"` : f)).join(', ') : String(value);
    case 'shadow': {
      const layers = Array.isArray(value) ? value : [value];
      return layers
        .map((s) => [s.inset ? 'inset' : null, sub('dimension', s.offsetX), sub('dimension', s.offsetY), sub('dimension', s.blur), sub('dimension', s.spread), sub('color', s.color)].filter(Boolean).join(' '))
        .join(', ');
    }
    case 'border': return `${sub('dimension', value.width)} ${typeof value.style === 'string' ? value.style : 'solid'} ${sub('color', value.color)}`;
    case 'transition': return `${sub('duration', value.duration)} ${sub('cubicBezier', value.timingFunction)} ${sub('duration', value.delay)}`;
    case 'typography':
      return ['fontWeight', 'fontSize', 'lineHeight', 'fontFamily', 'letterSpacing']
        .filter((k) => value[k] !== undefined)
        .map((k) => `${k} ${formatValue({ fontSize: 'dimension', letterSpacing: 'dimension', fontFamily: 'fontFamily', fontWeight: 'fontWeight', lineHeight: 'number' }[k], value[k])}`)
        .join('; ');
    case 'gradient':
      return Array.isArray(value) ? value.map((s) => `${sub('color', s.color)} ${round((s.position ?? 0) * 100, 2)}%`).join(', ') : '';
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

/** Canonical string used to compare two values of the same type. */
export function valueKey(type, value) {
  if (type === 'color' && value && typeof value === 'object' && !Array.isArray(value)) {
    const a = Math.round((value.alpha ?? 1) * 1000) / 1000;
    return value.hex ? `${value.hex.toLowerCase()}/${a}` : `${value.colorSpace}(${value.components})/${a}`;
  }
  return `${type}:${JSON.stringify(value)}`;
}
