// Renders the built Acme fixture in headless Chromium and checks what the browser runtime does:
// holes, <sc-if>, <sc-for>, <dc-import> with props, state, lifecycle, links and sizing.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { launchChromium, loadPlaywright } from '../check/playwright.mjs';
import { startServer } from '../check/server.mjs';
import { PRESENT_BLOB, buildFixture, tmpDir } from './fixture-kit.mjs';

let root;
let server;
let browser;

before(async () => {
  root = tmpDir('runtime');
  const built = await buildFixture(root);
  assert.equal(built.report.ok, true);
  server = await startServer(built.site);
  browser = await launchChromium(await loadPlaywright());
});

after(async () => {
  if (browser) await browser.close();
  if (server) await server.close();
  fs.rmSync(root, { recursive: true, force: true });
});

async function open(file, viewport = { width: 1280, height: 860 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.origin}/orders/${file}`);
  await page.waitForFunction(() => window.__dc && window.__dc.ready === true);
  return { page, errors, close: () => ctx.close() };
}

test('Home: holes, loops, conditionals and imported components with props', async () => {
  const { page, errors, close } = await open('Home.html');
  try {
    assert.equal(await page.textContent('h1'), 'Good morning, Ada');
    assert.equal(await page.textContent('.sub'), 'You have 2 open orders.');
    assert.deepEqual(await page.$$eval('.cell', (els) => els.map((e) => e.getAttribute('data-row'))), ['0', '1', '2']);
    assert.deepEqual(await page.$$eval('.card .card-customer', (els) => els.map((e) => e.textContent)), ['Northwind Cafe', 'Blue Heron Books', 'Juniper Florist']);
    assert.deepEqual(await page.$$eval('.badge', (els) => els.map((e) => [e.className, e.textContent])), [
      ['badge badge-warn', 'Open'],
      ['badge badge-ok', 'Shipped'],
      ['badge badge-warn', 'Open'],
    ]);
    // the imported top bar gets its props and keeps its own logic
    const bar = page.locator('.sc-host[data-dc="TopBar"] .topbar');
    assert.equal(await bar.locator('.section').textContent(), 'Orders');
    assert.equal(await bar.locator('.avatar').textContent(), 'AP');
    assert.equal(await bar.locator('.alerts').getAttribute('aria-label'), '2 new alerts');
    // images: downloaded ones load from assets/, missing ones are a placeholder
    assert.equal(await page.getAttribute('img.hero', 'src'), `assets/${PRESENT_BLOB}.svg`);
    assert.ok((await page.$eval('img.hero', (i) => i.naturalWidth)) > 0);
    assert.match(await page.getAttribute('img.logo', 'src'), /^data:image\/svg\+xml,/);
    // links between artboards point at built pages, static or computed by the logic class
    assert.equal(await page.getAttribute('.card-id >> nth=0', 'href'), 'orders-Detail.html');
    assert.equal(await page.getAttribute('.more >> nth=0', 'href'), 'orders-Detail.html?order=A-1042');
    assert.equal(await page.getAttribute('.brand', 'href'), 'Home.html');
    assert.equal(await page.getAttribute('#dc-all-designs', 'href'), '../index.html');
    // the component host takes no box of its own
    assert.equal(await page.$eval('.sc-host', (e) => getComputedStyle(e).display), 'contents');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('Home: handlers update state and re-render in place', async () => {
  const { page, errors, close } = await open('Home.html');
  try {
    const bar = await page.$('.topbar');
    await page.click('button[data-filter="shipped"]');
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 1);
    assert.equal(await page.getAttribute('button[data-filter="shipped"]', 'aria-selected'), 'true');
    assert.equal(await page.getAttribute('button[data-filter="shipped"]', 'class'), 'pill on');
    assert.equal(await page.textContent('.card-customer'), 'Blue Heron Books');
    assert.ok(await bar.evaluate((e) => e.isConnected), 'unchanged parts of the page are kept, not rebuilt');
    await page.click('button[data-filter="all"]');
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 3);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('Detail: loops inside tables, SVG, props defaults and a controlled input', async () => {
  const { page, errors, close } = await open('orders-Detail.html');
  try {
    assert.equal(await page.textContent('h1'), 'Order A-1042');
    assert.equal(await page.locator('table.lines tbody tr').count(), 3);
    assert.equal(await page.textContent('table.lines tbody tr:nth-child(2) td'), 'Oat milk, case');
    const svg = await page.$eval('svg', (s) => ({
      viewBox: s.getAttribute('viewBox'),
      gradient: !!s.querySelector('linearGradient') && s.querySelector('linearGradient').namespaceURI,
      width: s.querySelector('rect').getAttribute('width'),
      painted: s.querySelector('rect').getBBox().width,
    }));
    assert.deepEqual(svg, { viewBox: '0 0 120 24', gradient: 'http://www.w3.org/2000/svg', width: '80', painted: 80 });
    assert.equal(await page.textContent('.section'), 'Order detail');
    assert.equal(await page.locator('.alerts').count(), 0, 'sc-if hides the alerts when there are none');
    await page.click('input.note');
    await page.keyboard.type('Leave at the door', { delay: 5 });
    assert.equal(await page.textContent('.echo'), 'Note: Leave at the door');
    assert.equal(await page.inputValue('input.note'), 'Leave at the door');
    assert.ok(await page.$eval('input.note', (e) => e === document.activeElement), 'typing keeps the focus');
    assert.equal(await page.getAttribute('a.back', 'href'), 'Home.html');
    assert.equal(await page.getAttribute('a.btn.danger', 'href'), 'ConfirmModal.html');
    await page.click('a.back');
    await page.waitForURL(/\/orders\/Home\.html$/);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('ConfirmModal: a fixed-size artboard renders at its size, centered, with lifecycle and state', async () => {
  const { page, errors, close } = await open('ConfirmModal.html');
  try {
    const box = await page.$eval('#dc-root', (e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, bg: getComputedStyle(e).backgroundColor };
    });
    assert.deepEqual(box, { x: 320, y: 220, w: 640, h: 420, bg: 'rgb(255, 255, 255)' });
    assert.ok(await page.$eval('html', (e) => e.classList.contains('dc-fixed-on')));
    await page.waitForFunction(() => document.querySelector('.backdrop').getAttribute('data-mounted') === 'true');
    assert.equal(await page.textContent('.modal-title'), 'Cancel order A-1042?');
    await page.click('button.btn.danger');
    await page.waitForFunction(() => document.querySelector('.modal-title').textContent === 'Order cancelled');
    assert.equal(await page.getAttribute('.modal a.btn', 'href'), 'Home.html');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('a fill page follows the window width', async () => {
  const { page, close } = await open('Home.html', { width: 900, height: 700 });
  try {
    assert.equal(await page.$eval('.topbar', (e) => e.getBoundingClientRect().width), 900);
  } finally {
    await close();
  }
});
