// Generated guideline notes: colors.md, typography.md, spacing-and-layout.md
// and deviations.md. Each token is listed with its value, alias chain and
// description. Output is deterministic.

import { isAlias, materialize } from './model.mjs';
import { formatValue } from './values.mjs';
import { comparePaths } from './serialize.mjs';
import { pathKey } from './names.mjs';

const BANNER = '> Generated from the product\'s code by the design-system plugin. Do not edit by hand: change the code, then sync the guidelines again.';

const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = (s) => (s === '' || s === null || s === undefined ? '' : `\`${esc(s).replace(/`/g, "'")}\``);

/** Lookup of tokens by context, with theme files layered over the base set. */
export function createIndex({ primitives, semantic, themes }) {
  const base = new Map();
  for (const t of [...primitives, ...semantic]) base.set(pathKey(t.path), t);
  const ctx = new Map();
  for (const [name, list] of themes) {
    const m = new Map(base);
    for (const t of list) m.set(pathKey(t.path), t);
    ctx.set(name, m);
  }
  const contexts = [...themes.keys()];
  const get = (path, context) => (context ? ctx.get(context) : base).get(pathKey(path)) ?? null;
  return { get, contexts };
}

function chainOf(index, token, context) {
  const steps = [];
  const seen = new Set();
  let t = token;
  while (t && isAlias(t.value)) {
    const target = t.value.$alias;
    const k = pathKey(target);
    if (seen.has(k)) return { steps, final: null, broken: 'cycle' };
    seen.add(k);
    steps.push(k);
    t = index.get(target, context);
  }
  return { steps, final: t };
}

function resolveDeep(index, value, context, depth = 0) {
  if (depth > 20) return value;
  if (isAlias(value)) {
    const t = index.get(value.$alias, context);
    return t ? resolveDeep(index, t.value, context, depth + 1) : materialize(value);
  }
  if (Array.isArray(value)) return value.map((v) => resolveDeep(index, v, context, depth + 1));
  if (value && typeof value === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = resolveDeep(index, v, context, depth + 1);
    return o;
  }
  return value;
}

function display(index, token, context) {
  const { steps, final } = chainOf(index, token, context);
  if (!final) return { value: 'unresolved', chain: steps.map((s) => `{${s}}`).join(' → ') };
  const value = formatValue(final.type, resolveDeep(index, final.value, context));
  return { value, chain: steps.length ? [`{${pathKey(token.path)}}`, ...steps.map((s) => `{${s}}`)].join(' → ') : '' };
}

function rowsFor(index, tokens) {
  const contexts = index.contexts;
  return tokens.map((t) => {
    const per = contexts.length ? contexts.map((c) => ({ c, ...display(index, index.get(t.path, c) ?? t, c) })) : [{ c: null, ...display(index, t, null) }];
    const same = per.every((p) => p.value === per[0].value && p.chain === per[0].chain);
    let value;
    let chain;
    if (same) {
      value = code(per[0].value);
      chain = per[0].chain ? code(per[0].chain) : '—';
    } else {
      value = per.map((p) => `${p.c}: ${code(p.value)}`).join('<br>');
      chain = per.map((p) => `${p.c}: ${p.chain ? code(p.chain) : '—'}`).join('<br>');
    }
    return `| ${code(pathKey(t.path))} | ${value} | ${chain} | ${esc(t.description ?? '')} |`;
  });
}

function table(index, tokens) {
  if (tokens.length === 0) return [];
  return ['| Token | Value | Alias chain | Description |', '| --- | --- | --- | --- |', ...rowsFor(index, tokens), ''];
}

/** Every token once: base tokens, plus themed tokens from the default theme. */
function allTokens({ primitives, semantic, themes, defaultTheme }) {
  const list = [...primitives.map((t) => ({ ...t, layer: 'primitive' })), ...semantic.map((t) => ({ ...t, layer: 'semantic' }))];
  if (themes.size > 0) {
    const seen = new Set();
    for (const name of [defaultTheme, ...themes.keys()]) {
      for (const t of themes.get(name) ?? []) {
        const k = pathKey(t.path);
        if (seen.has(k)) continue;
        seen.add(k);
        list.push({ ...t, layer: 'themed' });
      }
    }
  }
  return list.sort((a, b) => comparePaths(a.path, b.path));
}

const isColor = (t) => t.type === 'color';
const isType = (t) => ['fontFamily', 'fontWeight', 'typography'].includes(t.type) || t.path[0] === 'font';

function header(title, project, intro) {
  return [`# ${project ? `${project} ` : ''}${title}`, '', BANNER, '', ...(intro ? [intro, ''] : [])];
}

function themesLine(model) {
  if (model.themes.size === 0) return null;
  return `Themes: ${[...model.themes.keys()].map((t) => (t === model.defaultTheme ? `${t} (default)` : t)).join(', ')}. Tokens that change with the theme show one value per theme.`;
}

export function colorsMarkdown(model, project) {
  const index = createIndex(model);
  const all = allTokens(model).filter(isColor);
  const lines = header('colours', project, `${all.length} colour tokens. Use a semantic colour in designs when one fits; the palette holds the raw values it points at.`);
  const tl = themesLine(model);
  if (tl) lines.push(tl, '');
  const sem = all.filter((t) => t.layer === 'semantic');
  const themed = all.filter((t) => t.layer === 'themed');
  const prim = all.filter((t) => t.layer === 'primitive');
  if (sem.length) lines.push('## Semantic colours', '', ...table(index, sem));
  if (themed.length) lines.push('## Colours that change with the theme', '', ...table(index, themed));
  if (prim.length) lines.push('## Palette', '', ...table(index, prim));
  if (all.length === 0) lines.push('No colour tokens were found in the code.', '');
  return lines.join('\n').replace(/\n+$/, '\n');
}

const TYPE_SECTIONS = [
  ['Font families', (t) => t.type === 'fontFamily'],
  ['Font sizes', (t) => t.path[0] === 'font' && t.path[1] === 'size'],
  ['Font weights', (t) => t.type === 'fontWeight'],
  ['Line heights', (t) => t.path[0] === 'font' && t.path[1] === 'line-height'],
  ['Letter spacing', (t) => t.path[0] === 'font' && t.path[1] === 'letter-spacing'],
  ['Text styles', (t) => t.type === 'typography'],
];

const LAYOUT_SECTIONS = [
  ['Spacing', (t) => t.path[0] === 'space'],
  ['Sizes', (t) => t.path[0] === 'size' || t.path[0] === 'container'],
  ['Breakpoints', (t) => t.path[0] === 'breakpoint'],
  ['Radius', (t) => t.path[0] === 'radius'],
  ['Border widths', (t) => t.path[0] === 'border-width'],
  ['Borders', (t) => t.type === 'border' || t.type === 'strokeStyle'],
  ['Shadows', (t) => t.type === 'shadow'],
  ['Layers (z-index)', (t) => t.path[0] === 'z-index'],
  ['Opacity', (t) => t.path[0] === 'opacity'],
  ['Motion', (t) => ['duration', 'cubicBezier', 'transition'].includes(t.type)],
];

function sectioned(index, tokens, sections) {
  const lines = [];
  const used = new Set();
  for (const [title, test] of sections) {
    const list = tokens.filter((t) => !used.has(t) && test(t));
    list.forEach((t) => used.add(t));
    if (list.length) lines.push(`## ${title}`, '', ...table(index, list));
  }
  const rest = tokens.filter((t) => !used.has(t));
  if (rest.length) lines.push('## Other', '', ...table(index, rest));
  return lines;
}

export function typographyMarkdown(model, project) {
  const index = createIndex(model);
  const all = allTokens(model).filter((t) => !isColor(t) && isType(t));
  const lines = header('typography', project, `${all.length} typography tokens.`);
  const tl = themesLine(model);
  if (tl && all.some((t) => t.layer === 'themed')) lines.push(tl, '');
  lines.push(...sectioned(index, all, TYPE_SECTIONS));
  if (all.length === 0) lines.push('No typography tokens were found in the code.', '');
  return lines.join('\n').replace(/\n+$/, '\n');
}

export function layoutMarkdown(model, project) {
  const index = createIndex(model);
  const all = allTokens(model).filter((t) => !isColor(t) && !isType(t));
  const lines = header('spacing and layout', project, `${all.length} spacing, size, radius, shadow, layer and motion tokens.`);
  const tl = themesLine(model);
  if (tl && all.some((t) => t.layer === 'themed')) lines.push(tl, '');
  lines.push(...sectioned(index, all, LAYOUT_SECTIONS));
  if (all.length === 0) lines.push('No spacing or layout tokens were found in the code.', '');
  return lines.join('\n').replace(/\n+$/, '\n');
}

const KIND_LABEL = {
  'inline-style': 'Inline style',
  color: 'Colour not in the palette',
  spacing: 'Spacing off the scale',
  radius: 'Radius off the scale',
  'font-size': 'Font size off the scale',
  'font-weight': 'Font weight off the scale',
  'font-family': 'Font family not in the tokens',
  shadow: 'Shadow not in the tokens',
  'z-index': 'Layer off the scale',
  'arbitrary-value': 'Tailwind arbitrary value',
};

export function deviationsMarkdown(deviations, project) {
  const lines = header('deviations', project, 'Styles in the code that bypass the design tokens: inline styles and one-off values. They are reported here and never turned into tokens. Fix them in the code; the next sync updates this list.');
  if (deviations.length === 0) {
    lines.push('No deviations found.', '');
    return lines.join('\n').replace(/\n+$/, '\n');
  }
  const files = [...new Set(deviations.map((d) => d.file))];
  lines.push(`${deviations.length} deviation${deviations.length === 1 ? '' : 's'} in ${files.length} file${files.length === 1 ? '' : 's'}.`, '');

  const counts = new Map();
  for (const d of deviations) {
    const k = `${d.kind}\u0000${d.value}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const repeated = [...counts.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (repeated.length) {
    lines.push('## Values used more than once', '', 'Candidates for a new token, or for an existing one.', '', '| Value | Kind | Times | Nearest token |', '| --- | --- | --- | --- |');
    for (const [k, n] of repeated) {
      const [kind, value] = k.split('\u0000');
      const d = deviations.find((x) => x.kind === kind && x.value === value);
      lines.push(`| ${code(value)} | ${KIND_LABEL[kind] ?? kind} | ${n} | ${d.nearest ? code(d.nearest) : '—'} |`);
    }
    lines.push('');
  }
  lines.push('## By file', '');
  for (const f of files) {
    lines.push(`### ${code(f)}`, '', '| Line | Kind | Property | Value | Nearest token |', '| --- | --- | --- | --- | --- |');
    for (const d of deviations.filter((x) => x.file === f)) {
      lines.push(`| ${d.line} | ${KIND_LABEL[d.kind] ?? d.kind} | ${code(d.property)} | ${code(d.value)} | ${d.nearest ? code(d.nearest) : '—'} |`);
    }
    lines.push('');
  }
  return lines.join('\n').replace(/\n+$/, '\n');
}
