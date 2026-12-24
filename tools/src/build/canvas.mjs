// Reads a downloaded canvas folder: canvas.json, artboards, design-system files and
// support files. Only lists and reads; never writes inside the canvas folder.

import fs from 'node:fs';
import path from 'node:path';
import { DC_EXT, artboardName, isSafeRelPath } from './urls.mjs';
import { walkFiles } from './walk.mjs';

/** Support files copied next to the pages. Editor files and notes are never copied. */
const SUPPORT_EXT = new Set([
  'css', 'js', 'mjs', 'json',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp4', 'webm', 'mp3', 'wav', 'ogg',
]);
const EDITOR_FILES = new Set(['support.js', 'canvas.json', 'SKILL.md', 'index.html']);
const SKIP_DIRS = new Set(['node_modules', '__MACOSX', 'artifact-type']);

const byteOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * @returns {{ artboards: string[], dsFiles: string[], support: string[] }} canvas-relative POSIX paths
 */
export function scanCanvas(dir) {
  const artboards = [];
  const dsFiles = [];
  const support = [];
  // Symbolic links are never followed: they could point outside the canvas.
  for (const rel of walkFiles(dir, (name) => name.startsWith('.') || SKIP_DIRS.has(name))) {
    const segs = rel.split('/');
    if (!isSafeRelPath(rel)) continue;
    const base = segs[segs.length - 1];
    if (base.startsWith('.')) continue;
    if (rel.endsWith(DC_EXT)) {
      if (segs[0] === 'ds' && segs.length > 1) dsFiles.push(rel);
      else artboards.push(rel);
      continue;
    }
    if (EDITOR_FILES.has(base)) continue;
    const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
    if (SUPPORT_EXT.has(ext)) support.push(rel);
  }
  return { artboards: artboards.sort(byteOrder), dsFiles: dsFiles.sort(byteOrder), support: support.sort(byteOrder) };
}

/** Reads canvas.json. A missing file is allowed (every artboard still builds). */
export function readCanvasJson(dir) {
  const file = path.join(dir, 'canvas.json');
  if (!fs.existsSync(file)) return { json: {}, missing: true };
  const text = fs.readFileSync(file, 'utf8');
  try {
    const json = JSON.parse(text);
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { error: 'canvas.json is not a JSON object' };
    return { json };
  } catch (e) {
    return { error: `canvas.json is not valid JSON: ${e.message}` };
  }
}

/**
 * Orders the artboards: canvas.json `order` first (back to front), then any unlisted artboard
 * by path. Unsafe or unknown paths in canvas.json are reported and ignored.
 */
export function describeArtboards(canvasJson, artboards, warn) {
  const known = new Set(artboards);
  const boards = canvasJson.boards && typeof canvasJson.boards === 'object' ? canvasJson.boards : {};
  for (const key of Object.keys(boards).sort(byteOrder)) {
    if (!isSafeRelPath(key)) warn(`canvas.json names an unsafe path, ignored: ${JSON.stringify(key)}`);
    else if (!known.has(key) && key.endsWith(DC_EXT)) warn(`canvas.json lists an artboard that is not in the canvas: ${key}`);
  }
  const ordered = [];
  const seen = new Set();
  for (const p of Array.isArray(canvasJson.order) ? canvasJson.order : []) {
    if (typeof p !== 'string' || !isSafeRelPath(p) || !known.has(p) || seen.has(p)) continue;
    seen.add(p);
    ordered.push(p);
  }
  for (const p of artboards) if (!seen.has(p)) ordered.push(p);

  const pageNames = new Map();
  for (const pg of Array.isArray(canvasJson.pages) ? canvasJson.pages : []) {
    if (pg && typeof pg.id === 'string') pageNames.set(pg.id, typeof pg.name === 'string' ? pg.name : pg.id);
  }

  // Page file names: <Name>.html, unique, never "index" (index.html is the entry page).
  const used = new Set(['index']);
  return ordered.map((p) => {
    const b = isSafeRelPath(p) && Object.prototype.hasOwnProperty.call(boards, p) && boards[p] && typeof boards[p] === 'object' ? boards[p] : null;
    const name = artboardName(p);
    let file = name;
    if (used.has(file.toLowerCase())) {
      let n = 2;
      while (used.has(`${name}-${n}`.toLowerCase())) n++;
      file = `${name}-${n}`;
      warn(`two artboards share the page name "${name}"; ${p} is written as ${file}.html`);
    }
    used.add(file.toLowerCase());
    const page = b && typeof b.page === 'string' ? (pageNames.get(b.page) ?? b.page) : null;
    return {
      path: p,
      name,
      html: `${file}.html`,
      board: b,
      boardTitle: b && typeof b.title === 'string' && b.title.trim() ? b.title.trim() : null,
      page,
      fill: !!(b && b.expand === 'fill'),
      size: b && num(b.w) && num(b.h) ? { w: Math.round(b.w), h: Math.round(b.h) } : null,
    };
  });
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}
