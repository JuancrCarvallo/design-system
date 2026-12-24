#!/usr/bin/env node
// index --repo <project-repo-dir> [--report <file>]
//
// Writes the general index from inventory.json, in two forms: <repo>/README.md (rendered
// by GitHub) and <repo>/<publish.path>/index.html (for a browser). See docs/contracts.md, "index".

import path from 'node:path';
import { UsageError, joinPosix, plural, publishPathOf, readJson, repoDir, runCli, writeIfChanged } from '../inventory/common.mjs';
import { renderHtml } from './html.mjs';
import { indexModel } from './model.mjs';
import { renderReadme } from './readme.mjs';

runCli('index', { repo: { type: 'string' } }, (flags) => {
  const repo = repoDir(flags);
  const config = readJson(repo, 'design-system.json', { required: true });
  const publishPath = publishPathOf(config);
  const inventory = readJson(repo, 'inventory.json', { fallback: null });
  if (inventory === null) throw new UsageError('cannot read inventory.json; run the inventory tool first');

  const model = indexModel(inventory);
  const files = [
    ['README.md', renderReadme(model, publishPath)],
    [joinPosix(publishPath, 'index.html'), renderHtml(model, publishPath)],
  ];

  const written = [];
  for (const [rel, content] of files) {
    if (writeIfChanged(path.join(repo, ...rel.split('/')), content)) written.push(rel);
  }

  const report = {
    ok: true,
    files: files.map(([rel]) => rel),
    written,
    designs: model.designs.length,
    screens: model.designs.reduce((n, d) => n + d.screens.length, 0),
    components: model.components.length,
  };
  const summary = [
    `index: ${plural(report.designs, 'design')}, ${plural(report.screens, 'screen')}, ${plural(report.components, 'component')}`,
    written.length ? `  updated ${written.join(', ')}` : '  no changes',
  ].join('\n');
  return { report, summary };
});
