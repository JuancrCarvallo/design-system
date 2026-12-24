// Entry logic of the `components` tool (see docs/contracts.md "components").
//   components extract --source <dir> [--source <dir> …] --tokens <guidelines-dir>/tokens
//                      --out <guidelines-dir>/components [--label <owner/repo>] [--root <repo-dir>]
//                      [--dry-run] [--report <file>]

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, UsageError } from '../tokens/args.mjs';
import { extractComponents } from './extract.mjs';

const USAGE = `Usage:
  components extract --source <dir> [--source <dir> …] --tokens <guidelines-dir>/tokens --out <guidelines-dir>/components [--label <owner/repo>] [--root <repo-dir>] [--dry-run] [--report <file>]`;

function emit(report, reportFile, io) {
  const json = JSON.stringify(report, null, 2);
  io.stdout(`${json}\n`);
  if (reportFile) {
    fs.mkdirSync(path.dirname(path.resolve(reportFile)), { recursive: true });
    fs.writeFileSync(reportFile, `${json}\n`);
  }
}

/** Runs the tool and returns its exit code (0 ok, 2 bad usage or environment). */
export async function main(argv, io = { stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s) }) {
  const log = (s) => io.stderr(`${s}\n`);
  try {
    const { command, flags } = parseArgs(argv, {
      source: 'list', label: 'list', tokens: 'string', out: 'string', root: 'string', 'dry-run': 'bool', report: 'string', help: 'bool',
    });
    if (flags.help) {
      log(USAGE);
      emit({ ok: true, usage: USAGE }, null, io);
      return 0;
    }
    if (command !== 'extract') throw new UsageError(command ? `unknown command "${command}"` : 'a command is required');
    const report = extractComponents({
      sources: flags.source,
      labels: flags.label,
      tokens: flags.tokens,
      out: flags.out,
      root: flags.root,
      dryRun: flags['dry-run'],
      log,
    });
    emit(report, flags.report, io);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      emit({ ok: false, error: err.message }, null, io);
      log(`${err.message}\n${USAGE}`);
      return 2;
    }
    emit({ ok: false, error: String(err && err.message ? err.message : err) }, null, io);
    log(String(err && err.stack ? err.stack : err));
    return 2;
  }
}
