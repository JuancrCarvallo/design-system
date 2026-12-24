import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { buildCanvas } from '../build/build.mjs';
import { buildFixture, tmpDir } from '../build/fixture-kit.mjs';
import { HUNG, checkSite, listHtml, thumbPathFor } from './check.mjs';
import { cacheDir, findToolsDir, locatePlaywright } from './playwright.mjs';
import { startServer } from './server.mjs';

const CHECK_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cli.mjs');

let root;
let built;

before(async () => {
  root = tmpDir('check');
  built = await buildFixture(root);
  assert.equal(built.report.ok, true);
  // a general index at the site root, as the index tool writes it
  fs.writeFileSync(path.join(built.site, 'index.html'), '<!doctype html><title>Acme designs</title><h1>Acme designs</h1><a href="orders/index.html">Orders</a>\n');
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

function runCheck(args) {
  const r = spawnSync(process.execPath, [CHECK_CLI, ...args], { encoding: 'utf8', timeout: 180000 });
  let report = null;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    // keep null: the assertion below shows stdout
  }
  return { status: r.status, report, stdout: r.stdout, stderr: r.stderr };
}

function webpSize(buf) {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  if (chunk === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  throw new Error(`unknown WebP chunk ${chunk}`);
}

test('lists pages and places thumbnails next to them', () => {
  assert.deepEqual(listHtml(built.site), [
    'index.html',
    'orders/ConfirmModal.html',
    'orders/Home.html',
    'orders/OrderCard.html',
    'orders/TopBar.html',
    'orders/index.html',
    'orders/orders-Detail.html',
  ]);
  assert.equal(thumbPathFor('orders/Home.html'), 'orders/thumbs/Home.webp');
  assert.equal(thumbPathFor('Home.html'), 'thumbs/Home.webp');
});

test('the static server stays inside its folder', async () => {
  const server = await startServer(built.site);
  try {
    const get = (p) => new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: server.port, path: p }, (res) => {
        res.resume();
        resolve([res.statusCode, res.headers['content-type']]);
      }).on('error', reject);
    });
    assert.deepEqual(await get('/orders/Home.html'), [200, 'text/html; charset=utf-8']);
    assert.deepEqual(await get('/orders/'), [200, 'text/html; charset=utf-8']);
    assert.equal((await get('/orders/acme.css'))[1], 'text/css; charset=utf-8');
    assert.equal((await get('/nope.html'))[0], 404);
    assert.equal((await get('/..%2f..%2fcanvas%2fcanvas.json'))[0], 403);
  } finally {
    await server.close();
  }
});

test('Playwright comes from tools/node_modules when present, else from the cache', () => {
  const tools = findToolsDir();
  assert.ok(tools && fs.existsSync(path.join(tools, 'package.json')));
  assert.deepEqual(locatePlaywright({ toolsDir: tools, cache: '/nonexistent' }), { root: tools, source: 'local' });
  assert.equal(locatePlaywright({ toolsDir: null, cache: path.join(root, 'empty-cache') }), null);
  assert.equal(cacheDir({ XDG_CACHE_HOME: '/x/cache' }), path.join('/x/cache', 'design-system-plugin'));
});

test('check --thumbs passes every page of the built fixture and writes 480 px WebP thumbnails', () => {
  const r = runCheck(['--site', built.site, '--thumbs']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(r.report.ok, true);
  assert.deepEqual(r.report.pages.map((p) => [p.file, p.ok]), listHtml(built.site).map((f) => [f, true]));
  for (const p of r.report.pages) assert.deepEqual(p.errors, [], p.file);
  assert.equal(r.report.thumbs, 5, 'one per screen; index pages get none');
  for (const name of ['Home', 'orders-Detail', 'ConfirmModal', 'TopBar', 'OrderCard']) {
    const file = path.join(built.out, 'thumbs', `${name}.webp`);
    const size = webpSize(fs.readFileSync(file));
    assert.equal(size.w, 480, name);
  }
  assert.equal(webpSize(fs.readFileSync(path.join(built.out, 'thumbs', 'Home.webp'))).h, Math.round((860 * 480) / 1280));
  assert.equal(webpSize(fs.readFileSync(path.join(built.out, 'thumbs', 'TopBar.webp'))).h, Math.round((64 * 480) / 1280));
  assert.ok(!fs.existsSync(path.join(built.out, 'thumbs', 'index.webp')));
  assert.ok(!fs.existsSync(path.join(built.site, 'thumbs')));
});

test('check fails a page with a script error or a blank render and names it', async () => {
  const dir = path.join(root, 'bad-canvas');
  fs.mkdirSync(dir);
  const page = (body, script) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title><script src="./support.js"></script></head><body><x-dc>${body}</x-dc><script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":800,"height":600}}'>${script}</script></body></html>`;
  fs.writeFileSync(path.join(dir, 'Good.dc.html'), page('<p>{{msg}}</p>', "class Component extends DCLogic { renderVals() { return { msg: 'Fine' }; } }"));
  fs.writeFileSync(path.join(dir, 'Broken.dc.html'), page('<p>{{msg}}</p>', "class Component extends DCLogic { renderVals() { throw new Error('boom'); } }"));
  fs.writeFileSync(path.join(dir, 'Blank.dc.html'), page('<div></div>', 'class Component extends DCLogic { renderVals() { return {}; } }'));
  fs.writeFileSync(path.join(dir, 'canvas.json'), JSON.stringify({ v: 3, title: 'Acme — broken', order: ['Good.dc.html', 'Broken.dc.html', 'Blank.dc.html'], boards: {} }));
  const site = path.join(root, 'bad-site');
  const b = await buildCanvas({ canvas: dir, out: path.join(site, 'broken'), id: 'broken' });
  assert.equal(b.ok, true);

  const r = runCheck(['--site', site]);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.report.ok, false);
  const byFile = Object.fromEntries(r.report.pages.map((p) => [p.file, p]));
  assert.equal(byFile['broken/Good.html'].ok, true);
  assert.equal(byFile['broken/index.html'].ok, true);
  assert.equal(byFile['broken/Broken.html'].ok, false);
  assert.ok(byFile['broken/Broken.html'].errors.some((e) => e.includes('Broken renderVals: boom')), byFile['broken/Broken.html'].errors.join('; '));
  assert.equal(byFile['broken/Blank.html'].ok, false);
  assert.deepEqual(byFile['broken/Blank.html'].errors, ['the page renders nothing visible']);
  assert.equal(r.report.thumbs, 0);
});

test('check: usage errors exit 2 with a JSON report', () => {
  const r = runCheck([]);
  assert.equal(r.status, 2);
  assert.equal(r.report.ok, false);
  const missing = runCheck(['--site', path.join(root, 'nope')]);
  assert.equal(missing.status, 2);
});

/** A one-page-per-script canvas, built into <root>/<name>-site/<name>/. */
async function buildScripts(name, scripts) {
  const dir = path.join(root, `${name}-canvas`);
  fs.mkdirSync(dir);
  const order = [];
  for (const [board, script] of Object.entries(scripts)) {
    fs.writeFileSync(path.join(dir, `${board}.dc.html`), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${board}</title></head><body><x-dc><h1>{{title}}</h1></x-dc><script type="text/x-dc" data-dc-script>${script}</script></body></html>`);
    order.push(`${board}.dc.html`);
  }
  fs.writeFileSync(path.join(dir, 'canvas.json'), JSON.stringify({ v: 3, title: `Acme — ${name}`, order, boards: {} }));
  const site = path.join(root, `${name}-site`);
  const b = await buildCanvas({ canvas: dir, out: path.join(site, name), id: name });
  assert.equal(b.ok, true);
  return site;
}

test('check fails a page whose script busy-loops after it loads, instead of hanging', async () => {
  const site = await buildScripts('spin', {
    Spin: "class Component extends DCLogic { componentDidMount() { setTimeout(() => { while (true) {} }, 50); } renderVals() { return { title: 'Acme spinner' }; } }",
    Calm: "class Component extends DCLogic { renderVals() { return { title: 'Acme calm' }; } }",
  });
  const started = Date.now();
  const r = await checkSite({ site, thumbs: true, stepTimeout: 3000, pageTimeout: 60000 });
  assert.ok(Date.now() - started < 45000, 'the check ends on its own');
  const byFile = Object.fromEntries(r.pages.map((p) => [p.file, p]));
  assert.equal(r.ok, false);
  assert.deepEqual(byFile['spin/Spin.html'].errors, [HUNG]);
  assert.equal(byFile['spin/Calm.html'].ok, true);
  assert.equal(r.thumbs, 1);
});

test('check fails a page that runs past the page deadline', async () => {
  const site = await buildScripts('slow', { Slow: "class Component extends DCLogic { renderVals() { return { title: 'Acme slow' }; } }" });
  const r = await checkSite({ site, pageTimeout: 1 });
  assert.equal(r.ok, false);
  for (const p of r.pages) assert.deepEqual(p.errors, [HUNG], p.file);
});

test('check closes WebSockets before they reach any server', async () => {
  const hits = [];
  const listener = net.createServer((s) => {
    hits.push('connection');
    s.destroy();
  });
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const { port } = listener.address();
  try {
    const site = await buildScripts('beacon', {
      Beacon: `class Component extends DCLogic { componentDidMount() { try { new WebSocket('ws://127.0.0.1:${port}/x?d=' + encodeURIComponent(document.title)); } catch (e) {} } renderVals() { return { title: 'Acme beacon' }; } }`,
    });
    const r = await checkSite({ site });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(hits, []);
    const page = r.pages.find((p) => p.file === 'beacon/Beacon.html');
    assert.equal(page.ok, true);
    assert.ok(page.warnings.includes(`blocked a WebSocket: ws://127.0.0.1:${port}`), page.warnings.join('; '));
  } finally {
    listener.close();
  }
});
