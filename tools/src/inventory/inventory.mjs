// Builds inventory.json from a project repo: designs.json, each design's build manifest,
// the component notes and the token files. Pure reads; the CLI writes the results.

import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import {
  ContentError,
  compareText,
  isSafeRelative,
  joinPosix,
  kebab,
  publishPathOf,
  readJson,
  stripBom,
} from './common.mjs';
import { fillUsedIn, usedInLines } from './used-in.mjs';

export const INVENTORY_SCHEMA = 1;
const COMPONENTS_DIR = 'guidelines/components';
const TOKENS_DIR = 'guidelines/tokens';
const NOT_COMPONENTS = new Set(['readme.md', 'index.md']);

// Re-exported for callers that match names the same way.
export { kebab };

/** Whether a manifest import names a component: case-insensitive, on the name or its kebab form. */
export function importMatches(imported, componentName) {
  const base = String(imported ?? '')
    .split('/')
    .pop()
    .replace(/\.dc\.html$/i, '');
  if (base === '' || !componentName) return false;
  if (base.toLowerCase() === String(componentName).toLowerCase()) return true;
  const k = kebab(base);
  return k !== '' && k === kebab(componentName);
}

/** The artboard part of a Claude Design link: path without .dc.html, other characters as '-'. */
export function artboardSlug(artboardPath) {
  return String(artboardPath ?? '')
    .replace(/\.dc\.html$/i, '')
    .replace(/[^A-Za-z0-9_-]/gu, '-');
}

export function artboardUrl(canvas, artboardPath) {
  if (typeof canvas !== 'string' || canvas.trim() === '') return null;
  return `${canvas.trim().split('#')[0]}#artboard-${artboardSlug(artboardPath)}`;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Reads the project repo and returns
 * `{ inventory, notes: [{ rel, text }], publishPath, warnings }`, where `notes` holds the
 * component notes with their Used in section filled (unchanged notes included).
 */
export function buildInventory(repo) {
  const warnings = [];
  const config = readJson(repo, 'design-system.json', { required: true });
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new ContentError('design-system.json must hold a JSON object');
  }
  const publishPath = publishPathOf(config);
  const registry = readJson(repo, 'designs.json', { fallback: { designs: [] } });
  const entries = registry && Array.isArray(registry.designs) ? registry.designs : null;
  if (!entries) throw new ContentError('designs.json must hold { "designs": [ … ] }');

  const designs = readDesigns(repo, entries, publishPath, warnings);
  const { components, notes } = readComponents(repo, designs, warnings);

  const guidelines = config.guidelines && typeof config.guidelines === 'object' ? config.guidelines : {};
  const sources = Array.isArray(guidelines.sources) ? guidelines.sources : [];

  const inventory = {
    schema: INVENTORY_SCHEMA,
    project: typeof config.project === 'string' ? config.project : null,
    designs,
    components: components.map(({ uses, ...c }) => c),
    guidelines: {
      tokenCounts: countTokens(repo, warnings),
      sources: sources.map((s) => ({
        repo: s && typeof s.repo === 'string' ? s.repo : null,
        lastSync: s && s.lastSync !== undefined ? s.lastSync : null,
      })),
      designSystem: guidelines.designSystem ?? null,
    },
  };
  return { inventory, notes, publishPath, warnings };
}

function readDesigns(repo, entries, publishPath, warnings) {
  const seen = new Set();
  const designs = entries.map((entry, i) => {
    if (!entry || typeof entry !== 'object') throw new ContentError(`designs.json: design ${i + 1} is not an object`);
    const id = entry.id;
    if (typeof id !== 'string' || !SAFE_ID.test(id)) {
      throw new ContentError(`designs.json: design ${i + 1} needs an "id" usable as a folder name (got ${JSON.stringify(id)})`);
    }
    if (seen.has(id)) throw new ContentError(`designs.json: the id "${id}" is used twice`);
    seen.add(id);
    if (entry.status !== 'published' && entry.status !== 'draft') {
      warnings.push(`designs.json: "${id}" has status ${JSON.stringify(entry.status ?? null)}; expected "published" or "draft"`);
    }

    const designDir = joinPosix(publishPath, id);
    const manifestRel = `${designDir}/build-manifest.json`;
    const manifest = readJson(repo, manifestRel, { fallback: null });
    if (manifest !== null && (typeof manifest !== 'object' || !Array.isArray(manifest.screens))) {
      throw new ContentError(`${manifestRel} must hold an object with a "screens" list`);
    }
    if (!manifest && entry.status === 'published') {
      warnings.push(`"${id}" is published but has no ${manifestRel}; it is listed without screens`);
    }

    const canvas = typeof entry.canvas === 'string' ? entry.canvas : null;
    const screens = manifest ? manifest.screens.map((s, j) => readScreen(repo, s, j, designDir, canvas, manifestRel, warnings)) : [];

    return {
      id,
      title: str(entry.title) ?? str(manifest && manifest.title) ?? id,
      group: str(entry.group),
      status: entry.status ?? null,
      canvas,
      entry: str(entry.entry) ?? str(manifest && manifest.entry),
      lastVersion: entry.lastVersion ?? null,
      builtWith: entry.builtWith ?? (manifest && manifest.pluginVersion) ?? null,
      lastPublished: entry.lastPublished ?? null,
      screens,
    };
  });

  // Sorted by group (ungrouped last), then title, then id.
  return designs.sort((a, b) => {
    if ((a.group === null) !== (b.group === null)) return a.group === null ? 1 : -1;
    return compareText(a.group, b.group) || compareText(a.title, b.title) || compareText(a.id, b.id);
  });
}

function readScreen(repo, s, j, designDir, canvas, manifestRel, warnings) {
  if (!s || typeof s !== 'object') throw new ContentError(`${manifestRel}: screen ${j + 1} is not an object`);
  const artboardPath = str(s.path);
  const name = str(s.name) ?? (artboardPath ? artboardPath.replace(/\.dc\.html$/i, '').replace(/\//g, '-') : `screen-${j + 1}`);

  let html = null;
  let thumb = null;
  if (isSafeRelative(s.html)) {
    html = `${designDir}/${s.html}`;
    const thumbRel = `${designDir}/thumbs/${path.posix.basename(s.html).replace(/\.html?$/i, '')}.webp`;
    if (fs.existsSync(path.join(repo, ...thumbRel.split('/')))) thumb = thumbRel;
  } else if (s.html !== undefined && s.html !== null) {
    warnings.push(`${manifestRel}: screen "${name}" has an unusable html path; it is listed without a page`);
  }

  return {
    name,
    path: artboardPath,
    title: str(s.title) ?? name,
    page: s.page ?? null,
    kind: str(s.kind) ?? 'screen',
    html,
    thumb,
    artboardUrl: artboardPath ? artboardUrl(canvas, artboardPath) : null,
    imports: Array.isArray(s.imports) ? s.imports.filter((x) => typeof x === 'string') : [],
  };
}

function readComponents(repo, designs, warnings) {
  const dir = path.join(repo, ...COMPONENTS_DIR.split('/'));
  let files = [];
  try {
    files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md') && !NOT_COMPONENTS.has(d.name.toLowerCase()))
      .map((d) => d.name)
      .sort(compareText);
  } catch {
    return { components: [], notes: [] };
  }

  const found = [];
  for (const file of files) {
    const rel = `${COMPONENTS_DIR}/${file}`;
    const text = stripBom(fs.readFileSync(path.join(dir, file), 'utf8'));
    const meta = frontMatter(text, rel, warnings);
    if (!meta) continue;
    const name = str(meta.name) ?? file.replace(/\.md$/i, '');
    found.push({
      name,
      status: str(meta.status),
      note: rel,
      source: str(meta.source),
      framework: str(meta.framework),
      usedIn: [],
      uses: [],
      text,
    });
  }
  found.sort((a, b) => compareText(a.name, b.name) || compareText(a.note, b.note));

  // usedIn: every screen whose imports name the component, in inventory order.
  for (const design of designs) {
    for (const screen of design.screens) {
      for (const c of found) {
        if (!screen.imports.some((imp) => importMatches(imp, c.name))) continue;
        c.usedIn.push({ design: design.id, screen: screen.name });
        c.uses.push({ designTitle: design.title, screenName: screen.name, html: screen.html, artboardUrl: screen.artboardUrl });
      }
    }
  }

  const notes = found.map((c) => ({ rel: c.note, text: fillUsedIn(c.text, usedInLines(c.uses, c.note)) }));
  return { components: found.map(({ text, ...c }) => c), notes };
}

function frontMatter(text, rel, warnings) {
  const m = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/.exec(text);
  if (!m) {
    warnings.push(`${rel} has no front matter; it is not listed as a component`);
    return null;
  }
  let meta;
  try {
    meta = YAML.parse(m[1]);
  } catch (err) {
    warnings.push(`${rel}: the front matter does not parse (${err.message.split('\n')[0]}); it is not listed`);
    return null;
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    warnings.push(`${rel}: the front matter is not a mapping; it is not listed`);
    return null;
  }
  return meta;
}

/** Counts tokens by type across guidelines/tokens/**\/*.tokens.json; a path defined twice (themes) counts once. */
function countTokens(repo, warnings) {
  const dir = path.join(repo, ...TOKENS_DIR.split('/'));
  let files;
  try {
    files = fs
      .readdirSync(dir, { recursive: true })
      .map((f) => String(f).split(path.sep).join('/'))
      .filter((f) => f.endsWith('.tokens.json'))
      .sort(compareText);
  } catch {
    return {};
  }
  const types = new Map();
  for (const file of files) {
    let data;
    try {
      data = JSON.parse(stripBom(fs.readFileSync(path.join(dir, ...file.split('/')), 'utf8')));
    } catch (err) {
      warnings.push(`${TOKENS_DIR}/${file} is not valid JSON; its tokens are not counted`);
      continue;
    }
    collectTokens(data, [], null, types);
  }
  const counts = {};
  for (const type of [...types.values()]) {
    if (type) counts[type] = (counts[type] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => compareText(a, b)));
}

function collectTokens(node, trail, inherited, out) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return;
  const type = typeof node.$type === 'string' ? node.$type : inherited;
  if (Object.prototype.hasOwnProperty.call(node, '$value')) {
    const key = trail.join('.');
    if (type || !out.has(key)) out.set(key, type || out.get(key) || null);
    return;
  }
  for (const key of Object.keys(node)) {
    if (key.startsWith('$') && key !== '$root') continue;
    collectTokens(node[key], [...trail, key], type, out);
  }
}

function str(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}
