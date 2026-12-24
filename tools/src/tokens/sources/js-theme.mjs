// CSS-in-JS theme objects (styled-components, Emotion, Stitches, vanilla-extract,
// MUI, Chakra, or a plain `theme.ts`), parsed statically with the TypeScript
// compiler API. Nothing is executed.

import ts from 'typescript';
import { parseSource, createEvaluator, unwrap, lineOf, collectScope, findDefaultExport, getEntry } from '../static-eval.mjs';
import { categoryOfKey } from '../names.mjs';

const CSS_IN_JS_MODULE = /^(styled-components|@emotion\/|@mui\/|@vanilla-extract\/|@stitches\/|@chakra-ui\/|@pandacss\/|styled-system|@theme-ui\/|theme-ui)/;
const THEME_FILE = /(^|[/._-])(theme|themes|tokens|design-tokens|foundations?|palette)([/._-]|$)/i;
const THEME_CALLS = new Set(['createTheme', 'extendTheme', 'createGlobalTheme', 'createThemeContract', 'createStitches', 'defineConfig', 'defineTokens', 'makeTheme', 'createMuiTheme']);
const MODE_WORDS = ['dark', 'dim', 'night', 'contrast'];

/** True when a JS/TS file may hold a theme object. */
export function mayHoldTheme(rel, text) {
  if (/\.(stories|story|test|spec|e2e|cy)\.[cm]?[jt]sx?$/i.test(rel)) return false;
  if (/(^|\/)(tailwind|postcss|vite|webpack|babel|jest|vitest|eslint|prettier|karma|protractor)\.config\./i.test(rel)) return false;
  if (THEME_FILE.test(rel)) return true;
  return /from\s+['"](styled-components|@emotion\/react|@mui\/material\/styles|@vanilla-extract\/css|@stitches\/react|@chakra-ui\/react)['"]/.test(text) && /(createTheme|extendTheme|createGlobalTheme|createStitches|ThemeProvider)/.test(text);
}

function themeContext(name) {
  const lower = String(name).toLowerCase();
  for (const w of MODE_WORDS) if (lower.includes(w)) return w === 'contrast' ? 'high-contrast' : w;
  return null;
}

function categoryObject(v) {
  if (!v || v.kind !== 'object') return null;
  const hits = v.entries.filter((e) => e.key && (categoryOfKey(e.key) || e.key === 'palette' || e.key === 'shape' || e.key === 'typography'));
  return hits.length > 0 ? v : null;
}

/** The theme object inside a call such as createTheme({...}) or createStitches({ theme }). */
function themeFromCall(call, evaluate) {
  const callee = unwrap(call.expression);
  const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
  if (!name || !THEME_CALLS.has(name)) return null;
  for (const arg of call.arguments) {
    const v = evaluate(arg);
    if (v.kind !== 'object') continue;
    const inner = getEntry(v, 'theme');
    if (inner && categoryObject(inner.value)) return inner.value;
    const tokens = getEntry(v, 'tokens');
    if (tokens && categoryObject(tokens.value)) return tokens.value;
    if (categoryObject(v)) return v;
  }
  return null;
}

/**
 * @returns {{ defs: object[], unresolved: object[], warnings: string[], found: boolean }}
 */
export function extractJsTheme(text, { file }) {
  const out = { defs: [], unresolved: [], warnings: [], found: false };
  let sf;
  try {
    sf = parseSource(file, text);
  } catch (err) {
    out.warnings.push(`${file}: could not parse (${err.message})`);
    return out;
  }
  const scope = collectScope(sf);
  const evaluate = createEvaluator(sf, { scope });
  const imports = [...scope.imports.values()];
  const cssInJs = imports.some((m) => CSS_IN_JS_MODULE.test(m));

  const candidates = [];
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const d of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || !d.initializer) continue;
      const init = unwrap(d.initializer);
      let obj = null;
      if (ts.isObjectLiteralExpression(init)) obj = categoryObject(evaluate(init));
      else if (ts.isCallExpression(init)) obj = themeFromCall(init, evaluate);
      if (obj) candidates.push({ name: d.name.text, obj });
    }
  }
  const def = findDefaultExport(sf);
  if (def) {
    const e = unwrap(def);
    if (ts.isObjectLiteralExpression(e)) {
      const obj = categoryObject(evaluate(e));
      if (obj) candidates.push({ name: 'default', obj });
    } else if (ts.isCallExpression(e)) {
      const obj = themeFromCall(e, evaluate);
      if (obj) candidates.push({ name: 'default', obj });
    }
  }
  // A palette const used by a theme object is inlined there; only keep
  // objects that are not merely referenced by another candidate.
  if (candidates.length === 0) return out;
  if (!cssInJs && !THEME_FILE.test(file)) return out;
  out.found = true;

  for (const { name, obj } of candidates) {
    const context = themeContext(name);
    for (const top of obj.entries) {
      if (!top.key) continue;
      let entries = [{ key: top.key, value: top.value, node: top.node }];
      // MUI-style shapes
      if (top.key === 'palette' && top.value.kind === 'object') entries = [{ key: 'colors', value: top.value, node: top.node }];
      if (top.key === 'shape' && top.value.kind === 'object') entries = top.value.entries.map((e) => ({ key: e.key === 'borderRadius' ? 'radius' : e.key, value: e.value, node: e.node, root: true }));
      if (top.key === 'typography' && top.value.kind === 'object') {
        entries = top.value.entries.filter((e) => ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing'].includes(e.key)).map((e) => ({ key: e.key, value: e.value, node: e.node, root: true }));
      }
      for (const entry of entries) {
        const cat = categoryOfKey(entry.key);
        if (!cat) continue;
        const walk = (value, keys, node) => {
          const themePath = [name, top.key, ...(entry.key !== top.key && top.key !== 'palette' ? [entry.key] : []), ...keys].join('.');
          const line = lineOf(sf, node);
          const push = (input) => {
            if (typeof input === 'number' && cat.types[0] === 'dimension') input = `${input}px`;
            out.defs.push({ origin: 'js', file, line, context, themePath, structured: { category: cat, keys }, input });
          };
          if (value.kind === 'unresolved') return out.unresolved.push({ source: `${file}:${line}`, name: themePath, reason: value.reason });
          if (value.kind === 'string' || value.kind === 'number') return push(value.value);
          if (value.kind === 'array') {
            if (cat.types[0] === 'fontFamily' && value.items.every((i) => i.kind === 'string')) return push(value.items.map((i) => i.value));
            value.items.forEach((item, i) => walk(item, [...keys, String(i)], item.node ?? node));
            return;
          }
          if (value.kind === 'object') {
            for (const e of value.entries) {
              if (e.key === null) out.unresolved.push({ source: `${file}:${lineOf(sf, e.node)}`, name: themePath, reason: e.value.reason || 'computed key' });
              else walk(e.value, [...keys, e.key], e.node);
            }
            return;
          }
          out.unresolved.push({ source: `${file}:${line}`, name: themePath, reason: `unsupported value (${value.kind})` });
        };
        walk(entry.value, [], entry.node);
      }
    }
  }
  return out;
}

