// Helpers shared by the inventory and index tools: CLI plumbing, JSON input,
// project paths and stable ordering.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

/** Bad usage or environment: exit code 2. */
export class UsageError extends Error {}

/** The content failed (invalid JSON, a broken registry): exit code 1. */
export class ContentError extends Error {}

/**
 * Runs a tool: parses long-form flags, calls `fn(flags)`, prints exactly one JSON report
 * to stdout, writes it to `--report` when given, and sets the exit code.
 * `fn` returns `{ report, summary }`; it throws UsageError or ContentError on failure.
 */
export function runCli(name, options, fn, argv = process.argv.slice(2)) {
  let flags = {};
  let report;
  let code = 0;
  try {
    try {
      flags = parseArgs({
        args: argv,
        options: { ...options, report: { type: 'string' } },
        strict: true,
        allowPositionals: false,
      }).values;
    } catch (err) {
      throw new UsageError(err.message);
    }
    const result = fn(flags);
    report = result.report;
    if (result.summary) process.stderr.write(result.summary + '\n');
  } catch (err) {
    if (err instanceof UsageError) code = 2;
    else if (err instanceof ContentError) code = 1;
    else {
      code = 1;
      process.stderr.write(`${name}: unexpected error\n${err && err.stack ? err.stack : err}\n`);
    }
    report = { ok: false, errors: [err.message] };
    process.stderr.write(`${name}: ${err.message}\n`);
  }
  const text = JSON.stringify(report, null, 2) + '\n';
  if (flags.report) {
    try {
      fs.writeFileSync(flags.report, text);
    } catch (err) {
      process.stderr.write(`${name}: could not write the report to ${flags.report}: ${err.message}\n`);
      if (code === 0) code = 2;
    }
  }
  process.stdout.write(text);
  process.exitCode = code;
}

/** Checks that `--repo` points at a readable folder and returns its absolute path. */
export function repoDir(flags) {
  if (!flags.repo) throw new UsageError('missing --repo <project-repo-dir>');
  const dir = path.resolve(flags.repo);
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch {
    throw new UsageError(`cannot read the project repo folder ${flags.repo}`);
  }
  if (!stat.isDirectory()) throw new UsageError(`--repo is not a folder: ${flags.repo}`);
  return dir;
}

/**
 * Reads and parses a JSON file. A missing file throws UsageError when `required`
 * (or returns `fallback`); a file that does not parse throws ContentError.
 */
export function readJson(repo, rel, { required = false, fallback = undefined } = {}) {
  const file = path.join(repo, ...rel.split('/'));
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    if (required) throw new UsageError(`cannot read ${rel}`);
    return fallback;
  }
  try {
    return JSON.parse(stripBom(text));
  } catch (err) {
    throw new ContentError(`${rel} is not valid JSON: ${err.message}`);
  }
}

export function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Writes a file only when its bytes change. Returns true when it wrote. */
export function writeIfChanged(file, content) {
  let current = null;
  try {
    current = fs.readFileSync(file, 'utf8');
  } catch {
    // missing: write it
  }
  if (current === content) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return true;
}

/**
 * The publish path from design-system.json, as a normalised relative POSIX path
 * ('site' by default, '.' for the repo root). Rejects paths that leave the repo.
 */
export function publishPathOf(config) {
  const raw = config && config.publish && config.publish.path;
  if (raw === undefined || raw === null || raw === '') return 'site';
  if (typeof raw !== 'string') throw new ContentError('design-system.json: publish.path must be a string');
  const norm = path.posix.normalize(raw.replace(/\\/g, '/')).replace(/\/+$/, '') || '.';
  if (path.posix.isAbsolute(norm) || norm === '..' || norm.startsWith('../')) {
    throw new ContentError(`design-system.json: publish.path must stay inside the repo (got "${raw}")`);
  }
  return norm;
}

/** Joins POSIX path parts, dropping '.' so 'site' + 'x' is 'site/x' and '.' + 'x' is 'x'. */
export function joinPosix(...parts) {
  return path.posix.join(...parts.filter((p) => p !== '' && p !== '.')) || '.';
}

/** A relative path that stays below its base: no '..', not absolute, no backslashes. */
export function isSafeRelative(p) {
  if (typeof p !== 'string' || p === '' || p.includes('\\') || p.includes('\0')) return false;
  if (path.posix.isAbsolute(p)) return false;
  return !p.split('/').some((seg) => seg === '..' || seg === '');
}

/** Case-insensitive, then exact, code-point comparison: stable on every machine. */
export function compareText(a, b) {
  const x = String(a ?? '').toLowerCase();
  const y = String(b ?? '').toLowerCase();
  if (x !== y) return x < y ? -1 : 1;
  const p = String(a ?? '');
  const q = String(b ?? '');
  return p < q ? -1 : p > q ? 1 : 0;
}

/** "TextField" -> "text-field", "HTTPClient" -> "http-client", "primary button" -> "primary-button". */
export function kebab(name) {
  return String(name ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

export function plural(n, one, many = one + 's') {
  return `${n} ${n === 1 ? one : many}`;
}
