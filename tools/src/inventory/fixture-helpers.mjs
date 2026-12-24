// Test helpers for the inventory and index tools (not bundled: no CLI imports this).
// Tests never touch the fixture itself: each one works on a fresh copy in a temp folder
// ($DS_TEST_TMP when set, else the system temp folder).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const TOOLS = path.resolve(here, '../..');
export const FIXTURE = path.join(TOOLS, 'test', 'fixtures', 'acme-project');
export const INVENTORY_CLI = path.join(TOOLS, 'src', 'inventory', 'cli.mjs');
export const INDEX_CLI = path.join(TOOLS, 'src', 'index', 'cli.mjs');

/** Copies the Acme fixture into a new temp folder and returns the copy's path. */
export function copyFixture(t) {
  const base = process.env.DS_TEST_TMP || os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'acme-'));
  const repo = path.join(dir, 'repo');
  fs.cpSync(FIXTURE, repo, { recursive: true });
  if (t && typeof t.after === 'function') t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return repo;
}

/** Runs a tool's CLI; returns its exit code, parsed report and stderr. */
export function runTool(cli, args) {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  let report = null;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    // left null: the test asserts on it
  }
  return { code: r.status, report, stdout: r.stdout, stderr: r.stderr };
}

export function readText(repo, rel) {
  return fs.readFileSync(path.join(repo, ...rel.split('/')), 'utf8');
}

export function writeText(repo, rel, text) {
  const file = path.join(repo, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

export function editJson(repo, rel, fn) {
  const data = JSON.parse(readText(repo, rel));
  writeText(repo, rel, JSON.stringify(fn(data) ?? data, null, 2) + '\n');
}

/** Every file under `dir` with its bytes, keyed by POSIX relative path. */
export function snapshot(dir) {
  const out = {};
  for (const rel of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
    const file = path.join(dir, rel);
    if (fs.statSync(file).isFile()) out[rel.split(path.sep).join('/')] = fs.readFileSync(file).toString('base64');
  }
  return out;
}
