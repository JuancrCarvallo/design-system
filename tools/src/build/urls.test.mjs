import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArgs, UsageError } from './args.mjs';
import {
  PLACEHOLDER_IMAGE,
  artboardName,
  blobIds,
  isSafeRelPath,
  rebaseUrl,
  resolveDcLink,
  rewriteBlobs,
  rewriteScriptLinks,
  scriptLinkSpans,
} from './urls.mjs';

const pages = new Map([
  ['Home.dc.html', 'Home.html'],
  ['orders/Detail.dc.html', 'orders-Detail.html'],
]);

test('canvas paths with .., \\ or a leading / never name a file', () => {
  assert.equal(isSafeRelPath('Home.dc.html'), true);
  assert.equal(isSafeRelPath('orders/Detail.dc.html'), true);
  for (const bad of ['../x.dc.html', 'a/../b.dc.html', 'a..b.dc.html', '/abs.dc.html', 'a\\b.dc.html', '', 'a//b', './a']) {
    assert.equal(isSafeRelPath(bad), false, bad);
  }
});

test('artboard names flatten folders with -', () => {
  assert.equal(artboardName('Home.dc.html'), 'Home');
  assert.equal(artboardName('orders/Detail.dc.html'), 'orders-Detail');
});

test('links to artboards resolve relative to the file, or from the root with a leading /', () => {
  assert.deepEqual(resolveDcLink('orders/Detail.dc.html', 'Home.dc.html', pages), { target: 'orders/Detail.dc.html', href: 'orders-Detail.html', known: true });
  assert.equal(resolveDcLink('/Home.dc.html#top', 'orders/Detail.dc.html', pages).href, 'Home.html#top');
  assert.equal(resolveDcLink('../Home.dc.html', 'orders/Detail.dc.html', pages).href, 'Home.html');
  assert.equal(resolveDcLink('Detail.dc.html?x=1', 'orders/Other.dc.html', pages).href, 'orders-Detail.html?x=1');
  const unknown = resolveDcLink('Missing.dc.html', 'Home.dc.html', pages);
  assert.equal(unknown.known, false);
  assert.equal(unknown.href, 'Missing.html');
  assert.equal(resolveDcLink('../../x.dc.html', 'Home.dc.html', pages).href, '#');
  assert.equal(resolveDcLink('https://example.com/a.dc.html', 'Home.dc.html', pages), null);
  assert.equal(resolveDcLink('styles.css', 'Home.dc.html', pages), null);
});

test('local URLs are re-expressed from the canvas root; external ones are left alone', () => {
  assert.equal(rebaseUrl('acme.css', ''), 'acme.css');
  assert.equal(rebaseUrl('badge.css', 'ds/acme'), 'ds/acme/badge.css');
  assert.equal(rebaseUrl('/acme.css', 'orders'), 'acme.css');
  assert.equal(rebaseUrl('../acme.css?v=2', 'orders'), 'acme.css?v=2');
  assert.equal(rebaseUrl('../../x.css', 'orders'), null);
  for (const keep of ['https://fonts.googleapis.com/css2?family=Inter', '#top', 'data:image/png;base64,AA', '//cdn.example/x.js', '{{src}}', '/_blob/abc']) {
    assert.equal(rebaseUrl(keep, 'orders'), keep);
  }
});

test('/_blob/ references are found and replaced', () => {
  const text = 'url(/_blob/abc123) and "/_blob/def-456"';
  assert.deepEqual(blobIds(text), ['abc123', 'def-456']);
  assert.equal(rewriteBlobs(text, (id) => `assets/${id}.png`), 'url(assets/abc123.png) and "assets/def-456.png"');
  assert.ok(!/[\s'"()]/.test(PLACEHOLDER_IMAGE), 'placeholder is safe in attributes, strings and url()');
});

test('artboard links inside canvas scripts are rewritten when they name a known artboard', () => {
  const src = "const a = 'orders/Detail.dc.html?order=' + id; const b = \"Home.dc.html\"; const c = 'Nope.dc.html';";
  assert.equal(
    rewriteScriptLinks(src, 'Home.dc.html', pages),
    "const a = 'orders-Detail.html?order=' + id; const b = \"Home.html\"; const c = 'Nope.dc.html';",
  );
});

test('flags are long-form, lists repeat, unknown flags are usage errors', () => {
  const { opts } = parseArgs(['--canvas', 'c', '--thumbs', '--width=640', '--source', 'a', '--source', 'b'], {
    canvas: 'string', thumbs: 'boolean', width: 'number', source: 'list',
  });
  assert.deepEqual(opts, { canvas: 'c', thumbs: true, width: 640, source: ['a', 'b'] });
  assert.throws(() => parseArgs(['--nope'], {}), UsageError);
  assert.throws(() => parseArgs(['--canvas'], { canvas: 'string' }), UsageError);
  assert.throws(() => parseArgs(['--width', 'x'], { width: 'number' }), UsageError);
});

test('the script link scan finds what the old regex found, in linear time', () => {
  const OLD = /[\w\-./]*[\w-]\.dc\.html/g;
  const parts = ['a', 'Z', '9', '_', '-', '.', '/', ' ', "'", '"', '.dc.html', 'Home', 'orders/', '../', '.dc.htm', 'é'];
  let seed = 7;
  const rand = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 16) % n;
  };
  let matched = 0;
  for (let i = 0; i < 3000; i++) {
    let src = '';
    const len = rand(14);
    for (let j = 0; j < len; j++) src += parts[rand(parts.length)];
    const want = [...src.matchAll(OLD)].map((m) => [m.index, m.index + m[0].length]);
    assert.deepEqual(scriptLinkSpans(src), want, JSON.stringify(src));
    if (want.length) matched++;
  }
  assert.ok(matched > 300, `only ${matched} samples had a link`);
  // a long run of word characters next to a link used to take minutes
  const hex = 'abcdef0123456789'.repeat(25000); // 400 KB
  const src = `const h = '${hex}'; const go = 'Home.dc.html'; const id = '${hex.replace(/[0-9]/g, '_')}';`;
  const started = Date.now();
  const out = rewriteScriptLinks(src, 'Home.dc.html', pages);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  assert.ok(out.includes("const go = 'Home.html'"));
});
