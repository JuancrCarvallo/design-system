// Writes the HTML of one built page. The page holds no rendered markup: it embeds its
// templates as JSON and assets/runtime.js renders them in the browser.

import { escAttr, escText } from './artboard.mjs';

// Before the canvas's own CSS: imported components sit in a host element that takes no box,
// unless the canvas's CSS gives it one (`.sc-host` rules win: zero specificity here).
const BASE_CSS = ':where(.sc-host){display:contents}';

// After the canvas's CSS: the fixed-size frame and the link back to the general index.
const CHROME_CSS = [
  'html.dc-fixed-on,html.dc-fixed-on body{background:#e8e8eb!important;background-image:none!important}',
  'html.dc-fixed-on body{margin:0!important;padding:0!important;display:flex!important;min-height:100vh}',
  '#dc-root.dc-frame{flex:none;margin:auto;overflow:auto;position:relative;transform:translateZ(0);box-shadow:0 1px 2px rgba(0,0,0,.08),0 8px 28px rgba(0,0,0,.12)}',
  '#dc-all-designs{position:fixed!important;right:12px!important;bottom:12px!important;z-index:2147483647!important;',
  'display:inline-block!important;margin:0!important;padding:7px 12px!important;border:0!important;border-radius:999px!important;',
  'background:rgba(24,24,27,.82)!important;color:#fff!important;font:500 12px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif!important;',
  'letter-spacing:0!important;text-decoration:none!important;box-shadow:0 2px 8px rgba(0,0,0,.2)!important;opacity:.9}',
  '#dc-all-designs:hover,#dc-all-designs:focus-visible{opacity:1;background:rgba(24,24,27,.95)!important}',
].join('');

/** JSON for a <script type="application/json"> block: nothing in it can close the element. */
export function embedJson(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * @param {{ lang: string, title: string, headHtml: string[], data: object, fixed: boolean,
 *   size: {w:number,h:number}|null, indexHref: string }} p
 */
export function renderPage(p) {
  const frame = p.fixed && p.size
    ? ` class="dc-frame" style="width:${p.size.w}px;height:${p.size.h}px"`
    : '';
  return [
    '<!doctype html>',
    `<html lang="${escAttr(p.lang)}" class="${p.fixed ? 'dc-fixed' : 'dc-fill'}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escText(p.title)}</title>`,
    `<style>${BASE_CSS}</style>`,
    ...p.headHtml,
    `<style>${CHROME_CSS}</style>`,
    '</head>',
    '<body>',
    `<div id="dc-root"${frame}></div>`,
    `<a id="dc-all-designs" data-dc-chrome href="${escAttr(p.indexHref)}">All designs</a>`,
    `<script type="application/json" id="dc-data">${embedJson(p.data)}</script>`,
    '<script src="assets/runtime.js"></script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
