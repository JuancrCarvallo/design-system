// <publish.path>/index.html: the general index for a browser. One static file with its
// CSS inline and a small search script; no network, no framework, no build step, so it
// opens from disk (file://) and from any static host. Links are relative to its folder.

import crypto from 'node:crypto';
import path from 'node:path';
import { kebab } from '../inventory/common.mjs';
import { encodePath, escapeHtml, fold, safeExternalUrl } from '../inventory/escape.mjs';
import {
  FIRST_PUBLISH_HELP,
  GENERATED_NOTE,
  UNGROUPED,
  designMeta,
  screenSubtitle,
  tokenSummary,
  usedInText,
} from './model.mjs';

const CSS = `
:root { color-scheme: light dark; --bg: #f6f7f9; --card: #fff; --text: #1d2129; --muted: #5d6470; --line: #dfe2e7; --accent: #2f5bd3; --thumb: #eceef2; }
@media (prefers-color-scheme: dark) { :root { --bg: #14161a; --card: #1d2026; --text: #e8eaee; --muted: #a2a8b3; --line: #30343c; --accent: #8fb0ff; --thumb: #262a31; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); }
a { color: var(--accent); }
.top, main, footer { max-width: 1200px; margin: 0 auto; padding: 0 24px; }
.top { padding-top: 32px; }
h1 { margin: 0 0 4px; font-size: 28px; line-height: 1.2; overflow-wrap: anywhere; }
.summary, .meta, .screen-sub, .status, .note, footer { color: var(--muted); }
.summary { margin: 0; }
.search { margin: 20px 0 0; }
.search label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px; }
.search input { width: 100%; max-width: 480px; padding: 10px 12px; font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
.search input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.status { min-height: 1.5em; margin: 4px 0 0; font-size: 13px; }
h2 { font-size: 20px; margin: 28px 0 12px; overflow-wrap: anywhere; }
.design { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 20px; margin-bottom: 20px; }
.design-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin-bottom: 16px; }
.design-head h3 { margin: 0; font-size: 17px; overflow-wrap: anywhere; }
.meta { margin: 0; font-size: 13px; }
.actions { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0 0 0 auto; font-size: 14px; }
.screens { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 20px 16px; }
.screen { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.thumb { display: block; text-decoration: none; aspect-ratio: 4 / 3; overflow: hidden; background: var(--thumb); border: 1px solid var(--line); border-radius: 8px; }
.thumb img { display: block; width: 100%; height: 100%; object-fit: contain; object-position: top center; }
.thumb-missing { display: flex; align-items: center; justify-content: center; height: 100%; color: var(--muted); font-size: 13px; }
.screen-name { font-weight: 600; text-decoration: none; overflow-wrap: anywhere; }
a.screen-name:hover { text-decoration: underline; }
.screen-sub, .screen-links { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.note { margin: 0 0 12px; }
.component-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; }
.component-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; padding: 10px 12px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; overflow-wrap: anywhere; }
.badge { font-size: 12px; padding: 0 8px; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; }
.used { margin-left: auto; font-size: 13px; color: var(--muted); }
.empty { padding: 8px 0 24px; }
footer { padding-top: 24px; padding-bottom: 40px; font-size: 13px; }
`.trim();

// Filters [data-item] elements by name; hides a [data-box] (design card, group, components)
// when nothing inside it is left and its own text does not match either.
const SCRIPT = `
(function () {
  var input = document.getElementById('q');
  var status = document.getElementById('status');
  var none = document.getElementById('no-match');
  if (!input) return;
  function fold(s) { return s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().trim(); }
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function apply() {
    var q = fold(input.value);
    var shown = 0;
    all('[data-item]').forEach(function (el) {
      el.hidden = q !== '' && el.getAttribute('data-item').indexOf(q) === -1;
      if (!el.hidden) shown++;
    });
    all('[data-box]').reverse().forEach(function (box) {
      var own = box.getAttribute('data-box');
      var left = box.querySelector('[data-item]:not([hidden]), [data-box]:not([hidden])');
      box.hidden = q !== '' && !left && (own === '' || own.indexOf(q) === -1);
    });
    status.textContent = q === '' ? '' : shown === 1 ? '1 match' : shown + ' matches';
    none.hidden = q === '' || document.querySelector('[data-box]:not([hidden])') !== null;
  }
  input.addEventListener('input', apply);
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && document.activeElement !== input) { e.preventDefault(); input.focus(); }
  });
  if (input.value) apply();
})();
`;

function sha256(text) {
  return `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

// Only the inline style and script above may run; images come from the same place as the page.
const CSP = [
  "default-src 'none'",
  "img-src 'self' file:",
  `style-src ${sha256(CSS)}`,
  `script-src ${sha256(SCRIPT)}`,
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function renderHtml(model, publishPath) {
  const link = (repoRel) => encodePath(path.posix.relative(publishPath === '.' ? '' : publishPath, repoRel) || '.');
  const e = escapeHtml;
  const hasContent = model.designs.length > 0 || model.components.length > 0;

  const body = [];
  if (model.designs.length === 0) {
    body.push(
      '<section class="empty">',
      '<h2>No designs yet</h2>',
      `<p>${e(FIRST_PUBLISH_HELP)}</p>`,
      '</section>',
    );
  }
  for (const group of model.groups) {
    body.push('<section class="group" data-box="">', `<h2>${e(group.name ?? UNGROUPED)}</h2>`);
    for (const design of group.designs) body.push(...renderDesign(design, link, publishPath));
    body.push('</section>');
  }
  if (model.components.length) {
    body.push('<section class="components" id="components" data-box="">', '<h2>Components</h2>');
    const tokens = tokenSummary(model.tokenCounts);
    body.push(
      `<p class="note">Each note lists the component’s tokens, variants, states and the screens that use it.${
        tokens ? ` Guidelines: ${e(tokens)} in <a href="${link('guidelines')}/">guidelines/</a>.` : ''
      }</p>`,
    );
    body.push('<ul class="component-list">');
    for (const c of model.components) {
      const name = typeof c.note === 'string' && c.note ? `<a href="${e(link(c.note))}">${e(c.name)}</a>` : e(c.name);
      const status = c.status ? `<span class="badge">${e(c.status)}</span>` : '';
      body.push(`<li data-item="${e(searchText([c.name]))}">${name}${status}<span class="used">${e(usedInText(c))}</span></li>`);
    }
    body.push('</ul>', '</section>');
  }
  if (hasContent) {
    body.push('<p id="no-match" class="empty" hidden>No screens or components match your search.</p>');
  }

  const summary = [
    count(model.designs.length, 'design'),
    count(model.screenCount, 'screen'),
    count(model.components.length, 'component'),
  ].join(' · ');

  const search = hasContent
    ? [
        '<div class="search">',
        '<label for="q">Search screens and components</label>',
        '<input id="q" type="search" placeholder="Name of a screen or component (press /)" autocomplete="off" spellcheck="false">',
        '</div>',
        '<p id="status" class="status" role="status" aria-live="polite"></p>',
      ]
    : [];

  return [
    '<!DOCTYPE html>',
    `<!-- ${e(GENERATED_NOTE)} -->`,
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${e(CSP)}">`,
    '<meta name="referrer" content="no-referrer">',
    `<title>${e(model.project)} designs</title>`,
    `<style>${CSS}</style>`,
    '</head>',
    '<body>',
    '<header class="top">',
    `<h1>${e(model.project)} designs</h1>`,
    `<p class="summary">${e(summary)}</p>`,
    ...search,
    '</header>',
    '<main>',
    ...body,
    '</main>',
    '<footer>Generated from inventory.json by the design-system plugin.</footer>',
    hasContent ? `<script>${SCRIPT}</script>` : '',
    '</body>',
    '</html>',
    '',
  ]
    .filter((line, i, all) => line !== '' || i === all.length - 1)
    .join('\n');
}

function renderDesign(design, link, publishPath) {
  const e = escapeHtml;
  const title = design.title || design.id;
  const out = [
    `<article class="design" id="design-${e(design.id)}" data-box="${e(fold(title))}">`,
    '<header class="design-head">',
    `<h3>${e(title)}</h3>`,
  ];
  const meta = designMeta(design);
  if (meta.length) out.push(`<p class="meta">${e(meta.join(' · '))}</p>`);
  const actions = [];
  if (design.screens.some((s) => typeof s.html === 'string')) {
    actions.push(`<a href="${e(link(path.posix.join(publishPath, String(design.id), 'index.html')))}">Start page</a>`);
  }
  const canvas = safeExternalUrl(design.canvas);
  if (canvas) actions.push(`<a href="${e(canvas)}" target="_blank" rel="noopener noreferrer">Open in Claude Design</a>`);
  if (actions.length) out.push(`<p class="actions">${actions.join('')}</p>`);
  out.push('</header>');

  if (design.screens.length === 0) {
    out.push(`<p class="note">${design.status === 'draft' ? 'Draft: not built yet.' : 'Not built yet.'}</p>`, '</article>');
    return out;
  }

  out.push('<ul class="screens">');
  for (const s of design.screens) {
    const page = typeof s.html === 'string' ? e(link(s.html)) : null;
    const img =
      typeof s.thumb === 'string'
        ? `<img src="${e(link(s.thumb))}" alt="" loading="lazy">`
        : '<span class="thumb-missing">No thumbnail</span>';
    const thumb = page
      ? `<a class="thumb" href="${page}" tabindex="-1" aria-hidden="true">${img}</a>`
      : `<span class="thumb" aria-hidden="true">${img}</span>`;
    const name = page ? `<a class="screen-name" href="${page}">${e(s.name)}</a>` : `<span class="screen-name">${e(s.name)}</span>`;
    const sub = screenSubtitle(s);
    const artboard = safeExternalUrl(s.artboardUrl);
    const search = searchText([s.name, s.title, s.page, title]);
    out.push(
      `<li class="screen" data-item="${e(search)}">`,
      thumb,
      name,
      sub.length ? `<p class="screen-sub">${e(sub.join(' · '))}</p>` : '',
      artboard ? `<p class="screen-links"><a href="${e(artboard)}" target="_blank" rel="noopener noreferrer">Artboard in Claude Design</a></p>` : '',
      '</li>',
    );
  }
  out.push('</ul>', '</article>');
  return out.filter((line) => line !== '');
}

/** What the search box matches: the texts as written, plus names split into words ("TextField" -> "text field"). */
function searchText(values) {
  const texts = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== '').map(String);
  const words = texts
    .map((t) => kebab(t.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).replace(/-/g, ' '))
    .filter((w, i) => w !== '' && w !== fold(texts[i]));
  return fold([...texts, ...words].join(' '));
}

function count(n, word) {
  return `${n} ${n === 1 ? word : word + 's'}`;
}
