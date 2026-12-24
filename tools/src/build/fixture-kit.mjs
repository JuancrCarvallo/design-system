// Test helpers shared by the build and check tests: a temporary copy of the fictional Acme
// canvas with the editor files a real download would carry, and its downloaded images.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCanvas } from './build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE = path.resolve(here, '../../test/fixtures/acme-canvas');
export const BUILD_CLI = path.join(here, 'cli.mjs');
export const PRESENT_BLOB = 'feedfacecafebeef0123456789abcdef';
export const MISSING_BLOB = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';

export function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ds-${prefix}-`));
}

/** Copies the fixture and adds files the build must ignore (editor runtime, skill, notes, a link out). */
export function prepareCanvas(root) {
  const dir = path.join(root, 'canvas');
  fs.cpSync(FIXTURE, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'support.js'), '// editor runtime stand-in: never copied\n');
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '# editor skill stand-in\n');
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>editor</title>\n');
  fs.mkdirSync(path.join(dir, 'artifact-type'));
  fs.writeFileSync(path.join(dir, 'artifact-type', 'type.json'), '{}\n');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.css'), '.secret{}\n');
  try {
    fs.symlinkSync(outside, path.join(dir, 'linked-folder'));
    fs.symlinkSync(path.join(outside, 'secret.css'), path.join(dir, 'leak.css'));
  } catch {
    // symlinks may be unavailable; the other checks still run
  }
  return dir;
}

export function prepareAssets(root) {
  const dir = path.join(root, 'downloaded-assets');
  fs.mkdirSync(dir);
  fs.writeFileSync(
    path.join(dir, `${PRESENT_BLOB}.svg`),
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="72"><rect width="120" height="72" fill="#a5b4fc"/></svg>\n',
  );
  return dir;
}

/** Builds the fixture into <root>/site/orders and returns { report, out, site }. */
export async function buildFixture(root, extra = {}) {
  const canvas = prepareCanvas(root);
  const assets = prepareAssets(root);
  const site = path.join(root, 'site');
  const out = path.join(site, 'orders');
  const report = await buildCanvas({ canvas, out, id: 'orders', assets, pluginVersion: '0.0.0-test', ...extra });
  return { report, out, site, canvas, assets };
}

/** The JSON a built page embeds for the runtime. */
export function pageData(html) {
  const m = html.match(/<script type="application\/json" id="dc-data">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('no page data');
  return JSON.parse(m[1]);
}

/** Every file under dir, as sorted POSIX paths. */
export function listFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((p) => String(p).split(path.sep).join('/'))
    .filter((p) => fs.statSync(path.join(dir, p)).isFile())
    .sort();
}
