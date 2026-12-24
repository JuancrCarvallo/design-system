#!/usr/bin/env node
// inventory --repo <project-repo-dir> [--report <file>]
//
// Writes <repo>/inventory.json (every design, screen and component) and fills the
// "Used in" section of each component note. See docs/contracts.md, "inventory".

import path from 'node:path';
import { plural, repoDir, runCli, writeIfChanged } from './common.mjs';
import { buildInventory } from './inventory.mjs';

runCli('inventory', { repo: { type: 'string' } }, (flags) => {
  const repo = repoDir(flags);
  const { inventory, notes, warnings } = buildInventory(repo);

  // Everything is computed before the first write, so a content error leaves the repo untouched.
  const written = [];
  if (writeIfChanged(path.join(repo, 'inventory.json'), JSON.stringify(inventory, null, 2) + '\n')) {
    written.push('inventory.json');
  }
  const notesUpdated = [];
  for (const note of notes) {
    if (writeIfChanged(path.join(repo, ...note.rel.split('/')), note.text)) notesUpdated.push(note.rel);
  }
  written.push(...notesUpdated);

  const screens = inventory.designs.reduce((n, d) => n + d.screens.length, 0);
  const report = {
    ok: true,
    designs: inventory.designs.length,
    screens,
    components: inventory.components.length,
    notesUpdated,
    written,
    warnings,
  };
  const summary = [
    `inventory: ${plural(report.designs, 'design')}, ${plural(screens, 'screen')}, ${plural(report.components, 'component')}`,
    written.length ? `  updated ${written.join(', ')}` : '  no changes',
    ...warnings.map((w) => `  warning: ${w}`),
  ].join('\n');
  return { report, summary };
});
