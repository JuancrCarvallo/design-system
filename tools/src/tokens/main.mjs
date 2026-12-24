// Entry logic of the `tokens` tool (see docs/contracts.md "tokens").
//   tokens extract --source <dir> [--source <dir> …] --out <guidelines-dir> --project <Name> [--label <owner/repo>]
//                  [--root <repo-dir>] [--dry-run] [--report <file>]
//   tokens validate --dir <guidelines-dir>/tokens [--report <file>]

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, UsageError } from './args.mjs';
import { extractTokens } from './extract.mjs';
import { validateDir } from './validate.mjs';

const USAGE = `Usage:
  tokens extract --source <dir> [--source <dir> …] --out <guidelines-dir> --project <Name> [--label <owner/repo>] [--root <repo-dir>] [--dry-run] [--report <file>]
  tokens validate --dir <guidelines-dir>/tokens [--report <file>]`;

function emit(report, reportFile, io) {
  const json = JSON.stringify(report, null, 2);
  io.stdout(`${json}\n`);
  if (reportFile) {
    fs.mkdirSync(path.dirname(path.resolve(reportFile)), { recursive: true });
    fs.writeFileSync(reportFile, `${json}\n`);
  }
}

/**
 * Runs the tool. Returns the exit code: 0 success, 1 invalid content,
 * 2 bad usage or environment.
 */
export async function main(argv, io = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }) {
  const log = (s) => io.stderr(`${s}\n`);
  let parsed;
  try {
    parsed = parseArgs(argv, {
      source: 'list', label: 'list', out: 'string', project: 'string', root: 'string',
      'dry-run': 'bool', report: 'string', dir: 'string', help: 'bool',
    });
  } catch (err) {
    emit({ ok: false, error: err.message }, null, io);
    log(`${err.message}\n${USAGE}`);
    return 2;
  }
  const { command, flags } = parsed;
  if (flags.help || !command) {
    log(USAGE);
    emit({ ok: !command ? false : true, usage: USAGE }, null, io);
    return command ? 0 : 2;
  }
  try {
    if (command === 'extract') {
      if (!flags.project) throw new UsageError('--project is required');
      const report = extractTokens({
        sources: flags.source,
        labels: flags.label,
        out: flags.out,
        project: flags.project,
        root: flags.root,
        dryRun: flags['dry-run'],
        log,
      });
      emit(report, flags.report, io);
      return report.ok ? 0 : 1;
    }
    if (command === 'validate') {
      if (!flags.dir) throw new UsageError('--dir is required');
      let st;
      try {
        st = fs.statSync(flags.dir);
      } catch {
        throw new UsageError(`folder not found: ${flags.dir}`);
      }
      if (!st.isDirectory()) throw new UsageError(`not a folder: ${flags.dir}`);
      const result = validateDir(flags.dir);
      const report = { ok: result.ok, errors: result.errors, warnings: result.warnings, contexts: result.contexts };
      if (result.ok) log(`Valid: Design Tokens 2025.10${result.contexts.length ? ` (${result.contexts.join('; ')})` : ''}.`);
      else {
        log(`${result.errors.length} error${result.errors.length === 1 ? '' : 's'}:`);
        for (const e of result.errors) log(`  ${e.file}${e.path ? ` ${e.path}` : ''}: ${e.message}`);
      }
      emit(report, flags.report, io);
      return result.ok ? 0 : 1;
    }
    throw new UsageError(`unknown command "${command}"`);
  } catch (err) {
    if (err instanceof UsageError) {
      emit({ ok: false, error: err.message }, null, io);
      log(`${err.message}\n${USAGE}`);
      return 2;
    }
    emit({ ok: false, error: String(err && err.stack ? err.message : err) }, null, io);
    log(String(err && err.stack ? err.stack : err));
    return 2;
  }
}
