// check: opens every *.html under --site in headless Chromium, served from 127.0.0.1, and fails a
// page on an uncaught script error or when it renders nothing visible. With --thumbs it also
// writes <folder>/thumbs/<Name>.webp, 480 px wide, from the same browser session.

import fs from 'node:fs';
import path from 'node:path';
import { UsageError } from '../build/args.mjs';
import { walkFiles } from '../build/walk.mjs';
import { launchChromium, loadPlaywright } from './playwright.mjs';
import { startServer } from './server.mjs';

export const THUMB_WIDTH = 480;
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const CONCURRENCY = 4;
/** One call into the page (an evaluate, a viewport change). */
export const STEP_TIMEOUT = 10000;
/** A whole page, from opening it to its thumbnail: a backstop for anything a step misses. */
export const PAGE_TIMEOUT = 90000;
export const HUNG = 'the page stopped responding (a script never returns)';

/** Thrown when a call into the page does not come back in time (a script is busy-looping). */
class Hung extends Error {}

function within(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Hung(HUNG)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Every *.html under `dir`, as sorted POSIX paths relative to it. */
export function listHtml(dir) {
  return walkFiles(dir, (name) => name.startsWith('.') || name === 'node_modules')
    .filter((rel) => rel.toLowerCase().endsWith('.html') && !path.posix.basename(rel).startsWith('.'));
}

/** thumbs/<Name>.webp next to the page. */
export function thumbPathFor(file) {
  const dir = path.posix.dirname(file);
  const name = path.posix.basename(file).replace(/\.html$/i, '');
  return (dir === '.' ? '' : dir + '/') + 'thumbs/' + name + '.webp';
}

/**
 * @param {{ site: string, thumbs?: boolean, width?: number, height?: number, log?: (m: string) => void,
 *   stepTimeout?: number, pageTimeout?: number }} opts  the timeouts are in ms; tests lower them
 */
export async function checkSite(opts) {
  const log = opts.log || (() => {});
  if (!opts.site) throw new UsageError('--site is required');
  const siteDir = path.resolve(opts.site);
  let st;
  try {
    st = fs.statSync(siteDir);
  } catch {
    st = null;
  }
  if (!st || !st.isDirectory()) throw new UsageError(`--site is not a readable folder: ${opts.site}`);
  const width = Math.round(opts.width || 1280);
  const height = Math.round(opts.height || 860);
  const files = listHtml(siteDir);
  if (!files.length) return { ok: true, pages: [], thumbs: 0 };
  const stepTimeout = opts.stepTimeout || STEP_TIMEOUT;
  const pageTimeout = opts.pageTimeout || PAGE_TIMEOUT;

  const pw = await loadPlaywright({ log });
  const server = await startServer(siteDir);
  let browser;
  let converter;
  try {
    browser = await launchChromium(pw, { log });
    if (opts.thumbs) converter = await createWebpConverter(browser);
    let thumbs = 0;
    const pages = await pool(files, CONCURRENCY, async (file) => {
      const r = await checkPageWithDeadline(browser, server, siteDir, file, { width, height, thumbs: !!opts.thumbs, converter, stepTimeout, pageTimeout });
      if (r.thumb) thumbs++;
      log(`check: ${r.ok ? 'ok  ' : 'FAIL'} ${file}${r.ok ? '' : ` (${r.errors.join('; ')})`}`);
      return { file, ok: r.ok, errors: r.errors, warnings: r.warnings };
    });
    return { ok: pages.every((p) => p.ok), pages, thumbs };
  } finally {
    // a renderer stuck in a script must not keep the check open
    if (converter) await within(converter.close(), stepTimeout).catch(() => {});
    if (browser) await within(browser.close(), 3 * stepTimeout).catch(() => {});
    await server.close();
  }
}

/** checkPage, failed with HUNG when it takes longer than o.pageTimeout; its context is then closed. */
async function checkPageWithDeadline(browser, server, siteDir, file, o) {
  const state = { context: null, dead: false };
  const work = checkPage(browser, server, siteDir, file, o, state);
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      state.dead = true;
      if (state.context) state.context.close().catch(() => {});
      resolve({ ok: false, errors: [HUNG], warnings: [], thumb: false });
    }, o.pageTimeout);
  });
  work.catch(() => {}); // settles after the deadline once its context is closed
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function checkPage(browser, server, siteDir, file, o, state = {}) {
  const errors = [];
  const warnings = [];
  const addErr = (m) => {
    if (!errors.includes(m)) errors.push(m);
  };
  const addWarn = (m) => {
    if (!warnings.includes(m)) warnings.push(m);
  };
  const blocked = new Set();
  let thumb = false;
  const context = await browser.newContext({
    viewport: { width: o.width, height: o.height },
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
  });
  state.context = context;
  try {
    // route() sees only HTTP(S): close every WebSocket before it reaches any server
    await context.routeWebSocket(() => true, (ws) => {
      let origin = ws.url();
      try {
        origin = new URL(origin).origin;
      } catch {
        // keep the raw url
      }
      addWarn(`blocked a WebSocket: ${origin}`);
      return ws.close();
    });
    await context.route('**/*', (route) => {
      const url = route.request().url();
      let u;
      try {
        u = new URL(url);
      } catch {
        return route.continue();
      }
      if (u.origin === server.origin || FONT_HOSTS.has(u.hostname) || !/^https?:$/.test(u.protocol)) return route.continue();
      blocked.add(url);
      addWarn(`blocked a request outside the site: ${u.origin}`);
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => addErr(oneLine(err && err.message ? err.message : String(err))));
    page.on('crash', () => addErr('the page crashed'));
    page.on('requestfailed', (req) => {
      const url = req.url();
      if (blocked.has(url)) return;
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        // keep empty
      }
      if (FONT_HOSTS.has(host)) addWarn(`could not load a web font from ${host}`);
      else addWarn(`could not load ${shortUrl(url, server.origin)}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && res.url().startsWith(server.origin)) addWarn(`missing file: ${shortUrl(res.url(), server.origin)}`);
    });

    const url = server.origin + '/' + file.split('/').map(encodeURIComponent).join('/');
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } catch (e) {
      addErr(`the page did not load: ${oneLine(e.message)}`);
      return { ok: false, errors, warnings, thumb };
    }
    await page.waitForLoadState('load', { timeout: 15000 }).catch(() => addWarn('the page was still loading after 15 s'));
    const ready = await page
      .waitForFunction(() => !document.getElementById('dc-data') || (window.__dc && window.__dc.ready === true), null, { timeout: 15000 })
      .then(() => true, () => false);
    if (!ready) addErr('the page did not finish rendering (its runtime is missing or stuck)');
    if (!(await settle(page, o.stepTimeout))) {
      addErr(HUNG);
      return { ok: false, errors, warnings, thumb };
    }
    const visible = await within(page.evaluate(hasVisibleContent), o.stepTimeout).catch((e) => {
      addErr(e instanceof Hung ? HUNG : `could not inspect the page: ${oneLine(e.message)}`);
      return true;
    });
    if (!visible) addErr('the page renders nothing visible');

    if (o.thumbs && errors.length === 0 && path.posix.basename(file).toLowerCase() !== 'index.html') {
      try {
        const info = await within(page.evaluate(() => (window.__dc ? { mode: window.__dc.mode, size: window.__dc.size } : null)), o.stepTimeout);
        const size = info && info.size;
        const vw = info && info.mode === 'fixed' && size ? Math.max(o.width, size.w) : o.width;
        const vh = size && size.h ? size.h : o.height;
        if (vw !== o.width || vh !== o.height) {
          await within(page.setViewportSize({ width: vw, height: vh }), o.stepTimeout);
          if (!(await settle(page, o.stepTimeout))) throw new Hung(HUNG);
        }
        // inline !important beats the chrome's own !important rules
        await within(page.evaluate(() => {
          for (const el of document.querySelectorAll('[data-dc-chrome]')) el.style.setProperty('display', 'none', 'important');
        }), o.stepTimeout);
        const png = await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', timeout: 20000 });
        const webp = await o.converter.convert(png, THUMB_WIDTH);
        if (state.dead) return { ok: false, errors: [HUNG], warnings, thumb };
        const dest = path.join(siteDir, ...thumbPathFor(file).split('/'));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, webp);
        thumb = true;
      } catch (e) {
        if (e instanceof Hung) addErr(HUNG);
        else addWarn(`no thumbnail: ${oneLine(e.message)}`);
      }
    }
    // late errors (timers fired while the thumbnail was taken) still count
    return { ok: errors.length === 0, errors, warnings, thumb };
  } finally {
    await within(context.close(), o.stepTimeout).catch(() => {});
  }
}

/** Waits for fonts and two frames. False when the page stopped answering (a script never returns). */
async function settle(page, ms) {
  const step = (p) => within(p, ms).then(() => true, (e) => !(e instanceof Hung));
  if (!(await step(page.evaluate(() => Promise.race([
    document.fonts ? document.fonts.ready.then(() => true) : Promise.resolve(true),
    new Promise((r) => setTimeout(r, 3000)),
  ]))))) return false;
  if (!(await step(page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))))) return false;
  await page.waitForTimeout(60);
  return true;
}

/** Runs in the page: is anything visible besides the plugin's own chrome? */
function hasVisibleContent() {
  const root = document.getElementById('dc-root');
  const scope = root || document.body;
  if (!scope) return false;
  const skip = /^(SCRIPT|STYLE|TEMPLATE|LINK|META|NOSCRIPT|TITLE)$/i;
  const media = /^(IMG|SVG|CANVAS|VIDEO|INPUT|TEXTAREA|SELECT|BUTTON|IFRAME|OBJECT|EMBED|PICTURE)$/i;
  const transparent = (c) => !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
  const els = scope.querySelectorAll('*');
  for (let i = 0; i < els.length; i++) {
    const el = els[i];
    if (skip.test(el.tagName) || el.closest('[data-dc-chrome]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.right <= 0 || r.bottom <= 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    if (media.test(el.tagName)) return true;
    for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) return true;
    if (cs.backgroundImage !== 'none' || !transparent(cs.backgroundColor)) return true;
    if (parseFloat(cs.borderTopWidth) > 0 && !transparent(cs.borderTopColor)) return true;
  }
  return false;
}

/** PNG screenshot -> WebP, scaled in the browser with a canvas (Playwright only writes PNG/JPEG). */
async function createWebpConverter(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setContent('<!doctype html><title>thumbs</title>');
  return {
    async convert(png, width) {
      const b64 = await page.evaluate(async ({ data, width: w }) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        let src = img;
        let sw = img.naturalWidth;
        let sh = img.naturalHeight;
        // halve first while far above the target size: sharper than one big downscale
        while (sw > w * 2) {
          const c = document.createElement('canvas');
          c.width = Math.round(sw / 2);
          c.height = Math.round(sh / 2);
          const g = c.getContext('2d');
          g.imageSmoothingQuality = 'high';
          g.drawImage(src, 0, 0, c.width, c.height);
          src = c;
          sw = c.width;
          sh = c.height;
        }
        const h = Math.max(1, Math.round((img.naturalHeight * w) / img.naturalWidth));
        const out = document.createElement('canvas');
        out.width = w;
        out.height = h;
        const g = out.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(src, 0, 0, w, h);
        const url = out.toDataURL('image/webp', 0.85);
        if (!url.startsWith('data:image/webp')) throw new Error('this browser cannot encode WebP');
        return url.slice(url.indexOf(',') + 1);
      }, { data: png.toString('base64'), width });
      return Buffer.from(b64, 'base64');
    },
    close: () => ctx.close(),
  };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const k = next++;
      out[k] = await fn(items[k], k);
    }
  });
  await Promise.all(workers);
  return out;
}

function oneLine(s) {
  return String(s).split('\n')[0].slice(0, 500);
}

function shortUrl(url, origin) {
  if (url.startsWith(origin)) {
    try {
      return decodeURIComponent(url.slice(origin.length + 1));
    } catch {
      return url.slice(origin.length + 1);
    }
  }
  return url.length > 120 ? url.slice(0, 117) + '...' : url;
}
