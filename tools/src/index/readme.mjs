// README.md: the general index as plain Markdown, which GitHub renders.
// Links are relative to the repo root. Every value from the inventory is escaped.

import { joinPosix } from '../inventory/common.mjs';
import { encodePath, escapeHtmlInTable, mdText, safeExternalUrl } from '../inventory/escape.mjs';
import {
  FIRST_PUBLISH_HELP,
  GENERATED_NOTE,
  UNGROUPED,
  designMeta,
  screenSubtitle,
  tokenSummary,
  usedInText,
} from './model.mjs';

const THUMB_WIDTH = 240;

export function renderReadme(model, publishPath) {
  const indexHtml = joinPosix(publishPath, 'index.html');
  const out = [`<!-- ${GENERATED_NOTE} -->`, '', `# ${mdText(model.project)} designs`, ''];

  if (model.designs.length === 0) {
    out.push('No designs yet.', '', mdText(FIRST_PUBLISH_HELP), '');
  } else {
    out.push(
      `Every design, screen and component of ${mdText(model.project)}. ` +
        `Each thumbnail opens the built page; “Artboard” opens the screen in Claude Design. ` +
        `The same index opens in a browser from [${mdText(indexHtml)}](${encodePath(indexHtml)}).`,
      '',
      `**${count(model.designs.length, 'design')} · ${count(model.screenCount, 'screen')} · ${count(model.components.length, 'component')}**`,
      '',
    );
    for (const group of model.groups) {
      out.push(`## ${mdText(group.name ?? UNGROUPED)}`, '');
      for (const design of group.designs) out.push(...renderDesign(design, publishPath));
    }
  }

  if (model.components.length) {
    out.push('## Components', '', 'Each note lists the component’s tokens, variants, states and the screens that use it.', '');
    out.push('| Component | Status | Used in |', '| --- | --- | --- |');
    for (const c of model.components) {
      const name = mdText(c.name);
      const note = typeof c.note === 'string' && c.note ? `[${name}](${encodePath(c.note)})` : name;
      out.push(`| ${note} | ${c.status ? mdText(c.status) : '—'} | ${usedInText(c)} |`);
    }
    out.push('');
  }

  if (model.tokenCounts.length) {
    out.push('## Guidelines', '');
    out.push(`Design tokens (Design Tokens 2025.10) and guideline notes are in [guidelines/](guidelines/): ${mdText(tokenSummary(model.tokenCounts))}.`, '');
  }

  return out.join('\n');
}

function renderDesign(design, publishPath) {
  const out = [`### ${mdText(design.title || design.id)}`, ''];
  const links = [];
  const canvas = safeExternalUrl(design.canvas);
  if (canvas) links.push(`[Open the canvas in Claude Design](${canvas})`);
  if (design.screens.some((s) => typeof s.html === 'string')) {
    links.push(`[Start page](${encodePath(joinPosix(publishPath, String(design.id), 'index.html'))})`);
  }
  const meta = designMeta(design).map(mdText);
  const line = [...links, ...meta].join(' · ');
  if (line) out.push(line, '');

  if (design.screens.length === 0) {
    out.push(design.status === 'draft' ? 'Draft: not built yet.' : 'Not built yet.', '');
    return out;
  }

  out.push('| Thumbnail | Screen | Links |', '| --- | --- | --- |');
  for (const s of design.screens) {
    const page = typeof s.html === 'string' ? encodePath(s.html) : null;
    let thumb = 'No thumbnail';
    if (typeof s.thumb === 'string') {
      const img = `<img src="${escapeHtmlInTable(encodePath(s.thumb))}" width="${THUMB_WIDTH}" alt="${escapeHtmlInTable(s.name)}">`;
      thumb = page ? `<a href="${escapeHtmlInTable(page)}">${img}</a>` : img;
    }
    const name = [`**${mdText(s.name)}**`, ...screenSubtitle(s).map(mdText)].join('<br>');
    const links = [];
    const artboard = safeExternalUrl(s.artboardUrl);
    if (artboard) links.push(`[Artboard](${artboard})`);
    if (page) links.push(`[Page](${page})`);
    out.push(`| ${thumb} | ${name} | ${links.join(' · ') || '—'} |`);
  }
  out.push('');
  return out;
}

function count(n, word) {
  return `${n} ${n === 1 ? word : word + 's'}`;
}
