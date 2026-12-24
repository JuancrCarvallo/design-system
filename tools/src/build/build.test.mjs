import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { UsageError } from './args.mjs';
import { buildCanvas } from './build.mjs';
import {
  BUILD_CLI,
  MISSING_BLOB,
  PRESENT_BLOB,
  buildFixture,
  listFiles,
  pageData,
  prepareCanvas,
  tmpDir,
} from './fixture-kit.mjs';
import { PLACEHOLDER_IMAGE } from './urls.mjs';

let root;
let built;
const read = (rel) => fs.readFileSync(path.join(built.out, rel), 'utf8');

before(async () => {
  root = tmpDir('build');
  built = await buildFixture(root);
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

test('builds every artboard of the Acme fixture and reports what is missing', () => {
  const r = built.report;
  assert.equal(r.ok, true);
  assert.equal(r.screens, 5);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.missingAssets, [MISSING_BLOB]);
  assert.ok(r.warnings.some((w) => w.includes('unsafe path') && w.includes('../outside.dc.html')), r.warnings.join('\n'));
});

test('writes one page per artboard, the entry as index.html, support files and assets', () => {
  assert.deepEqual(listFiles(built.out), [
    'ConfirmModal.html',
    'Home.html',
    'OrderCard.html',
    'TopBar.html',
    'acme.css',
    `assets/${PRESENT_BLOB}.svg`,
    'assets/runtime.js',
    'build-manifest.json',
    'ds/acme/badge.css',
    'index.html',
    'orders-Detail.html',
  ]);
  assert.equal(read('index.html'), read('Home.html'));
});

test('build-manifest.json follows the contract', () => {
  const m = JSON.parse(read('build-manifest.json'));
  assert.equal(m.id, 'orders');
  assert.equal(m.title, 'Acme — orders');
  assert.equal(m.entry, 'Home');
  assert.equal(m.pluginVersion, '0.0.0-test');
  assert.deepEqual(m.missingAssets, [MISSING_BLOB]);
  assert.deepEqual(
    m.screens.map((s) => [s.path, s.name, s.html, s.kind, s.page]),
    [
      ['Home.dc.html', 'Home', 'Home.html', 'screen', 'Orders'],
      ['orders/Detail.dc.html', 'orders-Detail', 'orders-Detail.html', 'screen', 'Orders'],
      ['ConfirmModal.dc.html', 'ConfirmModal', 'ConfirmModal.html', 'screen', 'Orders'],
      ['TopBar.dc.html', 'TopBar', 'TopBar.html', 'component', 'Parts'],
      ['OrderCard.dc.html', 'OrderCard', 'OrderCard.html', 'component', null],
    ],
  );
  const home = m.screens[0];
  assert.deepEqual(home, {
    path: 'Home.dc.html',
    name: 'Home',
    title: 'Orders · Home',
    page: 'Orders',
    kind: 'screen',
    html: 'Home.html',
    imports: ['OrderCard', 'TopBar'],
    size: { w: 1280, h: 860 },
  });
  const card = m.screens[4];
  assert.equal(card.title, 'Order card', 'an unlisted artboard takes its <title>');
  assert.deepEqual(card.size, { w: 360, h: 150 }, 'and its $preview size');
  assert.deepEqual(card.imports, ['Badge']);
});

test('pages drop the editor runtime and link back to the general index', () => {
  const html = read('Home.html');
  assert.ok(!html.includes('support.js'));
  assert.ok(!html.includes('text/x-dc'));
  assert.match(html, /<a id="dc-all-designs" data-dc-chrome href="\.\.\/index\.html">All designs<\/a>/);
  assert.match(html, /<script src="assets\/runtime\.js"><\/script>/);
  assert.match(html, /<title>Orders · Acme — orders<\/title>/);
  assert.match(html, /<link rel="stylesheet" href="acme\.css">/);
  assert.match(html, /<link rel="stylesheet" href="ds\/acme\/badge\.css">/, 'an imported component brings its stylesheet');
  assert.match(html, /<style>body\{margin:0;background:#f6f7f9\}<\/style>/, 'helmet styles go to <head>');
  assert.match(html, /<html lang="en" class="dc-fill">/);
  assert.match(html, /<div id="dc-root"><\/div>/);
  const detail = read('orders-Detail.html');
  assert.match(detail, /<link rel="stylesheet" href="acme\.css">/, 'a canvas-root href from a subfolder');
});

test('fixed-size artboards get a centered frame of their size', () => {
  const html = read('ConfirmModal.html');
  assert.match(html, /<html lang="en" class="dc-fixed">/);
  assert.match(html, /<div id="dc-root" class="dc-frame" style="width:640px;height:420px"><\/div>/);
  const data = pageData(html);
  assert.equal(data.mode, 'fixed');
  assert.deepEqual(data.size, { w: 640, h: 420 });
});

test('each page embeds its template, its imports and their logic as data', () => {
  const data = pageData(read('Home.html'));
  assert.equal(data.page, 'Home.dc.html');
  assert.equal(data.mode, 'fill');
  assert.deepEqual(Object.keys(data.components), ['Home.dc.html', 'TopBar.dc.html', 'OrderCard.dc.html', 'ds/acme/Badge.dc.html']);
  assert.deepEqual(data.components['Home.dc.html'].props, { filter: 'all' });
  assert.deepEqual(data.components['Home.dc.html'].imports, { TopBar: 'TopBar.dc.html', OrderCard: 'OrderCard.dc.html' });
  assert.deepEqual(data.components['OrderCard.dc.html'].imports, { Badge: 'ds/acme/Badge.dc.html' });
  assert.match(data.components['Home.dc.html'].src, /^\s*class Component extends DCLogic/);
  assert.deepEqual(data.pages['orders/Detail.dc.html'], 'orders-Detail.html');
  assert.deepEqual(data.assets, { [PRESENT_BLOB]: `assets/${PRESENT_BLOB}.svg` });

  const json = JSON.stringify(data.components);
  assert.ok(!json.includes('helmet'), 'helmet is lifted out of the template');
  assert.ok(!json.includes('/_blob/'), 'every /_blob/ reference is rewritten');
  assert.ok(json.includes(`assets/${PRESENT_BLOB}.svg`), 'a downloaded image points at assets/');
  assert.ok(json.includes(PLACEHOLDER_IMAGE.replace(/"/g, '\\"')), 'a missing image becomes a placeholder');
  const card = JSON.stringify(data.components['OrderCard.dc.html']);
  assert.ok(card.includes('"href":"orders-Detail.html"'), 'static links point at built pages');
  assert.ok(data.components['OrderCard.dc.html'].src.includes("'orders-Detail.html?order='"), 'links inside scripts too');
  const tpls = JSON.stringify(Object.values(data.components).map((c) => c.tpl));
  assert.ok(!tpls.includes('.dc.html"'), 'no template attribute still names a .dc.html file');
});

test('templates keep SVG case and loops inside tables', () => {
  const data = pageData(read('orders-Detail.html'));
  const json = JSON.stringify(data.components['orders/Detail.dc.html'].tpl);
  assert.ok(json.includes('"linearGradient"'));
  assert.ok(json.includes('"viewBox":"0 0 120 24"'));
  assert.ok(/"tbody",\{\},\[[^\]]*"sc-for"/.test(json) || json.includes('["tbody",{},[') , 'sc-for stays inside tbody');
  assert.ok(json.includes('"href":"Home.html"'), 'leading / links resolve from the canvas root');
  assert.ok(json.includes('"href":"ConfirmModal.html"'));
});

test('CSS support files get their /_blob/ references rewritten; editor files and links out are not copied', () => {
  assert.match(read('acme.css'), new RegExp(`url\\(assets/${PRESENT_BLOB}\\.svg\\)`));
  for (const f of ['support.js', 'SKILL.md', 'canvas.json', 'artifact-type/type.json', 'leak.css', 'linked-folder/secret.css']) {
    assert.ok(!fs.existsSync(path.join(built.out, f)), f);
  }
});

test('the same canvas builds to the same bytes, and a rebuild replaces the old output', async () => {
  const again = path.join(root, 'again');
  const r = await buildCanvas({ canvas: built.canvas, out: again, id: 'orders', assets: built.assets, pluginVersion: '0.0.0-test' });
  assert.equal(r.ok, true);
  const files = listFiles(built.out);
  assert.deepEqual(listFiles(again), files);
  for (const f of files) assert.ok(fs.readFileSync(path.join(again, f)).equals(fs.readFileSync(path.join(built.out, f))), f);

  fs.writeFileSync(path.join(again, 'Stale.html'), 'old');
  await buildCanvas({ canvas: built.canvas, out: again, id: 'orders', assets: built.assets, pluginVersion: '0.0.0-test' });
  assert.ok(!fs.existsSync(path.join(again, 'Stale.html')));
});

test('refuses to write into a folder that holds something else, or inside the canvas', async () => {
  const other = path.join(root, 'not-a-build');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'keep.txt'), 'x');
  await assert.rejects(buildCanvas({ canvas: built.canvas, out: other, id: 'x' }), UsageError);
  await assert.rejects(buildCanvas({ canvas: built.canvas, out: path.join(built.canvas, 'out'), id: 'x' }), UsageError);
  assert.ok(fs.existsSync(path.join(other, 'keep.txt')));
});

function runCli(args) {
  const r = spawnSync(process.execPath, [BUILD_CLI, ...args], { encoding: 'utf8' });
  return { status: r.status, report: JSON.parse(r.stdout), stderr: r.stderr };
}

test('CLI: one JSON report on stdout and the contract exit codes', () => {
  const ok = runCli(['--canvas', built.canvas, '--out', path.join(root, 'cli'), '--id', 'orders', '--entry', 'orders-Detail', '--title', 'Acme orders']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.report.ok, true);
  assert.equal(ok.report.screens, 5);
  assert.deepEqual(ok.report.missingAssets.sort(), [MISSING_BLOB, PRESENT_BLOB].sort(), 'no --assets: every image is missing');
  const out = path.join(root, 'cli');
  assert.equal(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), fs.readFileSync(path.join(out, 'orders-Detail.html'), 'utf8'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'build-manifest.json'), 'utf8')).title, 'Acme orders');

  const usage = runCli(['--canvas', built.canvas]);
  assert.equal(usage.status, 2);
  assert.equal(usage.report.ok, false);

  const badEntry = runCli(['--canvas', built.canvas, '--out', path.join(root, 'cli2'), '--id', 'orders', '--entry', 'Nope']);
  assert.equal(badEntry.status, 2);

  const broken = path.join(root, 'broken');
  fs.cpSync(built.canvas, broken, { recursive: true, verbatimSymlinks: true });
  fs.writeFileSync(path.join(broken, 'canvas.json'), '{ not json');
  const bad = runCli(['--canvas', broken, '--out', path.join(root, 'cli3'), '--id', 'orders']);
  assert.equal(bad.status, 1);
  assert.match(bad.report.errors[0], /canvas\.json is not valid JSON/);
});

test('a canvas without canvas.json still builds every artboard', async () => {
  const dir = prepareCanvas(tmpDir('nocanvasjson'));
  fs.rmSync(path.join(dir, 'canvas.json'));
  const out = path.join(path.dirname(dir), 'out');
  const r = await buildCanvas({ canvas: dir, out, id: 'x' });
  assert.equal(r.ok, true);
  assert.equal(r.screens, 5);
  const m = JSON.parse(fs.readFileSync(path.join(out, 'build-manifest.json'), 'utf8'));
  assert.deepEqual(m.screens.map((s) => s.name), ['ConfirmModal', 'Home', 'OrderCard', 'TopBar', 'orders-Detail']);
  assert.equal(m.entry, 'ConfirmModal');
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});
