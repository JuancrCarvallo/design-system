// build: turns a downloaded canvas folder into static HTML pages.
// Node only reads and writes files here; the canvas's scripts are embedded as data and run in
// the browser through assets/runtime.js.

import fs from 'node:fs';
import path from 'node:path';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError } from './args.mjs';
import { parseArtboard, serializeHeadItem } from './artboard.mjs';
import { describeArtboards, readCanvasJson, scanCanvas } from './canvas.mjs';
import { renderPage } from './page.mjs';
import { loadRuntime } from './runtime-asset.mjs';
import { DC_EXT, PLACEHOLDER_IMAGE, blobIds, isSafeRelPath, rewriteBlobs } from './urls.mjs';

const byteOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * @param {{ canvas: string, out: string, id: string, entry?: string, title?: string, assets?: string,
 *   indexHref?: string, pluginVersion?: string, log?: (m: string) => void }} opts
 * @returns {Promise<{ ok: boolean, screens: number, warnings: string[], missingAssets: string[], errors: string[] }>}
 */
export async function buildCanvas(opts) {
  const log = opts.log || (() => {});
  const warnings = [];
  const errors = [];
  const warn = (m) => {
    if (!warnings.includes(m)) warnings.push(m);
  };
  const fail = (m) => ({ ok: false, screens: 0, warnings, missingAssets: [], errors: [...errors, m] });

  // ---- inputs ----
  if (!opts.canvas) throw new UsageError('--canvas is required');
  if (!opts.out) throw new UsageError('--out is required');
  if (!opts.id) throw new UsageError('--id is required');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(opts.id)) throw new UsageError('--id may only hold letters, digits, ".", "_" and "-"');
  const canvasDir = path.resolve(opts.canvas);
  const outDir = path.resolve(opts.out);
  if (!isDir(canvasDir)) throw new UsageError(`--canvas is not a readable folder: ${opts.canvas}`);
  if (within(outDir, canvasDir) || within(canvasDir, outDir)) {
    throw new UsageError('--out must be outside the canvas folder, and the canvas outside --out');
  }
  if (fs.existsSync(outDir)) {
    if (!isDir(outDir)) throw new UsageError(`--out is not a folder: ${opts.out}`);
    const entries = fs.readdirSync(outDir);
    if (entries.length && !entries.includes('build-manifest.json')) {
      throw new UsageError(`--out is not empty and holds no earlier build: ${opts.out}`);
    }
  }
  const assetFiles = new Map(); // blob id -> file name
  if (opts.assets) {
    const assetsDir = path.resolve(opts.assets);
    if (!isDir(assetsDir)) throw new UsageError(`--assets is not a readable folder: ${opts.assets}`);
    for (const f of fs.readdirSync(assetsDir).sort(byteOrder)) {
      const m = f.match(/^([A-Za-z0-9_-]+)\.([A-Za-z0-9]+)$/);
      if (!m || assetFiles.has(m[1])) continue;
      if (!fs.lstatSync(path.join(assetsDir, f)).isFile()) continue;
      assetFiles.set(m[1], f);
    }
  }
  const indexHref = opts.indexHref || '../index.html';

  // ---- canvas ----
  const cj = readCanvasJson(canvasDir);
  if (cj.error) return fail(cj.error);
  if (cj.missing) warn('canvas.json is missing; every artboard is built at its preview size');
  const canvasJson = cj.json;
  const scan = scanCanvas(canvasDir);
  const boards = describeArtboards(canvasJson, scan.artboards, warn);
  if (!boards.length) return fail('the canvas has no artboards (*.dc.html outside ds/)');
  log(`build: ${boards.length} artboards`);

  const pages = new Map(boards.map((b) => [b.path, b.html]));
  const assetUrl = (id) => (assetFiles.has(id) ? `assets/${assetFiles.get(id)}` : PLACEHOLDER_IMAGE);
  const env = { pages, assetUrl, warn };

  const allFiles = new Set([...scan.artboards, ...scan.dsFiles]);
  const parsed = new Map();
  const parse = (p) => {
    if (!parsed.has(p)) {
      const text = fs.readFileSync(path.join(canvasDir, ...p.split('/')), 'utf8');
      parsed.set(p, parseArtboard(text, p, env));
    }
    return parsed.get(p);
  };
  const resolveImport = makeImportResolver(scan.artboards, scan.dsFiles, allFiles);

  // Import graph: name -> path, per component.
  const importMaps = new Map();
  const importsOf = (p) => {
    if (!importMaps.has(p)) {
      const map = {};
      for (const name of parse(p).imports) {
        const target = resolveImport(name, p);
        if (!target) warn(`${p}: <dc-import name="${name}"> matches no artboard or design-system file`);
        map[name] = target;
      }
      importMaps.set(p, map);
    }
    return importMaps.get(p);
  };
  const artboardSet = new Set(scan.artboards);
  const importedArtboards = new Set();
  for (const b of boards) {
    for (const target of Object.values(importsOf(b.path))) {
      if (target && target !== b.path && artboardSet.has(target)) importedArtboards.add(target);
    }
  }

  // Entry page.
  let entry = boards[0];
  if (opts.entry) {
    const e = opts.entry.replace(/\.html$/, '');
    entry = boards.find((b) => b.name === e || b.path === e || b.path === e + DC_EXT || b.html === e + '.html');
    if (!entry) throw new UsageError(`--entry names no artboard: ${opts.entry}`);
  }
  const designTitle = (opts.title || (typeof canvasJson.title === 'string' && canvasJson.title.trim()) || opts.id).trim();
  const pluginVersion = opts.pluginVersion || readPluginVersion();

  // ---- pages ----
  const usedBlobs = new Set();
  const pagesHtml = new Map();
  const screens = [];
  for (const b of boards) {
    const art = parse(b.path);
    const closure = componentClosure(b.path, importsOf);
    const components = {};
    const importedHead = [];
    for (const p of closure) {
      const c = parse(p);
      for (const id of c.blobs) usedBlobs.add(id);
      components[p] = {
        name: posix.basename(p, DC_EXT),
        tpl: c.tpl,
        src: c.src,
        props: c.props,
        imports: importsOf(p),
      };
      if (p !== b.path) importedHead.push(...c.head, ...c.helmet);
    }
    const size = b.size || art.preview || null;
    const fixed = !b.fill && !!size;
    // Imported components' styles first, so the page's own head and helmet win the cascade.
    const headHtml = [...new Set([...importedHead, ...art.head, ...art.helmet].map(serializeHeadItem))];
    const screenTitle = art.docTitle || b.boardTitle || b.name;
    const data = {
      v: 1,
      page: b.path,
      mode: fixed ? 'fixed' : 'fill',
      size,
      placeholder: PLACEHOLDER_IMAGE,
      pages: Object.fromEntries(pages),
      assets: null, // filled once every page is parsed
      components,
    };
    pagesHtml.set(b.path, { data, render: () => renderPage({
      lang: art.lang,
      title: screenTitle === designTitle ? screenTitle : `${screenTitle} · ${designTitle}`,
      headHtml,
      data,
      fixed,
      size,
      indexHref,
    }) });
    screens.push({
      path: b.path,
      name: b.name,
      title: b.boardTitle || art.docTitle || b.name,
      page: b.page,
      kind: importedArtboards.has(b.path) ? 'component' : 'screen',
      html: b.html,
      imports: [...art.imports].sort(byteOrder),
      size,
    });
  }

  // Support files (CSS gets its /_blob/ references rewritten relative to its own folder).
  const supportOut = [];
  for (const rel of scan.support) {
    const src = path.join(canvasDir, ...rel.split('/'));
    if (rel.toLowerCase().endsWith('.css')) {
      const text = fs.readFileSync(src, 'utf8');
      for (const id of blobIds(text)) usedBlobs.add(id);
      const dir = posix.dirname(rel) === '.' ? '' : posix.dirname(rel);
      const out = rewriteBlobs(text, (id) => {
        const u = assetUrl(id);
        return u.startsWith('assets/') ? posix.relative(dir || '.', u) : u;
      });
      supportOut.push({ rel, text: out });
    } else {
      supportOut.push({ rel, from: src });
    }
  }

  const assetsMap = {};
  const missingAssets = [];
  for (const id of [...usedBlobs].sort(byteOrder)) {
    if (assetFiles.has(id)) assetsMap[id] = `assets/${assetFiles.get(id)}`;
    else missingAssets.push(id);
  }

  // ---- write ----
  const runtime = await loadRuntime();
  if (fs.existsSync(outDir)) {
    for (const e of fs.readdirSync(outDir)) fs.rmSync(path.join(outDir, e), { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });
  for (const b of boards) {
    const pg = pagesHtml.get(b.path);
    pg.data.assets = assetsMap;
    const html = pg.render();
    fs.writeFileSync(path.join(outDir, b.html), html);
    if (b === entry) fs.writeFileSync(path.join(outDir, 'index.html'), html);
  }
  for (const s of supportOut) {
    const dest = path.join(outDir, ...s.rel.split('/'));
    if (s.rel === 'build-manifest.json' || s.rel === 'assets/runtime.js' || s.rel.startsWith('thumbs/')) {
      warn(`support file ${s.rel} clashes with a built file and is not copied`);
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (s.text !== undefined) fs.writeFileSync(dest, s.text);
    else fs.copyFileSync(s.from, dest);
  }
  const assetsDir = opts.assets ? path.resolve(opts.assets) : null;
  for (const id of Object.keys(assetsMap)) {
    fs.copyFileSync(path.join(assetsDir, assetFiles.get(id)), path.join(outDir, 'assets', assetFiles.get(id)));
  }
  fs.writeFileSync(path.join(outDir, 'assets', 'runtime.js'), runtime);

  const manifest = {
    id: opts.id,
    title: designTitle,
    entry: entry.name,
    pluginVersion: pluginVersion || null,
    screens,
    missingAssets,
    warnings,
  };
  fs.writeFileSync(path.join(outDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  log(`build: wrote ${boards.length} pages to ${outDir}${missingAssets.length ? `, ${missingAssets.length} images missing` : ''}`);

  return { ok: errors.length === 0, screens: boards.length, warnings, missingAssets, errors };
}

/** The component itself, then everything it imports, transitively, in discovery order. */
function componentClosure(start, importsOf) {
  const seen = new Set([start]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    for (const target of Object.values(importsOf(queue[i]))) {
      if (target && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return queue;
}

/**
 * <dc-import name="Card"> mounts the sibling Card.dc.html; failing that, Card.dc.html at the
 * canvas root, then a design-system file (ds/<folder>/Card.dc.html), then any artboard of that
 * name.
 */
function makeImportResolver(artboards, dsFiles, all) {
  return (name, fromPath) => {
    if (typeof name !== 'string' || !name || name.includes('..') || name.includes('\\') || name.startsWith('/')) return null;
    const n = name.replace(/\.dc\.html$/, '');
    if (!n) return null;
    const dir = posix.dirname(fromPath) === '.' ? '' : posix.dirname(fromPath);
    const candidates = [];
    if (dir) candidates.push(`${dir}/${n}${DC_EXT}`);
    candidates.push(`${n}${DC_EXT}`);
    for (const c of candidates) if (isSafeRelPath(c) && all.has(c)) return c;
    const suffix = `/${n}${DC_EXT}`;
    return dsFiles.find((p) => p.endsWith(suffix)) || artboards.find((p) => p.endsWith(suffix)) || null;
  };
}

function readPluginVersion() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    const f = path.join(dir, '.claude-plugin', 'plugin.json');
    if (fs.existsSync(f)) {
      try {
        const v = JSON.parse(fs.readFileSync(f, 'utf8')).version;
        return typeof v === 'string' ? v : null;
      } catch {
        return null;
      }
    }
    dir = path.dirname(dir);
  }
  return null;
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function within(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
