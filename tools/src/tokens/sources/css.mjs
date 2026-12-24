// CSS and SCSS sources: custom properties (:root, theme selectors,
// prefers-color-scheme, Tailwind v4 @theme), SCSS variables and maps, and the
// declarations that use them (for usage counts and deviations).

import postcss from 'postcss';
import postcssScss from 'postcss-scss';
import { nameWords, categoryOfKey, sanitizeSegment } from '../names.mjs';
import { splitTopLevel } from '../values.mjs';

const ROOTISH = new Set([':root', 'html', 'body', ':root:root', 'html:root']);
const THEME_CLASS_WORDS = new Set(['dark', 'light', 'dim', 'contrast', 'high-contrast', 'night', 'day']);

function splitSelectors(sel) {
  return splitTopLevel(sel).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function combine(parent, child) {
  const out = [];
  for (const p of splitSelectors(parent)) {
    for (const c of splitSelectors(child)) out.push(c.includes('&') ? c.replace(/&/g, p) : `${p} ${c}`);
  }
  return out.join(', ');
}

/** The selector of a rule with its SCSS parents resolved. */
export function fullSelector(rule) {
  let sel = rule.selector;
  let p = rule.parent;
  while (p && p.type !== 'root') {
    if (p.type === 'rule') sel = combine(p.selector, sel);
    p = p.parent;
  }
  return sel;
}

function themeOfPart(part) {
  let s = part.replace(/^(?::root|html|body)(?=[.[:])/, '').trim();
  let m = /^\[data-(?:[\w-]*-)?(?:theme|mode|scheme|appearance)\s*=\s*["']?([\w-]+)["']?\s*(?:i\s*)?\]$/i.exec(s);
  if (m) return m[1];
  m = /^:host-context\(\s*\.([\w-]+)\s*\)$/.exec(s);
  if (m) s = `.${m[1]}`;
  m = /^\.([\w-]+)$/.exec(s);
  if (m) {
    const cls = m[1];
    let t = /^theme-([\w-]+)$/.exec(cls) || /^([\w-]+)-(?:theme|mode|scheme)$/.exec(cls);
    if (t) return t[1];
    if (THEME_CLASS_WORDS.has(cls)) return cls;
  }
  return null;
}

/**
 * Classifies a full selector: global (:root …), a theme override, or a
 * component rule. Theme names are sanitised.
 */
export function classifySelector(selector) {
  const parts = splitSelectors(selector);
  if (parts.length === 0) return { kind: 'component' };
  let root = false;
  const themes = new Set();
  for (const part of parts) {
    if (ROOTISH.has(part)) root = true;
    else {
      const t = themeOfPart(part);
      if (t) themes.add(sanitizeSegment(t));
      else return { kind: 'component' };
    }
  }
  if (root) return { kind: 'root', defaultName: themes.size === 1 ? [...themes][0] : null };
  if (themes.size === 1) return { kind: 'theme', name: [...themes][0] };
  return { kind: 'component' };
}

/** Context of a node from its at-rule ancestors: base, a theme, or skip. */
function atContext(node) {
  let p = node.parent;
  let ctx = { kind: 'base' };
  while (p && p.type !== 'root') {
    if (p.type === 'atrule') {
      const name = p.name.toLowerCase();
      if (name === 'media') {
        const m = /prefers-color-scheme\s*:\s*(dark|light)/i.exec(p.params);
        if (m && /^\s*\(?\s*prefers-color-scheme\s*:\s*\w+\s*\)?\s*$/i.test(p.params)) ctx = { kind: 'theme', name: m[1].toLowerCase() };
        else return { kind: 'skip', reason: `inside @media ${p.params.trim().slice(0, 60)}` };
      } else if (name === 'theme') {
        ctx = { kind: 'tw-theme' };
      } else if (name === 'layer' || name === 'supports') {
        // transparent
      } else {
        return { kind: 'skip', reason: `inside @${name}` };
      }
    }
    p = p.parent;
  }
  return ctx;
}

function unInterpolate(v) {
  const m = /^#\{\s*(.+?)\s*\}$/s.exec(v.trim());
  return m ? m[1] : v;
}

/** Parses an SCSS map literal "(a: 1, b: (c: 2))" into nested entries. */
export function parseScssMap(text) {
  const t = String(text).trim();
  if (!t.startsWith('(') || !t.endsWith(')')) return null;
  const inner = t.slice(1, -1).trim();
  if (inner === '') return [];
  const items = splitTopLevel(inner);
  const out = [];
  for (const item of items) {
    let depth = 0;
    let quote = null;
    let colon = -1;
    for (let i = 0; i < item.length; i++) {
      const ch = item[i];
      if (quote) {
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ':' && depth === 0) {
        colon = i;
        break;
      }
    }
    if (colon < 0) return null; // a list, not a map
    const key = item.slice(0, colon).trim().replace(/^['"]|['"]$/g, '');
    const value = item.slice(colon + 1).trim();
    const nested = value.startsWith('(') ? parseScssMap(value) : null;
    out.push(nested ? { key, entries: nested } : { key, value });
  }
  return out;
}

function flattenMap(entries, prefix = []) {
  const out = [];
  for (const e of entries) {
    const keys = [...prefix, e.key];
    if (e.entries) out.push(...flattenMap(e.entries, keys));
    else out.push({ keys, value: e.value });
  }
  return out;
}

/**
 * Extracts definitions and declarations from one stylesheet.
 * @param {string} text
 * @param {{ file: string, lang: 'css'|'scss', lineOffset?: number, global?: boolean }} opts
 */
export function extractStylesheet(text, { file, lang, lineOffset = 0, global = false }) {
  const result = { defs: [], decls: [], localScss: [], warnings: [], skipped: [], selectors: [], twTheme: false, defaultThemeNames: [] };
  let root;
  try {
    root = lang === 'scss' ? postcssScss.parse(text, { from: undefined }) : postcss.parse(text, { from: undefined });
  } catch (err) {
    result.warnings.push(`${file}: could not parse (${String(err.reason || err.message).slice(0, 80)})`);
    return result;
  }
  const lineOf = (node) => (node.source?.start?.line ?? 1) + lineOffset;

  root.walkRules((rule) => {
    result.selectors.push({ selector: fullSelector(rule), line: lineOf(rule) });
  });

  root.walkDecls((decl) => {
    const prop = decl.prop;
    const line = lineOf(decl);
    const value = decl.value;
    const parent = decl.parent;

    // SCSS variables
    if (prop.startsWith('$')) {
      if (parent.type !== 'root') return; // local to a rule or mixin
      if (!global) {
        result.localScss.push({ name: prop, value, line });
        return;
      }
      const cleaned = value.replace(/\s*!(default|global)\b/g, '').trim();
      const map = cleaned.startsWith('(') ? parseScssMap(cleaned) : null;
      if (map) {
        const mapWords = nameWords(prop);
        const cat = categoryOfKey(prop.slice(1));
        const before = decl.raws.between ?? ':';
        let cursor = 0;
        const keyLine = (key) => {
          const re = new RegExp(`(^|[\\s(,])['"]?${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*:`, 'g');
          re.lastIndex = cursor;
          const m = re.exec(value);
          if (!m) return line;
          cursor = m.index + m[0].length;
          return line + (before + value.slice(0, m.index + m[1].length)).split('\n').length - 1;
        };
        for (const { keys, value: v } of flattenMap(map)) {
          result.defs.push({
            origin: 'scss',
            file,
            line: keyLine(keys[keys.length - 1]),
            context: null,
            scssVar: prop,
            scssMapKey: keys.join('.'),
            ...(cat ? { structured: { category: cat, keys } } : { words: [...mapWords, ...keys.flatMap((k) => nameWords(k))] }),
            input: unInterpolate(v),
          });
        }
        return;
      }
      result.defs.push({ origin: 'scss', file, line, context: null, scssVar: prop, words: nameWords(prop), input: unInterpolate(cleaned) });
      return;
    }

    if (prop.startsWith('--')) {
      const ctx = atContext(decl);
      if (ctx.kind === 'tw-theme') {
        result.twTheme = true;
        if (prop.includes('*') || /^initial$/i.test(value.trim())) return;
        result.defs.push({ origin: 'css', file, line, context: null, cssVar: prop, words: nameWords(prop), input: unInterpolate(value), twTheme: true });
        return;
      }
      if (parent.type === 'rule') {
        const cls = classifySelector(fullSelector(parent));
        if (cls.kind !== 'component') {
          if (ctx.kind === 'skip') {
            result.skipped.push({ name: prop, file, line, reason: ctx.reason });
            return;
          }
          let context = null;
          if (cls.kind === 'theme') context = cls.name;
          else if (ctx.kind === 'theme') context = ctx.name;
          if (cls.kind === 'root' && cls.defaultName) result.defaultThemeNames.push(cls.defaultName);
          result.defs.push({ origin: 'css', file, line, context, cssVar: prop, words: nameWords(prop), input: unInterpolate(value) });
          return;
        }
      }
    }
    result.decls.push({ prop, value, line, selector: parent.type === 'rule' ? fullSelector(parent) : null });
  });

  root.walkAtRules('theme', () => {
    result.twTheme = true;
  });
  root.walkAtRules('import', (at) => {
    if (/['"]tailwindcss['"]/.test(at.params)) result.twImport = true;
  });
  root.walkAtRules('tailwind', () => {
    result.twDirectives = true;
  });
  return result;
}
