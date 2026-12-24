// Deviations: inline styles, and literal values in component styles that
// match no token. They are reported with file and line, never made tokens.

import valueParser from 'postcss-value-parser';
import { parseColor, colorDistance, colorToCss, isNamedColor } from './color.mjs';
import { parseDimension, toPx, parseFontFamily, parseShadow, formatValue, valueKey, FONT_WEIGHT_KEYWORDS } from './values.mjs';
import { isAlias } from './model.mjs';
import { pathKey } from './names.mjs';

const COLOR_PROP = /^(color|background|background-color|border|border-(top|right|bottom|left|block|inline)(-(start|end))?(-color)?|border-color|outline|outline-color|fill|stroke|caret-color|accent-color|text-decoration|text-decoration-color|column-rule|column-rule-color|text-shadow|--[\w-]+)$/i;
const SPACING_PROP = /^((margin|padding)(-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?|gap|row-gap|column-gap|grid-gap|grid-row-gap|grid-column-gap)$/i;
const RADIUS_PROP = /^border(-(top|bottom)-(left|right)|-(start|end)-(start|end))?-radius$/i;
const SKIP_WORDS = new Set(['0', 'auto', 'inherit', 'initial', 'unset', 'revert', 'none', 'transparent', 'currentcolor', 'normal']);
const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'inherit', 'initial', 'unset']);

/**
 * Resolves every token to a literal per context, so literals in the code can
 * be compared with what the tokens really hold.
 */
export function literalTokens(layers) {
  const { primitives, semantic, themes } = layers;
  const base = [...primitives, ...semantic];
  const all = [...base, ...[...themes.values()].flat()];
  const byPath = new Map();
  for (const t of all) {
    const k = pathKey(t.path);
    if (!byPath.has(k)) byPath.set(k, []);
    byPath.get(k).push(t);
  }
  const resolveValue = (t, depth = 0) => {
    if (depth > 20) return null;
    if (isAlias(t.value)) {
      const target = (byPath.get(pathKey(t.value.$alias)) ?? [])[0];
      return target ? resolveValue(target, depth + 1) : null;
    }
    return t.value;
  };
  const out = [];
  for (const t of all) {
    const v = resolveValue(t);
    if (v !== null) out.push({ path: t.path, type: t.type, value: v });
  }
  return out;
}

export function createChecker(literals) {
  const group = (test) => literals.filter(test);
  const colors = group((t) => t.type === 'color' && !JSON.stringify(t.value).includes('"{'));
  const colorKeys = new Set(colors.map((t) => valueKey('color', t.value)));
  const dims = (top, sub) => group((t) => t.type === 'dimension' && t.path[0] === top && (sub === undefined || t.path[1] === sub));
  const space = [...dims('space')];
  const radius = dims('radius');
  const fontSize = dims('font', 'size');
  const weights = group((t) => t.type === 'fontWeight');
  const families = group((t) => t.type === 'fontFamily');
  const shadows = group((t) => t.type === 'shadow');
  const zs = group((t) => t.path[0] === 'z-index' && t.type === 'number');

  const nearestColor = (c) => {
    let best = null;
    let d = Infinity;
    for (const t of colors) {
      const x = colorDistance(c, t.value);
      if (x < d) {
        d = x;
        best = t;
      }
    }
    return best ? `${pathKey(best.path)} = ${colorToCss(best.value)}` : null;
  };
  const nearestDim = (list, px) => {
    let best = null;
    let d = Infinity;
    for (const t of list) {
      const x = Math.abs(toPx(t.value) - px);
      if (x < d) {
        d = x;
        best = t;
      }
    }
    return best ? `${pathKey(best.path)} = ${formatValue('dimension', best.value)}` : null;
  };
  const dimMatches = (list, px) => list.some((t) => Math.abs(toPx(t.value) - px) < 0.01);

  function colorFindings(value, prop) {
    const out = [];
    const ast = valueParser(value);
    ast.walk((node) => {
      if (node.type === 'function') {
        if (/^(var|calc|env|url|map-get|map\.get|theme)$/i.test(node.value)) return false;
        if (/^(rgba?|hsla?|oklch|oklab|lab|lch|color|hwb)$/i.test(node.value)) {
          const text = valueParser.stringify(node);
          const c = parseColor(text);
          if (c && !colorKeys.has(valueKey('color', c))) out.push({ kind: 'color', property: prop, value: text, nearest: nearestColor(c) });
          return false;
        }
        return undefined;
      }
      if (node.type === 'word') {
        const w = node.value;
        if (w.startsWith('$') || w.startsWith('#{')) return undefined;
        if (/^#[0-9a-f]{3,8}$/i.test(w) || isNamedColor(w)) {
          if (SKIP_WORDS.has(w.toLowerCase())) return undefined;
          const c = parseColor(w);
          if (c && !colorKeys.has(valueKey('color', c))) out.push({ kind: 'color', property: prop, value: w, nearest: nearestColor(c) });
        }
      }
      return undefined;
    });
    return out;
  }

  function dimFindings(value, prop, kind, list) {
    if (list.length === 0) return [];
    const out = [];
    for (const node of valueParser(value).nodes) {
      if (node.type !== 'word') continue;
      if (SKIP_WORDS.has(node.value.toLowerCase())) continue;
      const d = parseDimension(node.value.replace(/^-/, ''));
      if (!d || d.value === 0) continue;
      const px = toPx(d);
      if (!dimMatches(list, px)) out.push({ kind, property: prop, value: node.value, nearest: nearestDim(list, px) });
    }
    return out;
  }

  /** Findings for one declaration of a component stylesheet. */
  function checkDecl(prop, rawValue) {
    const value = String(rawValue).trim();
    const p = prop.toLowerCase();
    if (value === '' || /#\{/.test(value)) return [];
    const out = [];
    if (p === 'box-shadow') {
      if (/var\(|\$/.test(value) || SKIP_WORDS.has(value.toLowerCase()) || shadows.length === 0) return out;
      const s = parseShadow(value);
      if (s && !shadows.some((t) => valueKey('shadow', t.value) === valueKey('shadow', s))) {
        out.push({ kind: 'shadow', property: prop, value, nearest: null });
      }
      return out;
    }
    if (COLOR_PROP.test(p) && colors.length > 0) out.push(...colorFindings(value, prop));
    if (SPACING_PROP.test(p)) out.push(...dimFindings(value, prop, 'spacing', space));
    if (RADIUS_PROP.test(p)) out.push(...dimFindings(value, prop, 'radius', radius));
    if (p === 'font-size') out.push(...dimFindings(value, prop, 'font-size', fontSize));
    if (p === 'font-weight' && weights.length > 0 && !/var\(|\$/.test(value)) {
      const kw = value.toLowerCase();
      const n = /^\d+$/.test(kw) ? Number(kw) : kw === 'bold' || kw === 'normal' ? FONT_WEIGHT_KEYWORDS[kw] : null;
      const tokenNums = weights.map((t) => (typeof t.value === 'number' ? t.value : FONT_WEIGHT_KEYWORDS[t.value]));
      if (n !== null && !tokenNums.includes(n)) out.push({ kind: 'font-weight', property: prop, value, nearest: null });
    }
    if (p === 'font-family' && families.length > 0 && !/var\(|\$/.test(value)) {
      const f = parseFontFamily(value);
      const first = Array.isArray(f) ? f[0] : f;
      if (first && !GENERIC_FAMILIES.has(first.toLowerCase())) {
        const known = families.some((t) => {
          const tf = Array.isArray(t.value) ? t.value[0] : t.value;
          return String(tf).toLowerCase() === first.toLowerCase();
        });
        if (!known) out.push({ kind: 'font-family', property: prop, value, nearest: null });
      }
    }
    if (p === 'z-index' && zs.length > 0 && /^-?\d+$/.test(value)) {
      if (!zs.some((t) => t.value === Number(value))) out.push({ kind: 'z-index', property: prop, value, nearest: null });
    }
    return out;
  }

  /** A local SCSS variable in a component file: only its colours are checked. */
  function checkLocalScss(name, value) {
    if (colors.length === 0) return [];
    return colorFindings(String(value).replace(/\s*!default\b/, ''), name);
  }

  return { checkDecl, checkLocalScss };
}

export function sortDeviations(list) {
  return [...list].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || (a.property < b.property ? -1 : a.property > b.property ? 1 : 0) || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
}
