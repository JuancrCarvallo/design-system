import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { bundle, discover, formatBytes, GENERATED_MARK, NODE_BANNER, NODE_EXTERNALS } from './bundle.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bundle.mjs');

/** Writes `files` ({ "rel/path": "content" }) under a new temp folder and returns its path. */
function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-bundle-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}

function cleanup(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

function runNode(file) {
  return spawnSync(process.execPath, [file], { encoding: 'utf8' });
}

const ACME_TOOLS = {
  // A Node tool with a CommonJS dependency that uses require, __dirname and __filename.
  'src/greet/cli.mjs': [
    "import legacy from './legacy.cjs';",
    "import { shout } from './lib/shout.mjs';",
    'console.log(JSON.stringify({ greeting: shout("hello acme"), legacy }));',
    '',
  ].join('\n'),
  'src/greet/lib/shout.mjs': 'export const shout = (s) => s.toUpperCase();\n',
  'src/greet/legacy.cjs': [
    "const path = require('node:path');",
    'module.exports = { file: path.basename(__filename), dir: typeof __dirname, os: typeof require("node:os").platform };',
    '',
  ].join('\n'),
  'src/greet/greet.test.mjs': 'throw new Error("tests are never bundled");\n',
  // A Node tool that declares its own require and __dirname, and loads Playwright lazily.
  'src/shots/cli.mjs': [
    "import { createRequire } from 'node:module';",
    "import { dirname } from 'node:path';",
    "import { fileURLToPath } from 'node:url';",
    'const require = createRequire(import.meta.url);',
    'const __dirname = dirname(fileURLToPath(import.meta.url));',
    'export async function load() { return [await import("playwright"), await import("playwright-core"), await import("chromium-bidi/lib/cjs/index.js")]; }',
    'console.log(JSON.stringify({ own: typeof require, dir: __dirname.length > 0 }));',
    '',
  ].join('\n'),
  // A tool with a browser bundle and a helper that is not an entry.
  'src/pages/cli.mjs': 'console.log("{}");\n',
  'src/pages/browser/runtime.entry.mjs': [
    "import { label } from './label.mjs';",
    'const longVariableNameForMinifyCheck = label("Acme");',
    'document.title = longVariableNameForMinifyCheck;',
    '',
  ].join('\n'),
  'src/pages/browser/label.mjs': 'export const label = (name) => `All designs · ${name}`;\n',
  // A folder without cli.mjs is not a tool.
  'src/shared/util.mjs': 'export const x = 1;\n',
};

test('discover finds cli.mjs tools and browser entries, sorted, and ignores the rest', () => {
  const root = fixture(ACME_TOOLS);
  try {
    const found = discover(path.join(root, 'src'));
    assert.deepEqual(found.tools.map((t) => t.name), ['greet', 'pages', 'shots']);
    assert.deepEqual(found.browser.map((b) => [b.tool, b.name]), [['pages', 'runtime']]);
    assert.deepEqual(found.errors, []);
  } finally {
    cleanup(root);
  }
});

test('discover tolerates a missing src folder', () => {
  const found = discover(path.join(os.tmpdir(), 'ds-bundle-does-not-exist', 'src'));
  assert.deepEqual(found, { tools: [], browser: [], errors: [] });
});

test('discover rejects two browser bundles with the same name', () => {
  const root = fixture({
    'src/a/browser/runtime.entry.mjs': 'console.log(1);\n',
    'src/b/browser/runtime.entry.mjs': 'console.log(2);\n',
    'src/b/browser/other.entry.mjs': 'console.log(3);\n',
  });
  try {
    const found = discover(path.join(root, 'src'));
    assert.deepEqual(found.browser.map((b) => b.name), ['other']);
    assert.equal(found.errors.length, 2);
    assert.match(found.errors[0].messages[0], /runtime/);
  } finally {
    cleanup(root);
  }
});

test('bundles Node tools to dist/<tool>.mjs and browser entries to dist/assets/<name>.js', async () => {
  const root = fixture(ACME_TOOLS);
  try {
    const report = await bundle({ src: path.join(root, 'src'), out: path.join(root, 'dist') });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.deepEqual(
      report.outputs.map((o) => [o.file, o.status]),
      [
        ['assets/runtime.js', 'written'],
        ['greet.mjs', 'written'],
        ['pages.mjs', 'written'],
        ['shots.mjs', 'written'],
      ],
    );
    for (const o of report.outputs) assert.ok(o.bytes > 0);

    // CommonJS inside an ES module bundle: require, __filename and __dirname work.
    const greet = runNode(path.join(root, 'dist', 'greet.mjs'));
    assert.equal(greet.status, 0, greet.stderr);
    assert.deepEqual(JSON.parse(greet.stdout), {
      greeting: 'HELLO ACME',
      legacy: { file: 'greet.mjs', dir: 'string', os: 'function' },
    });

    // A module's own require / __dirname do not clash with the banner.
    const shots = runNode(path.join(root, 'dist', 'shots.mjs'));
    assert.equal(shots.status, 0, shots.stderr);
    assert.deepEqual(JSON.parse(shots.stdout), { own: 'function', dir: true });

    // Playwright and friends stay external.
    const shotsCode = fs.readFileSync(path.join(root, 'dist', 'shots.mjs'), 'utf8');
    for (const pkg of NODE_EXTERNALS) assert.ok(shotsCode.includes(`import("${pkg}`), `${pkg} should stay external`);
    assert.ok(shotsCode.startsWith(`// ${GENERATED_MARK} from src/shots/cli.mjs. Do not edit.\n${NODE_BANNER}\n`));

    // Browser bundle: an IIFE, minified, with no module syntax.
    const runtime = fs.readFileSync(path.join(root, 'dist', 'assets', 'runtime.js'), 'utf8');
    const [mark, code] = runtime.split('\n');
    assert.equal(mark, `/* ${GENERATED_MARK} from src/pages/browser/runtime.entry.mjs. Do not edit. */`);
    assert.match(code, /^\(\(\)=>\{/);
    assert.ok(!runtime.includes('longVariableNameForMinifyCheck'));
    assert.ok(!/\bimport\b|\bexport\b/.test(runtime));
    assert.ok(runtime.includes('All designs'));

    // Tests and non-tool folders are never bundled.
    assert.ok(!fs.readFileSync(path.join(root, 'dist', 'greet.mjs'), 'utf8').includes('tests are never bundled'));
    assert.ok(!fs.existsSync(path.join(root, 'dist', 'shared.mjs')));
  } finally {
    cleanup(root);
  }
});

test('output is deterministic and free of absolute paths', async () => {
  const root = fixture(ACME_TOOLS);
  try {
    const src = path.join(root, 'src');
    const out = path.join(root, 'dist');
    await bundle({ src, out });
    const first = Object.fromEntries(
      ['greet.mjs', 'pages.mjs', 'shots.mjs', 'assets/runtime.js'].map((f) => [f, fs.readFileSync(path.join(out, f))]),
    );
    const again = await bundle({ src, out });
    assert.ok(again.outputs.every((o) => o.status === 'unchanged'), JSON.stringify(again.outputs));
    for (const [f, bytes] of Object.entries(first)) {
      assert.ok(fs.readFileSync(path.join(out, f)).equals(bytes), `${f} changed between runs`);
      const text = bytes.toString('utf8');
      assert.ok(!text.includes(root), `${f} contains the absolute fixture path`);
      assert.ok(!text.includes(os.homedir()), `${f} contains the home folder`);
    }
    // Path comments are relative to the folder above src/.
    assert.ok(first['greet.mjs'].toString('utf8').includes('// src/greet/legacy.cjs'));

    // A second folder with the same sources gives the same bytes.
    const copy = fixture(ACME_TOOLS);
    try {
      await bundle({ src: path.join(copy, 'src'), out: path.join(copy, 'dist') });
      for (const [f, bytes] of Object.entries(first)) {
        assert.ok(fs.readFileSync(path.join(copy, 'dist', f)).equals(bytes), `${f} differs between folders`);
      }
    } finally {
      cleanup(copy);
    }
  } finally {
    cleanup(root);
  }
});

test('bundles real dependencies from tools/node_modules', async () => {
  const root = fixture({
    'src/parse/cli.mjs': [
      "import valueParser from 'postcss-value-parser';",
      "import YAML from 'yaml';",
      'console.log(JSON.stringify({ words: valueParser("1px solid #2563eb").nodes.filter((n) => n.type === "word").length, yaml: YAML.parse("project: Acme") }));',
      '',
    ].join('\n'),
  });
  try {
    const report = await bundle({ src: path.join(root, 'src'), out: path.join(root, 'dist') });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    const run = runNode(path.join(root, 'dist', 'parse.mjs'));
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), { words: 3, yaml: { project: 'Acme' } });
  } finally {
    cleanup(root);
  }
});

test('a missing package imported by a tool itself is still an error', async () => {
  const root = fixture({
    'src/broken/cli.mjs': "import x from 'acme-package-that-does-not-exist';\nconsole.log(x);\n",
  });
  try {
    const report = await bundle({ src: path.join(root, 'src'), out: path.join(root, 'dist') });
    assert.equal(report.ok, false);
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0].messages.join('\n'), /acme-package-that-does-not-exist/);
  } finally {
    cleanup(root);
  }
});

test('removes bundles whose source is gone, and keeps the last good bundle of a broken tool', async () => {
  const root = fixture(ACME_TOOLS);
  try {
    const src = path.join(root, 'src');
    const out = path.join(root, 'dist');
    await bundle({ src, out });
    const goodShots = fs.readFileSync(path.join(out, 'shots.mjs'));

    fs.writeFileSync(path.join(out, 'retired.mjs'), `#!/usr/bin/env node\n// ${GENERATED_MARK} from src/retired/cli.mjs. Do not edit.\n`);
    fs.writeFileSync(path.join(out, 'assets', 'retired.js'), `/* ${GENERATED_MARK} from src/retired/browser/retired.entry.mjs. Do not edit. */\n`);
    fs.writeFileSync(path.join(out, 'assets', 'font.woff2'), 'not generated');
    fs.writeFileSync(path.join(out, 'handmade.mjs'), 'export const handmade = true;\n');
    fs.writeFileSync(path.join(src, 'shots', 'cli.mjs'), 'export const = ;\n');

    const report = await bundle({ src, out });
    assert.equal(report.ok, false);
    assert.deepEqual(report.errors.map((e) => e.entry), ['src/shots/cli.mjs']);
    assert.deepEqual(report.removed, ['assets/retired.js', 'retired.mjs']);
    assert.ok(!fs.existsSync(path.join(out, 'retired.mjs')));
    assert.ok(!fs.existsSync(path.join(out, 'assets', 'retired.js')));
    assert.ok(fs.existsSync(path.join(out, 'assets', 'font.woff2')), 'files the script does not generate are kept');
    assert.ok(fs.existsSync(path.join(out, 'handmade.mjs')), 'a .mjs file without the generated mark is kept');
    assert.ok(fs.readFileSync(path.join(out, 'shots.mjs')).equals(goodShots));
    assert.ok(fs.existsSync(path.join(out, 'greet.mjs')), 'other tools still bundle');
  } finally {
    cleanup(root);
  }
});

test('--check writes nothing and exits 1 when dist/ is out of date', () => {
  const root = fixture(ACME_TOOLS);
  try {
    const src = path.join(root, 'src');
    const out = path.join(root, 'dist');

    const missing = runCli(['--src', src, '--out', out, '--check']);
    assert.equal(missing.status, 1, missing.stdout + missing.stderr);
    assert.match(missing.stdout, /greet\.mjs.*missing/);
    assert.ok(!fs.existsSync(out), '--check must not write');

    const written = runCli(['--src', src, '--out', out]);
    assert.equal(written.status, 0, written.stderr);
    assert.match(written.stdout, /Bundled 3 tools and 1 browser file/);
    assert.match(written.stdout, /greet\.mjs\s+\d[\d.]* (B|KiB|MiB)\s+written/);

    const clean = runCli(['--src', src, '--out', out, '--check']);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /greet\.mjs.*unchanged/);

    fs.writeFileSync(path.join(src, 'greet', 'lib', 'shout.mjs'), 'export const shout = (s) => s + "!";\n');
    fs.writeFileSync(path.join(out, 'retired.mjs'), `// ${GENERATED_MARK} from src/retired/cli.mjs. Do not edit.\n`);
    const stale = runCli(['--src', src, '--out', out, '--check']);
    assert.equal(stale.status, 1);
    assert.match(stale.stdout, /greet\.mjs.*changed/);
    assert.match(stale.stdout, /retired\.mjs.*stale/);
    assert.ok(fs.existsSync(path.join(out, 'retired.mjs')), '--check must not delete');
  } finally {
    cleanup(root);
  }
});

test('CLI: no tools yet is fine, unknown flags are bad usage', () => {
  const root = fixture({ 'README.md': 'Acme\n' });
  try {
    const empty = runCli(['--src', path.join(root, 'src'), '--out', path.join(root, 'dist')]);
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(empty.stdout, /No tools found/);
    assert.ok(!fs.existsSync(path.join(root, 'dist')));

    const bad = runCli(['--source', 'x']);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /Usage/);
  } finally {
    cleanup(root);
  }
});

test('formatBytes', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KiB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.00 MiB');
});
