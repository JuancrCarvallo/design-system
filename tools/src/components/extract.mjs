// `components extract`: finds Angular, React and Vue components and their
// Storybook stories, maps their styles to tokens through the tokens'
// provenance, and writes one note per component.

import fs from 'node:fs';
import path from 'node:path';
import { resolveSources, walkSources, readText } from '../tokens/walk.mjs';
import { parseSource } from '../tokens/static-eval.mjs';
import { flattenDoc } from '../tokens/changes.mjs';
import { buildClassIndex } from '../tokens/tailwind-classes.mjs';
import { comparePaths } from '../tokens/serialize.mjs';
import { formatValue } from '../tokens/values.mjs';
import { isAlias } from '../tokens/model.mjs';
import { UsageError } from '../tokens/args.mjs';
import { analyzeAngular } from './angular.mjs';
import { analyzeReact } from './react.mjs';
import { analyzeVue } from './vue.mjs';
import { analyzeStories, isStoryFile } from './storybook.mjs';
import { analyzeStyleText, analyzeTemplate, analyzeJsx, emptyFacts, sortStates, stateOf } from './styles.mjs';
import { unionValues, isBooleanType } from './ts-util.mjs';
import { renderNote, kebab, ownedPart, usedInSection, readFrontMatter, REMOVED_MARKER } from './note.mjs';

const VARIANT_PROPS = ['variant', 'appearance', 'kind', 'intent', 'severity', 'tone', 'color', 'type', 'theme', 'look', 'shape', 'mode', 'emphasis', 'status'];
const SIZE_PROPS = ['size', 'density'];
const SIZE_WORDS = new Set(['xs', 'sm', 'md', 'lg', 'xl', '2xl', 'xxl', 'small', 'medium', 'large', 'compact', 'comfortable', 'dense']);
const GENERIC_STORIES = new Set(['default', 'basic', 'playground', 'overview', 'docs', 'example', 'examples', 'all', 'template', 'primary-story', 'base', 'simple', 'standard', 'usage', 'showcase', 'variants', 'states', 'sizes']);
const SKIP_SCRIPT = /\.(test|spec|e2e|cy|stories|story)\.[cm]?[jt]sx?$|\.d\.ts$/;
const STYLE_IMPORT = /\.(css|scss)$/;

/** Words in a prop name whose string default may be a credential (`apiKey`, `auth_token`, `clientSecret`). */
const SECRET_WORDS = new Set(['key', 'apikey', 'token', 'secret', 'password', 'passwd', 'pwd', 'passphrase', 'auth', 'authorization', 'credential', 'credentials', 'dsn', 'webhook', 'bearer', 'cookie', 'signature', 'salt', 'private']);
export const REDACTED = '<redacted>';

/** A long string that looks like a key or hash rather than a design value. */
export function looksLikeSecret(s) {
  if (typeof s !== 'string' || s.length < 24 || !/^[A-Za-z0-9_\-+/=]+$/.test(s)) return false;
  if (/^[0-9a-f]{32,}$/i.test(s)) return true;
  return s.length >= 32 ? /[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s) : /^[A-Za-z0-9]+$/.test(s) && /[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s);
}

/** A prop's default as a note may show it: string defaults of credential-like props, or that look like keys, are redacted. */
export function safeDefault(name, value) {
  if (typeof value !== 'string' || value === '') return value;
  if (kebab(name).split('-').some((w) => SECRET_WORDS.has(w)) || looksLikeSecret(value)) return REDACTED;
  return value;
}

/** Token lookup built from the token files' provenance. */
export function loadTokens(dir) {
  const files = [];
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
      else if (e.name.endsWith('.tokens.json')) files.push(abs);
    }
  };
  visit(dir);
  let defaultTheme = null;
  try {
    const resolver = fs.readdirSync(dir).find((n) => n.endsWith('.resolver.json'));
    if (resolver) {
      const r = JSON.parse(fs.readFileSync(path.join(dir, resolver), 'utf8'));
      defaultTheme = r?.modifiers?.theme?.default ?? null;
    }
  } catch {
    // no resolver
  }
  const byCss = new Map();
  const byScss = new Map();
  const byScssMap = new Map();
  const base = new Map();
  const themed = new Map();
  const all = [];
  for (const abs of files) {
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch {
      continue;
    }
    const rel = path.relative(dir, abs).split(path.sep).join('/');
    const theme = rel.startsWith('themes/') ? rel.slice('themes/'.length).replace(/\.tokens\.json$/, '') : null;
    for (const t of flattenDoc(doc)) {
      const key = t.path.join('.');
      all.push(t);
      if (theme === null) base.set(key, t);
      else if (theme === defaultTheme || (!defaultTheme && !themed.has(key))) themed.set(key, t);
      const p = t.provenance ?? {};
      if (p.cssVar && !byCss.has(p.cssVar)) byCss.set(p.cssVar, t.path);
      if (p.scssVar && !p.scssMapKey && !byScss.has(p.scssVar)) byScss.set(p.scssVar, t.path);
      if (p.scssVar && p.scssMapKey && !byScssMap.has(`${p.scssVar}|${p.scssMapKey}`)) byScssMap.set(`${p.scssVar}|${p.scssMapKey}`, t.path);
    }
  }
  const lookup = new Map([...base, ...themed]);
  const display = (pathArr) => {
    let t = lookup.get(pathArr.join('.'));
    const seen = new Set();
    while (t && isAlias(t.value)) {
      const k = t.value.$alias.join('.');
      if (seen.has(k)) return null;
      seen.add(k);
      t = lookup.get(k);
    }
    if (!t || !t.type) return null;
    return formatValue(t.type, t.value);
  };
  return { byCss, byScss, byScssMap, classIndex: buildClassIndex(all), display, count: all.length };
}

function insideAny(abs, bases) {
  return bases.some((b) => {
    const rel = path.relative(b, abs);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

/**
 * @param {{ sources: string[], tokens?: string, out?: string, labels?: string[], root?: string, dryRun?: boolean, log?: (s:string)=>void }} opts
 */
export function extractComponents(opts) {
  const log = opts.log ?? (() => {});
  if (!opts.sources || opts.sources.length === 0) throw new UsageError('--source is required');
  if (!opts.out && !opts.dryRun) throw new UsageError('--out is required');
  if (!opts.tokens) throw new UsageError('--tokens is required');
  for (const s of opts.sources) {
    if (!fs.existsSync(s) || !fs.statSync(s).isDirectory()) throw new UsageError(`source folder not found: ${s}`);
  }
  if (!fs.existsSync(opts.tokens) || !fs.statSync(opts.tokens).isDirectory()) throw new UsageError(`tokens folder not found: ${opts.tokens}`);

  const tokens = loadTokens(opts.tokens);
  const sources = resolveSources({ sources: opts.sources, root: opts.root ?? null, labels: opts.labels ?? [] });
  const bases = [...new Set(sources.map((s) => s.base))];
  const { files } = walkSources(sources);
  const byAbs = new Map(files.map((f) => [f.abs, f]));
  const warnings = [];
  const textOf = (f) => readText(f.abs) ?? '';
  const resolveRel = (fromFile, rel) => {
    const abs = path.resolve(path.dirname(fromFile.abs), rel);
    if (!insideAny(abs, bases)) return null;
    return byAbs.get(abs) ?? null;
  };

  const components = [];
  const storyFiles = [];
  for (const f of files) {
    const text = textOf(f);
    if (!text) continue;
    if (isStoryFile(f.name)) {
      try {
        const s = analyzeStories(parseSource(f.ref, text));
        if (s) storyFiles.push({ file: f, ...s });
      } catch (err) {
        warnings.push(`${f.ref}: could not read stories (${err.message})`);
      }
      continue;
    }
    if (f.ext === '.vue') {
      const v = analyzeVue(text, f.ref);
      if (!v) {
        warnings.push(`${f.ref}: could not parse the Vue component`);
        continue;
      }
      const facts = emptyFacts();
      const styleFiles = [];
      for (const s of v.blocks.styles) {
        if (s.attrs?.src) {
          const sf = resolveRel(f, s.attrs.src);
          if (sf) {
            analyzeStyleText(textOf(sf), facts, sf.ref);
            styleFiles.push(sf.ref);
          }
        } else analyzeStyleText(s.content, facts, f.ref);
      }
      if (v.blocks.template) analyzeTemplate(v.blocks.template.content, facts);
      components.push({ name: v.name, framework: 'vue', file: f, line: v.line, props: v.props, types: v.types, deprecated: v.deprecated, facts, styleFiles: [f.ref, ...styleFiles] });
      continue;
    }
    if (!/\.([cm]?[jt]sx?)$/.test(f.ext) || SKIP_SCRIPT.test(f.name)) continue;
    const isAngular = text.includes('@Component');
    const mayBeReact = /\.(tsx|jsx)$/.test(f.ext) || (/\.(js|mjs|cjs)$/.test(f.ext) && /(<[A-Za-z][^>]*>|createElement\()/.test(text));
    if (!isAngular && !mayBeReact) continue;
    let sf;
    try {
      sf = parseSource(f.ref, text);
    } catch (err) {
      warnings.push(`${f.ref}: could not parse (${err.message})`);
      continue;
    }
    if (isAngular) {
      for (const c of analyzeAngular(sf)) {
        const facts = emptyFacts();
        const styleFiles = [];
        for (const s of c.meta.styles) analyzeStyleText(s.content, facts, f.ref);
        if (c.meta.styles.length) styleFiles.push(f.ref);
        for (const url of c.meta.styleUrls) {
          const sfile = resolveRel(f, url);
          if (sfile) {
            analyzeStyleText(textOf(sfile), facts, sfile.ref);
            styleFiles.push(sfile.ref);
          } else warnings.push(`${f.ref}: style file ${url} is outside the scanned folders or missing`);
        }
        if (c.meta.template) analyzeTemplate(c.meta.template.content, facts);
        else if (c.meta.templateUrl) {
          const tf = resolveRel(f, c.meta.templateUrl);
          if (tf) analyzeTemplate(textOf(tf), facts);
          else warnings.push(`${f.ref}: template ${c.meta.templateUrl} is outside the scanned folders or missing`);
        }
        components.push({ name: c.name, framework: 'angular', file: f, line: c.line, selector: c.selector, props: c.props, types: c.types, deprecated: c.deprecated, facts, styleFiles });
      }
    }
    if (mayBeReact && !isAngular) {
      const found = analyzeReact(sf, f.ref);
      const imports = [];
      for (const stmt of sf.statements) {
        if (stmt.moduleSpecifier && STYLE_IMPORT.test(stmt.moduleSpecifier.text ?? '') && /^\.\.?\//.test(stmt.moduleSpecifier.text)) imports.push(stmt.moduleSpecifier.text);
      }
      for (const c of found) {
        const facts = emptyFacts();
        const styleFiles = [];
        for (const imp of imports) {
          const sfile = resolveRel(f, imp);
          if (sfile) {
            analyzeStyleText(textOf(sfile), facts, sfile.ref);
            styleFiles.push(sfile.ref);
          }
        }
        analyzeJsx(found.length === 1 ? sf : c.node, sf, facts);
        facts.root = c.root ?? facts.root;
        components.push({ name: c.name, framework: 'react', file: f, line: c.line, props: c.props, types: c.types, deprecated: c.deprecated, facts, styleFiles });
      }
    }
  }

  // ---- stories: link each story file to a component
  for (const s of storyFiles) {
    let target = null;
    if (s.componentImport && /^\.\.?\//.test(s.componentImport)) {
      const abs = path.resolve(path.dirname(s.file.abs), s.componentImport);
      target = components.find((c) => c.file.abs.replace(/\.[^.\/]+$/, '') === abs.replace(/\.[^.\/]+$/, '') && (!s.component || c.name === s.component)) ?? components.find((c) => c.file.abs.replace(/\.[^.\/]+$/, '') === abs.replace(/\/index$/, '').replace(/\.[^.\/]+$/, ''));
    }
    if (!target && s.component) target = components.find((c) => c.name === s.component);
    if (!target && s.title) {
      const last = s.title.split('/').pop().replace(/\s+/g, '');
      target = components.find((c) => c.name.toLowerCase() === last.toLowerCase());
    }
    if (!target) {
      warnings.push(`${s.file.ref}: stories for an unknown component`);
      continue;
    }
    target.stories = [...(target.stories ?? []), ...s.stories];
    target.storyFile = target.storyFile ?? s.file.ref;
    target.storyArgs = [...(target.storyArgs ?? []), s.args, ...s.stories.map((x) => x.args)];
    target.argOptions = { ...(target.argOptions ?? {}), ...s.argOptions };
  }

  // ---- build each note
  const notes = components.map((c) => describe(c, tokens));
  notes.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.source < b.source ? -1 : 1));
  const used = new Map();
  for (const n of notes) {
    let fileName = `${kebab(n.name) || 'component'}.md`;
    if (used.has(fileName)) fileName = `${kebab(n.name)}-${n.framework}.md`;
    let i = 2;
    while (used.has(fileName)) fileName = `${kebab(n.name)}-${i++}.md`;
    used.set(fileName, n);
    n.fileName = fileName;
  }

  // ---- changes and writing
  const out = opts.out ?? null;
  const existing = new Map();
  if (out && fs.existsSync(out)) {
    for (const name of fs.readdirSync(out).filter((n) => n.endsWith('.md')).sort()) {
      const text = fs.readFileSync(path.join(out, name), 'utf8');
      if (readFrontMatter(text)?.name !== undefined) existing.set(name, text);
    }
  }
  const changes = { added: [], removed: [], changed: [] };
  const writes = new Map();
  const deletes = [];
  for (const n of notes) {
    const prev = existing.get(n.fileName);
    const text = renderNote(n, { usedIn: prev ? usedInSection(prev) : null });
    if (!prev) changes.added.push(n.name);
    else if (ownedPart(prev) !== ownedPart(text)) changes.changed.push(n.name);
    writes.set(n.fileName, text);
  }
  for (const [name, text] of existing) {
    if (writes.has(name)) continue;
    const fm = readFrontMatter(text);
    changes.removed.push(fm.name);
    if (text.includes(REMOVED_MARKER)) deletes.push(name);
    else {
      // keep it one more sync, marked as deprecated
      const marked = text
        .replace(/^status: .*$/m, 'status: deprecated')
        .replace(/\n## Purpose\n\n/, `\n## Purpose\n\n${REMOVED_MARKER}\nThis component is no longer found in the code. The note is removed on the next sync.\n\n`);
      writes.set(name, marked);
    }
  }
  const written = [];
  if (!opts.dryRun) {
    fs.mkdirSync(out, { recursive: true });
    for (const [name, text] of [...writes.entries()].sort()) {
      fs.writeFileSync(path.join(out, name), text);
      written.push(name);
    }
    for (const name of deletes) fs.rmSync(path.join(out, name));
  }
  const frameworks = [...new Set(notes.map((n) => n.framework))].sort();
  for (const k of Object.keys(changes)) changes[k].sort();
  log(`Components: ${notes.length} (${frameworks.join(', ') || 'none'}); ${changes.added.length} added, ${changes.changed.length} changed, ${changes.removed.length} removed.`);
  if (tokens.count === 0) log('No tokens were found in --tokens; component notes list no tokens.');
  return {
    count: notes.length,
    frameworks,
    components: notes.map((n) => n.name),
    notes: notes.map((n) => ({ name: n.name, file: n.fileName, framework: n.framework, source: n.source, variants: n.variants.length, states: n.states.length, tokens: n.tokens.length })),
    changes,
    files: opts.dryRun ? [...writes.keys()].sort() : written,
    deleted: opts.dryRun ? [] : deletes.sort(),
    warnings: [...new Set(warnings)].sort(),
  };
}

/** Turns what was read about a component into the note's data. */
function describe(c, tokens) {
  const f = c.facts;
  const types = c.types ?? new Map();
  const props = (c.props ?? []).map((p) => ({ ...p, values: p.values ?? (p.typeNode ? unionValues(p.typeNode, types) : null) }));

  // variants
  let variantProp = null;
  for (const name of VARIANT_PROPS) {
    const p = props.find((x) => x.name === name && x.values && x.values.length >= 2);
    if (p) {
      variantProp = p;
      break;
    }
  }
  const variants = [];
  const addVariant = (v) => {
    const k = String(v);
    if (!variants.some((x) => x.toLowerCase() === k.toLowerCase())) variants.push(k);
  };
  if (variantProp) variantProp.values.forEach(addVariant);
  if (variantProp) {
    for (const args of c.storyArgs ?? []) if (args && typeof args[variantProp.name] === 'string' && !looksLikeSecret(args[variantProp.name])) addVariant(args[variantProp.name]);
    for (const o of (c.argOptions ?? {})[variantProp.name] ?? []) addVariant(o);
  }
  for (const m of [...f.modifiers].sort()) if (!stateOf(m) && !SIZE_WORDS.has(m)) addVariant(m);
  for (const s of c.stories ?? []) {
    const k = kebab(s.exportName);
    if (stateOf(k) || GENERIC_STORIES.has(k) || SIZE_WORDS.has(k)) continue;
    if (variants.some((v) => v.toLowerCase() === k)) continue;
    const args = s.args ?? {};
    if (Object.keys(args).some((a) => typeof args[a] === 'boolean' && stateOf(a))) continue;
    addVariant(k);
  }

  // sizes
  let sizes = null;
  for (const name of SIZE_PROPS) {
    const p = props.find((x) => x.name === name && x.values && x.values.length >= 2);
    if (p) {
      sizes = { prop: p.name, values: p.values };
      break;
    }
  }

  // states
  const states = ['default', ...f.states];
  for (const m of f.modifierStates) {
    if (variants.some((v) => v.toLowerCase() === m.toLowerCase())) continue;
    states.push(stateOf(m));
  }
  for (const p of props) {
    const s = stateOf(p.name);
    if (s && (p.type === 'boolean' || (p.typeNode && isBooleanType(p.typeNode, types)))) states.push(s);
  }
  for (const s of c.stories ?? []) {
    const st = stateOf(kebab(s.exportName));
    if (st) states.push(st);
    for (const [k, v] of Object.entries(s.args ?? {})) if (v === true && stateOf(k)) states.push(stateOf(k));
  }

  // tokens
  const found = new Map();
  const add = (p) => {
    if (p) found.set(p.join('.'), p);
  };
  for (const v of f.refs.css) add(tokens.byCss.get(v));
  for (const v of f.refs.scss) add(tokens.byScss.get(v));
  for (const v of f.refs.scssMap) add(tokens.byScssMap.get(v));
  for (const cls of f.classes) add(tokens.classIndex.get(cls));
  const tokenPaths = [...found.values()].sort(comparePaths);

  const source = c.file.ref;
  const interactiveRoles = ['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'option', 'slider', 'textbox', 'combobox', 'searchbox', 'spinbutton'];
  const interactive = ['button', 'a', 'input', 'select', 'textarea'].includes(f.root) || [...f.roles].some((r) => interactiveRoles.includes(r)) || f.clickableWithoutRole > 0;
  return {
    name: c.name,
    status: c.deprecated ? 'deprecated' : 'stable',
    source,
    framework: c.framework,
    selector: c.selector ?? null,
    tokens: tokenPaths.map((p) => `{${p.join('.')}}`),
    tokenRows: tokenPaths.map((p) => ({ alias: `{${p.join('.')}}`, value: tokens.display(p) })),
    variants,
    variantProp: variantProp ? variantProp.name : null,
    sizes,
    states: sortStates(states),
    props: props.map((p) => ({ name: p.name, type: p.type ?? 'unknown', default: safeDefault(p.name, p.default), required: !!p.required })),
    stories: c.stories ?? [],
    storyFile: c.storyFile ?? null,
    root: f.root,
    parts: [...f.elements].sort(),
    styleFiles: [...new Set(c.styleFiles)].sort(),
    aria: [...f.aria].sort(),
    roles: [...f.roles].sort(),
    focusStyle: f.focusStyle,
    interactive,
    disabledAttr: f.disabledAttr,
    clickableWithoutRole: f.clickableWithoutRole,
    imgWithoutAlt: f.imgWithoutAlt,
  };
}
