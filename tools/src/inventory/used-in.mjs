// Fills the "Used in" section of a component note.
//
// The note keeps a marker line, `<!-- used-in -->`. Everything after the marker up to the
// next heading (or the end of the file) is generated, so running the tool again replaces
// it instead of appending.

import path from 'node:path';
import { encodePath, mdText, safeExternalUrl } from './escape.mjs';

export const USED_IN_MARKER = '<!-- used-in -->';

/**
 * The generated lines for one note: one list item per screen, linking the built page
 * (relative to the note) and the artboard in Claude Design.
 * `uses` is `[{ designTitle, screenName, html, artboardUrl }]`.
 */
export function usedInLines(uses, noteRel) {
  if (uses.length === 0) return ['Not used in any published screen yet.'];
  const noteDir = path.posix.dirname(noteRel);
  return uses.map((u) => {
    const name = mdText(u.screenName);
    const page = u.html ? `[${name}](${encodePath(path.posix.relative(noteDir, u.html))})` : name;
    const artboard = safeExternalUrl(u.artboardUrl);
    return `- ${mdText(u.designTitle)}: ${page}${artboard ? ` · [artboard](${artboard})` : ''}`;
  });
}

/** Returns the note text with its Used in section replaced by `lines`. */
export function fillUsedIn(text, lines) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const src = text.split(/\r?\n/);
  const bodyStart = frontMatterEnd(src);
  const isHeading = (line) => /^ {0,3}#{1,6}(\s|$)/.test(line);

  let marker = src.findIndex((line, i) => i >= bodyStart && line.trim() === USED_IN_MARKER);
  if (marker === -1) {
    const heading = src.findIndex((line, i) => i >= bodyStart && /^ {0,3}##\s+Used in\s*#*\s*$/i.test(line));
    if (heading === -1) {
      while (src.length > bodyStart && src[src.length - 1].trim() === '') src.pop();
      src.push('', '## Used in', '', USED_IN_MARKER);
      marker = src.length - 1;
    } else {
      src.splice(heading + 1, 0, '', USED_IN_MARKER);
      marker = heading + 2;
    }
  }

  let end = marker + 1;
  while (end < src.length && !isHeading(src[end])) end++;
  // A blank line follows the generated lines: before the next heading, or as the final newline.
  return [...src.slice(0, marker + 1), ...lines, '', ...src.slice(end)].join(eol);
}

/** Index of the first line after the front matter, or 0 when there is none. */
function frontMatterEnd(lines) {
  if (lines[0] !== '---') return 0;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---' || lines[i] === '...') return i + 1;
  }
  return 0;
}
