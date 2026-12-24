import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findTestFiles } from './run-tests.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run-tests.mjs');

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-tests-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}

const PASSING = 'import { test } from "node:test";\ntest("acme", () => {});\n';
const MUST_NOT_RUN = 'throw new Error("this file must never run");\n';

const TREE = {
  'src/tokens/resolver.test.mjs': PASSING,
  'src/tokens/resolver.mjs': MUST_NOT_RUN,
  'scripts/bundle.test.mjs': PASSING,
  // On Node 20, plain `node --test` would run all of these.
  'test/fixtures/acme-web/tailwind.config.js': 'module.exports = { theme: {} };\n',
  'test/fixtures/acme-web/src/button.test.js': MUST_NOT_RUN,
  'test/helpers.mjs': MUST_NOT_RUN,
  'node_modules/acme/index.test.mjs': MUST_NOT_RUN,
  'dist/tokens.test.mjs': MUST_NOT_RUN,
  '.cache/x.test.mjs': MUST_NOT_RUN,
};

test('findTestFiles lists *.test files and skips fixtures, node_modules, dist and hidden folders', () => {
  const root = fixture(TREE);
  try {
    const files = findTestFiles([root]).map((f) => path.relative(root, f).split(path.sep).join('/'));
    assert.deepEqual(files, ['scripts/bundle.test.mjs', 'src/tokens/resolver.test.mjs']);
    assert.deepEqual(
      findTestFiles([path.join(root, 'src')]).map((f) => path.basename(f)),
      ['resolver.test.mjs'],
    );
    assert.throws(() => findTestFiles([path.join(root, 'missing')]), /not found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runs only the test files, never the fixtures', () => {
  const root = fixture(TREE);
  try {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // let the nested runner run files
    const run = spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8', env });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /# pass 2/);
    assert.ok(!run.stdout.includes('must never run'));

    const empty = spawnSync(process.execPath, [SCRIPT, path.join(root, 'test')], { encoding: 'utf8', env });
    assert.equal(empty.status, 0);
    assert.match(empty.stdout, /No test files found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
