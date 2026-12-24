// `tokens extract`: stack discovery, then sources of truth (theme config,
// global CSS and SCSS) before component styles, then tokens, deviations and
// the evidence report. Files are written only after the generated token files
// validate.

import fs from 'node:fs';
import path from 'node:path';
import { resolveSources, walkSources, readText, toPosix } from './walk.mjs';
import { readManifests, discoverStack } from './stack.mjs';
import { extractStylesheet } from './sources/css.mjs';
import { extractTailwindConfig, isTailwindConfigName } from './sources/tailwind.mjs';
import { extractJsTheme, mayHoldTheme } from './sources/js-theme.mjs';
import { vueBlocks, angularComponents, jsxStyleAttributes, htmlInlineStyles } from './sources/frameworks.mjs';
import { parseSource } from './static-eval.mjs';
import { buildModel, layerTokens, rootify } from './model.mjs';
import { buildDocument, toJson, buildResolver } from './serialize.mjs';
import { colorsMarkdown, typographyMarkdown, layoutMarkdown, deviationsMarkdown } from './markdown.mjs';
import { literalTokens, createChecker, sortDeviations } from './deviations.mjs';
import { buildClassIndex, parseClass } from './tailwind-classes.mjs';
import { readPrevious, applyChanges } from './changes.mjs';
import { validateFiles } from './validate.mjs';
import { pathKey } from './names.mjs';
import { UsageError } from './args.mjs';

const STYLE_EXT = new Set(['.css', '.scss']);
const SCRIPT_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const TEMPLATE_EXT = new Set(['.html', '.htm']);

/** Style files that hold the system rather than one component's styles. */
export function isGlobalStyleFile(rel) {
  const name = rel.split('/').pop().toLowerCase();
  if (/\.(component|module)\.(s?css|less)$/.test(name)) return false;
  if (name.startsWith('_')) return true;
  if (/^(styles?|global|globals|main|index|app|theme|themes|tokens|variables|vars|base|reset|root|foundations?)\.s?css$/.test(name)) return true;
  return /(^|\/)(styles?|theme|themes|tokens|design-tokens|variables|abstracts|foundations?|settings|base|global|globals|core|scss|sass|css|design-system)\//i.test(rel);
}

function collectChannelVars(texts) {
  const out = new Map();
  const re = /\b(rgb|rgba|hsl|hsla)\(\s*var\(\s*(--[\w-]+)\s*\)/g;
  for (const t of texts) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(t))) if (!out.has(m[2])) out.set(m[2], m[1].startsWith('hsl') ? 'hsl' : 'rgb');
  }
  return out;
}

const VAR_RE = /var\(\s*(--[\w-]+)/g;
const SCSS_RE = /(?:^|[^\w$-])(?:[\w-]+\.)?(\$[\w-]+)/g;
const MAP_RE = /(?:map-get|map\.get)\(\s*(?:[\w-]+\.)?(\$[\w-]+)\s*,\s*([^)]+)\)/g;

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * @param {{ sources: string[], root?: string, labels?: string[], out?: string, project?: string, dryRun?: boolean, log?: (s:string)=>void }} opts
 */
export function extractTokens(opts) {
  const log = opts.log ?? (() => {});
  if (!opts.sources || opts.sources.length === 0) throw new UsageError('--source is required');
  if (!opts.out && !opts.dryRun) throw new UsageError('--out is required');
  for (const s of opts.sources) {
    let st;
    try {
      st = fs.statSync(s);
    } catch {
      throw new UsageError(`source folder not found: ${s}`);
    }
    if (!st.isDirectory()) throw new UsageError(`source is not a folder: ${s}`);
  }
  if (opts.root && !fs.existsSync(opts.root)) throw new UsageError(`root folder not found: ${opts.root}`);
  const project = opts.project ?? '';

  // ---- 1. stack discovery
  const sources = resolveSources({ sources: opts.sources, root: opts.root ?? null, labels: opts.labels ?? [] });
  const { files, skipped: skippedFiles } = walkSources(sources);
  const dirs = [];
  for (const s of sources) {
    dirs.push({ dir: s.dir, ref: [s.label, toPosix(path.relative(s.base, s.dir))].filter(Boolean).join('/') });
    if (s.base !== s.dir) dirs.push({ dir: s.base, ref: s.label });
  }
  const manifests = readManifests(dirs, files);
  const texts = new Map();
  for (const f of files) texts.set(f.ref, readText(f.abs) ?? '');
  for (const c of manifests.tailwindConfigs) if (!texts.has(c.ref)) texts.set(c.ref, readText(c.abs) ?? '');

  // ---- 2. sources of truth first, then component styles
  const defs = [];
  const unresolved = [];
  const warnings = [];
  const skippedDefs = [];
  const sheets = []; // { file, decls, localScss, global }
  const inline = []; // deviations found without tokens (inline styles)
  const arbitrary = []; // tailwind arbitrary values
  const defaultThemeHints = [];
  const hints = { customProperties: false, twTheme: false, twDirectives: false, twImport: false, jsTheme: false };
  let seq = 0;
  const addDefs = (list, priority) => {
    for (const d of list) defs.push({ ...d, priority, seq: seq++ });
  };
  const addSheet = (text, file, lang, lineOffset, global) => {
    const r = extractStylesheet(text, { file, lang, lineOffset, global });
    warnings.push(...r.warnings);
    skippedDefs.push(...r.skipped);
    if (r.defs.some((d) => d.cssVar)) hints.customProperties = true;
    if (r.twTheme) hints.twTheme = true;
    if (r.twDirectives) hints.twDirectives = true;
    if (r.twImport) hints.twImport = true;
    defaultThemeHints.push(...r.defaultThemeNames);
    for (const d of r.defs) defs.push({ ...d, priority: d.twTheme ? 0 : global ? 1 : 2, seq: seq++ });
    sheets.push({ file, decls: r.decls, localScss: r.localScss });
  };

  const twConfigs = manifests.tailwindConfigs;
  for (const c of twConfigs) {
    const r = extractTailwindConfig(texts.get(c.ref), { file: c.ref });
    addDefs(r.defs, 0);
    unresolved.push(...r.unresolved);
    warnings.push(...r.warnings);
  }

  const templateTexts = [];
  for (const f of files) {
    const text = texts.get(f.ref);
    if (!text) continue;
    if (STYLE_EXT.has(f.ext)) {
      addSheet(text, f.ref, f.ext === '.scss' ? 'scss' : 'css', 0, isGlobalStyleFile(f.rel));
    } else if (f.ext === '.vue') {
      const blocks = vueBlocks(text, f.ref);
      if (!blocks) {
        warnings.push(`${f.ref}: could not parse the Vue component`);
        continue;
      }
      for (const s of blocks.styles) {
        const lang = s.lang === 'scss' ? 'scss' : s.lang && s.lang !== 'css' ? null : 'css';
        if (lang) addSheet(s.content, f.ref, lang, s.line - 1, false);
      }
      if (blocks.template) {
        for (const x of htmlInlineStyles(blocks.template.content, blocks.template.line - 1)) inline.push({ file: f.ref, line: x.line, kind: 'inline-style', property: x.attr, value: x.text, nearest: null });
        templateTexts.push({ file: f.ref, text: blocks.template.content, line: blocks.template.line - 1 });
      }
    } else if (TEMPLATE_EXT.has(f.ext)) {
      for (const x of htmlInlineStyles(text)) inline.push({ file: f.ref, line: x.line, kind: 'inline-style', property: x.attr, value: x.text, nearest: null });
      templateTexts.push({ file: f.ref, text, line: 0 });
    } else if (SCRIPT_EXT.has(f.ext)) {
      if (isTailwindConfigName(f.name)) continue; // already read
      if (/\.(stories|story)\.[cm]?[jt]sx?$/.test(f.name)) continue;
      if (mayHoldTheme(f.rel, text)) {
        const r = extractJsTheme(text, { file: f.ref });
        if (r.found) {
          hints.jsTheme = true;
          addDefs(r.defs, 0);
          unresolved.push(...r.unresolved);
        }
        warnings.push(...r.warnings);
      }
      const angular = text.includes('@Component');
      const jsx = /\.(tsx|jsx|js)$/.test(f.ext) && /style=\{/.test(text);
      if (angular || jsx) {
        let sf;
        try {
          sf = parseSource(f.ref, text);
        } catch {
          continue;
        }
        if (angular) {
          for (const c of angularComponents(sf)) {
            for (const s of c.meta.styles) addSheet(s.content, f.ref, 'scss', s.line - 1, false);
            if (c.meta.template) {
              for (const x of htmlInlineStyles(c.meta.template.content, c.meta.template.line - 1)) inline.push({ file: f.ref, line: x.line, kind: 'inline-style', property: x.attr, value: x.text, nearest: null });
              templateTexts.push({ file: f.ref, text: c.meta.template.content, line: c.meta.template.line - 1 });
            }
          }
        }
        if (jsx) for (const x of jsxStyleAttributes(sf)) inline.push({ file: f.ref, line: x.line, kind: 'inline-style', property: 'style', value: x.text, nearest: null });
      }
      if (/\.(tsx|jsx)$/.test(f.ext) || (f.ext === '.js' && /className=/.test(text))) templateTexts.push({ file: f.ref, text, line: 0 });
    }
  }

  const stack = discoverStack({ files, manifests, hints });
  log(`Stack: styling ${stack.styling.join(', ') || 'none found'}; frameworks ${stack.frameworks.join(', ') || 'none found'}${stack.storybook ? '; Storybook' : ''}.`);
  for (const u of stack.unsupported) warnings.push(`${u} files are not read`);

  // ---- 3. tokens
  defs.sort((a, b) => a.priority - b.priority || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || a.seq - b.seq);
  const channelVars = collectChannelVars([...texts.values()]);
  const model = buildModel(defs, { channelVars });
  unresolved.push(...model.unresolved);
  const layers = layerTokens(model.tokens, { defaultThemeHints });
  const everyToken = [...layers.primitives, ...layers.semantic, ...[...layers.themes.values()].flat()];
  rootify(everyToken);

  // ---- usage, for descriptions
  const tailwind = stack.styling.some((s) => s.startsWith('tailwind'));
  const classIndex = tailwind ? buildClassIndex(everyToken) : new Map();
  const usage = new Map();
  const use = (key, file) => {
    if (!usage.has(key)) usage.set(key, new Set());
    usage.get(key).add(file);
  };
  for (const s of sheets) {
    for (const d of s.decls) {
      const v = d.value;
      for (const m of v.matchAll(VAR_RE)) use(`css:${m[1]}`, s.file);
      for (const m of v.matchAll(MAP_RE)) use(`scssmap:${m[1]}|${m[2].split(',').map((k) => k.trim().replace(/^['"]|['"]$/g, '')).join('.')}`, s.file);
      for (const m of v.matchAll(SCSS_RE)) use(`scss:${m[1]}`, s.file);
    }
    for (const l of s.localScss) {
      for (const m of String(l.value).matchAll(VAR_RE)) use(`css:${m[1]}`, s.file);
      for (const m of String(l.value).matchAll(SCSS_RE)) use(`scss:${m[1]}`, s.file);
    }
  }
  for (const t of templateTexts) {
    for (const m of t.text.matchAll(VAR_RE)) use(`css:${m[1]}`, t.file);
    if (!tailwind) continue;
    const at = (idx) => t.line + t.text.slice(0, idx).split('\n').length;
    const re = /[!\w:/.[\]#%(),-]+/g;
    let m;
    while ((m = re.exec(t.text))) {
      const { utility, arbitrary: isArb } = parseClass(m[0]);
      const p = classIndex.get(utility);
      if (p) use(`path:${pathKey(p)}`, t.file);
      if (isArb && /^-?[a-z][a-z0-9-]*-\[[^\]\s]+\]$/.test(utility) && !/^(data|aria|group|peer|supports|has|min|max)-\[/.test(utility) && /(['"`\s])$/.test(t.text.slice(m.index - 1, m.index) || ' ')) {
        arbitrary.push({ file: t.file, line: at(m.index), kind: 'arbitrary-value', property: utility.replace(/-\[.*$/, ''), value: m[0], nearest: null });
      }
    }
  }
  for (const t of everyToken) {
    if (t.carried) continue;
    const p = t.provenance ?? {};
    const filesUsing = new Set();
    const addAll = (k) => (usage.get(k) ?? new Set()).forEach((f) => filesUsing.add(f));
    if (p.cssVar) addAll(`css:${p.cssVar}`);
    if (p.scssVar && !p.scssMapKey) addAll(`scss:${p.scssVar}`);
    if (p.scssVar && p.scssMapKey) addAll(`scssmap:${p.scssVar}|${p.scssMapKey}`);
    addAll(`path:${pathKey(t.path)}`);
    const list = [...filesUsing].sort();
    if (list.length === 0) t.description = 'Not used directly in the scanned code.';
    else {
      const shown = list.slice(0, 4).join(', ');
      t.description = `Used in ${plural(list.length, 'file')}: ${shown}${list.length > 4 ? ` and ${list.length - 4} more` : ''}.`;
    }
  }

  // ---- 4. deviations
  const checker = createChecker(literalTokens(layers));
  const deviations = [...inline, ...arbitrary];
  for (const s of sheets) {
    for (const d of s.decls) for (const x of checker.checkDecl(d.prop, d.value)) deviations.push({ file: s.file, line: d.line, ...x });
    for (const l of s.localScss) for (const x of checker.checkLocalScss(l.name, l.value)) deviations.push({ file: s.file, line: l.line, ...x });
  }
  const devs = sortDeviations(dedupe(deviations));

  // ---- 5. changes since the last sync
  const tokensDir = opts.out ? path.join(opts.out, 'tokens') : null;
  const prev = tokensDir ? readPrevious(tokensDir) : { primitives: [], semantic: [], themes: new Map(), exists: false };
  const changes = applyChanges(layers, prev);

  // ---- 6. documents
  const themeNames = layers.themes.size ? [layers.defaultTheme, ...[...layers.themes.keys()].filter((n) => n !== layers.defaultTheme).sort()] : [];
  const outFiles = new Map();
  outFiles.set('tokens/primitives.tokens.json', toJson(buildDocument(layers.primitives)));
  outFiles.set('tokens/semantic.tokens.json', toJson(buildDocument(layers.semantic)));
  for (const name of themeNames) outFiles.set(`tokens/themes/${name}.tokens.json`, toJson(buildDocument(layers.themes.get(name))));
  outFiles.set('tokens/product.resolver.json', toJson(buildResolver({ themes: themeNames, defaultTheme: layers.defaultTheme })));
  const mdModel = { primitives: layers.primitives, semantic: layers.semantic, themes: new Map(themeNames.map((n) => [n, layers.themes.get(n)])), defaultTheme: layers.defaultTheme };
  outFiles.set('colors.md', colorsMarkdown(mdModel, project));
  outFiles.set('typography.md', typographyMarkdown(mdModel, project));
  outFiles.set('spacing-and-layout.md', layoutMarkdown(mdModel, project));
  outFiles.set('deviations.md', deviationsMarkdown(devs, project));

  // ---- 7. evidence: validate before writing
  const tokenFiles = new Map([...outFiles].filter(([k]) => k.startsWith('tokens/')).map(([k, v]) => [k.slice('tokens/'.length), v]));
  const validation = validateFiles(tokenFiles);

  const counts = {};
  const seenPaths = new Set();
  for (const t of everyToken.concat(layers.primitives, layers.semantic, ...layers.themes.values())) {
    const k = pathKey(t.path);
    if (seenPaths.has(k)) continue;
    seenPaths.add(k);
    counts[t.type] = (counts[t.type] ?? 0) + 1;
  }
  const sortedCounts = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
  const written = [];
  if (!opts.dryRun && validation.ok) {
    for (const [rel, content] of outFiles) {
      const abs = path.join(opts.out, ...rel.split('/'));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      written.push(rel);
    }
    // theme files from an earlier sync whose theme is gone
    const themesDir = path.join(opts.out, 'tokens', 'themes');
    let existing = [];
    try {
      existing = fs.readdirSync(themesDir).filter((n) => n.endsWith('.tokens.json'));
    } catch {
      // none
    }
    for (const n of existing) if (!themeNames.includes(n.replace(/\.tokens\.json$/, ''))) fs.rmSync(path.join(themesDir, n));
    try {
      if (fs.readdirSync(themesDir).length === 0) fs.rmdirSync(themesDir);
    } catch {
      // none
    }
  }

  const report = {
    ok: validation.ok,
    stack: { styling: stack.styling, frameworks: stack.frameworks, storybook: stack.storybook, unsupported: stack.unsupported, configFiles: stack.configFiles, files: stack.files },
    counts: sortedCounts,
    tokens: { primitives: layers.primitives.length, semantic: layers.semantic.length, themed: new Set([...layers.themes.values()].flat().map((t) => pathKey(t.path))).size },
    themes: themeNames,
    defaultTheme: layers.defaultTheme,
    deviations: devs.length,
    deviationsByKind: countBy(devs, (d) => d.kind),
    changes,
    files: dryRunList(opts.dryRun, written, outFiles),
    written: !opts.dryRun && validation.ok,
    errors: validation.errors,
    unresolved: sortBySource(unresolved),
    conflicts: model.conflicts.sort((a, b) => (a.path < b.path ? -1 : 1)),
    skipped: { definitions: skippedDefs.map((s) => ({ source: `${s.file}:${s.line}`, name: s.name, reason: s.reason })), secretLikeFiles: skippedFiles.secrets, largeFiles: skippedFiles.large },
    warnings: [...new Set(warnings)].sort(),
  };

  const total = Object.values(sortedCounts).reduce((a, b) => a + b, 0);
  log(`Tokens: ${total} (${Object.entries(sortedCounts).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}); ${layers.primitives.length} primitives, ${layers.semantic.length} semantic${themeNames.length ? `, themes ${themeNames.join(', ')}` : ''}.`);
  log(`Deviations: ${devs.length}. Unresolved values: ${report.unresolved.length}. Changes: ${changes.added.length} added, ${changes.changed.length} changed, ${changes.removed.length} removed.`);
  if (!validation.ok) log(`The generated token files do not validate (${validation.errors.length} errors); nothing was written.`);
  else if (opts.dryRun) log('Dry run: nothing was written.');
  else log(`Wrote ${written.length} files to ${opts.out}.`);
  return report;
}

function dryRunList(dryRun, written, outFiles) {
  return dryRun ? [...outFiles.keys()] : written;
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((d) => {
    const k = `${d.file}|${d.line}|${d.kind}|${d.property}|${d.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function countBy(list, fn) {
  const out = {};
  for (const x of list) out[fn(x)] = (out[fn(x)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function sortBySource(list) {
  const key = (u) => {
    const m = /^(.*):(\d+)$/.exec(u.source);
    return m ? [m[1], Number(m[2])] : [u.source, 0];
  };
  return [...list].sort((a, b) => {
    const [fa, la] = key(a);
    const [fb, lb] = key(b);
    return fa < fb ? -1 : fa > fb ? 1 : la - lb || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  });
}

