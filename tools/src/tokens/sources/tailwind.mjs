// Tailwind v3 config files (tailwind.config.{js,cjs,mjs,ts}), parsed
// statically with the TypeScript compiler API. The config is never required
// or executed: only literal values, local constants and theme('…') calls are
// followed; everything else (imported palettes, plugins, presets) is reported.

import ts from 'typescript';
import { parseSource, createEvaluator, findDefaultExport, unwrap, getEntry, lineOf, collectScope } from '../static-eval.mjs';
import { CATEGORIES } from '../names.mjs';

const byGroup = (...group) => CATEGORIES.find((c) => c.group.join('.') === group.join('.'));

/** Tailwind theme keys that hold tokens, and the category they map to. */
export const TAILWIND_KEYS = {
  colors: { cat: byGroup('color') },
  backgroundColor: { cat: byGroup('color'), prefix: 'bg' },
  textColor: { cat: byGroup('color'), prefix: 'text' },
  borderColor: { cat: byGroup('color'), prefix: 'border' },
  ringColor: { cat: byGroup('color'), prefix: 'ring' },
  outlineColor: { cat: byGroup('color'), prefix: 'outline' },
  placeholderColor: { cat: byGroup('color'), prefix: 'placeholder' },
  divideColor: { cat: byGroup('color'), prefix: 'divide' },
  fill: { cat: byGroup('color'), prefix: 'fill' },
  stroke: { cat: byGroup('color'), prefix: 'stroke' },
  spacing: { cat: byGroup('space') },
  fontFamily: { cat: byGroup('font', 'family') },
  fontSize: { cat: byGroup('font', 'size') },
  fontWeight: { cat: byGroup('font', 'weight') },
  lineHeight: { cat: byGroup('font', 'line-height') },
  letterSpacing: { cat: byGroup('font', 'letter-spacing') },
  borderRadius: { cat: byGroup('radius') },
  borderWidth: { cat: byGroup('border-width') },
  boxShadow: { cat: byGroup('shadow') },
  screens: { cat: byGroup('breakpoint') },
  transitionDuration: { cat: byGroup('duration') },
  transitionTimingFunction: { cat: byGroup('easing') },
  zIndex: { cat: byGroup('z-index') },
  opacity: { cat: byGroup('opacity') },
  maxWidth: { cat: byGroup('size'), prefix: 'max-w' },
};

export function isTailwindConfigName(name) {
  return /^tailwind\.config\.(js|cjs|mjs|ts|cts|mts)$/.test(name);
}

function configObject(sf, evaluate) {
  let expr = findDefaultExport(sf);
  if (!expr) return { error: 'no module.exports or export default' };
  expr = unwrap(expr);
  if (ts.isCallExpression(expr) && expr.arguments.length > 0) expr = unwrap(expr.arguments[0]); // defineConfig({...}), withX({...})
  const v = evaluate(expr);
  if (v.kind !== 'object') return { error: `config is not an object literal (${v.reason || v.kind})` };
  return { config: v };
}

/**
 * @returns {{ defs: object[], unresolved: object[], warnings: string[] }}
 */
export function extractTailwindConfig(text, { file }) {
  const out = { defs: [], unresolved: [], warnings: [] };
  let sf;
  try {
    sf = parseSource(file, text);
  } catch (err) {
    out.warnings.push(`${file}: could not parse (${err.message})`);
    return out;
  }
  const scope = collectScope(sf);
  const evaluate = createEvaluator(sf, { scope });
  const { config, error } = configObject(sf, evaluate);
  if (error) {
    out.warnings.push(`${file}: ${error}`);
    return out;
  }
  for (const k of ['presets', 'plugins']) {
    const e = getEntry(config, k);
    if (e && e.value.kind === 'array' && e.value.items.length > 0) {
      out.unresolved.push({ source: `${file}:${lineOf(sf, e.node)}`, name: k, reason: `Tailwind ${k} are not read; their theme values are not extracted` });
    }
  }
  const themeEntry = getEntry(config, 'theme');
  if (!themeEntry) return out;
  if (themeEntry.value.kind !== 'object') {
    out.unresolved.push({ source: `${file}:${lineOf(sf, themeEntry.node)}`, name: 'theme', reason: themeEntry.value.reason || 'not an object' });
    return out;
  }
  const sections = [];
  for (const e of themeEntry.value.entries) {
    if (e.key === 'extend') {
      if (e.value.kind === 'object') for (const x of e.value.entries) sections.push({ entry: x, base: 'theme.extend' });
      else out.unresolved.push({ source: `${file}:${lineOf(sf, e.node)}`, name: 'theme.extend', reason: e.value.reason || 'not an object' });
    } else sections.push({ entry: e, base: 'theme' });
  }
  // theme.X first, then theme.extend.X, so extend wins like in Tailwind
  sections.sort((a, b) => (a.base === b.base ? 0 : a.base === 'theme' ? -1 : 1));

  for (const { entry, base } of sections) {
    if (entry.key === null) {
      out.unresolved.push({ source: `${file}:${lineOf(sf, entry.node)}`, name: base, reason: entry.value.reason || 'computed key' });
      continue;
    }
    const spec = TAILWIND_KEYS[entry.key];
    if (!spec) continue; // not a token category (animation, keyframes, backgroundImage …)
    const walk = (value, keys, node) => {
      const name = `${base}.${entry.key}${keys.length ? '.' + keys.join('.') : ''}`;
      const twKey = [entry.key, ...keys].join('.');
      const line = lineOf(sf, node);
      const push = (input, extra = {}) => {
        const k = spec.prefix ? [[spec.prefix, ...keys.filter((x) => x !== 'DEFAULT')].join('-')] : keys;
        out.defs.push({ origin: 'tailwind', file, line, context: null, tailwind: twKey, structured: { category: spec.cat, keys: k }, input, ...extra });
      };
      if (value.kind === 'unresolved') {
        out.unresolved.push({ source: `${file}:${line}`, name, reason: value.reason });
        return;
      }
      if (value.kind === 'themeRef') return push(`theme('${value.key}')`);
      if (value.kind === 'string' || value.kind === 'number') return push(value.value);
      if (value.kind === 'array') {
        if (entry.key === 'fontFamily') {
          const first = value.items[0];
          const list = first && first.kind === 'array' ? first.items : value.items;
          if (list.every((i) => i.kind === 'string')) return push(list.map((i) => i.value));
          return out.unresolved.push({ source: `${file}:${line}`, name, reason: 'font list with computed parts' });
        }
        if (entry.key === 'fontSize' && value.items[0] && (value.items[0].kind === 'string' || value.items[0].kind === 'themeRef')) {
          const size = value.items[0];
          push(size.kind === 'themeRef' ? `theme('${size.key}')` : size.value);
          const extra = value.items[1];
          const lh = extra && (extra.kind === 'string' || extra.kind === 'number') ? extra : extra && extra.kind === 'object' ? getEntry(extra, 'lineHeight')?.value : null;
          if (lh && (lh.kind === 'string' || lh.kind === 'number')) {
            out.defs.push({ origin: 'tailwind', file, line, context: null, tailwind: `${twKey}[1].lineHeight`, structured: { category: TAILWIND_KEYS.lineHeight.cat, keys }, input: lh.value });
          }
          return;
        }
        return out.unresolved.push({ source: `${file}:${line}`, name, reason: 'array value' });
      }
      if (value.kind === 'object') {
        for (const e of value.entries) {
          if (e.key === null) out.unresolved.push({ source: `${file}:${lineOf(sf, e.node)}`, name, reason: e.value.reason || 'computed key' });
          else walk(e.value, [...keys, e.key], e.node);
        }
        return;
      }
      out.unresolved.push({ source: `${file}:${line}`, name, reason: `unsupported value (${value.kind})` });
    };
    walk(entry.value, [], entry.node);
  }
  return out;
}
