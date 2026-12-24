#!/usr/bin/env node
// Runs the tools' tests with the built-in node:test runner.
//
// Usage (from tools/):  npm test [-- <node --test flags>] [-- <folders or files>]
//   e.g.  npm test                (tools/ and the plugin's skills/ lint)
//         npm test -- src/tokens
//         npm test -- --test-name-pattern=resolver src/tokens
//
// Why not plain `node --test`: on Node 20 it also runs every .js/.cjs/.mjs file
// inside any folder named `test`, which would execute the fixture repos in
// test/fixtures/ (a fictional product's tailwind.config.js, components…).
// Fixtures are data and must never run. This script hands `node --test` an
// explicit list of `*.test.{mjs,cjs,js}` files instead, skipping node_modules,
// dist and every `fixtures` folder.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TOOLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Searched when no folder is given: the tools and the skills' lint (../skills/skills.test.mjs). */
const DEFAULT_ROOTS = [TOOLS_DIR, path.resolve(TOOLS_DIR, '..', 'skills')].filter((d) => fs.existsSync(d));

/** Folder names never searched for tests. */
export const SKIP_DIRS = new Set(['node_modules', 'dist', 'fixtures', '.cache']);

const TEST_FILE = /\.test\.(mjs|cjs|js)$/;
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Every test file under the given folders (or the files themselves), sorted, without duplicates. */
export function findTestFiles(roots) {
  const found = new Set();
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) walk(abs);
      } else if (ent.isFile() && TEST_FILE.test(ent.name)) {
        found.add(abs);
      }
    }
  };
  for (const root of roots) {
    const abs = path.resolve(root);
    const stat = fs.statSync(abs, { throwIfNoEntry: false });
    if (!stat) throw new Error(`not found: ${root}`);
    if (stat.isDirectory()) walk(abs);
    else found.add(abs);
  }
  return [...found].sort(byName);
}

function main(argv) {
  const flags = argv.filter((a) => a.startsWith('-'));
  const paths = argv.filter((a) => !a.startsWith('-'));
  let files;
  try {
    files = findTestFiles(paths.length ? paths : DEFAULT_ROOTS);
  } catch (err) {
    console.error(err.message);
    return 2;
  }
  if (files.length === 0) {
    console.log('No test files found.');
    return 0;
  }
  const run = spawnSync(process.execPath, ['--test', ...flags, ...files], { stdio: 'inherit' });
  if (run.error) {
    console.error(run.error.message);
    return 2;
  }
  return run.status ?? 1;
}

const invokedDirectly = (() => {
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (invokedDirectly) process.exitCode = main(process.argv.slice(2));
