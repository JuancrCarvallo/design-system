#!/usr/bin/env node
// check --site <dir> [--thumbs] [--width 1280] [--height 860] [--report <file>]
// stdout: one JSON report. Exit 0 every page passed, 1 a page failed, 2 bad usage or environment.

import { UsageError, emitReport, parseArgs } from '../build/args.mjs';
import { checkSite } from './check.mjs';
import { EnvError } from './playwright.mjs';

const SPEC = { site: 'string', thumbs: 'boolean', width: 'number', height: 'number', report: 'string' };

async function main() {
  let opts = {};
  try {
    ({ opts } = parseArgs(process.argv.slice(2), SPEC));
    const report = await checkSite({
      site: opts.site,
      thumbs: !!opts.thumbs,
      width: opts.width,
      height: opts.height,
      log: (m) => process.stderr.write(m + '\n'),
    });
    await emitReport(report, opts.report);
    process.exitCode = report.ok ? 0 : 1;
  } catch (e) {
    const known = e instanceof UsageError || e instanceof EnvError;
    process.stderr.write(`check: ${known ? e.message : (e && e.stack) || e}\n`);
    if (e instanceof UsageError) process.stderr.write('usage: check --site <dir> [--thumbs] [--width 1280] [--height 860] [--report <file>]\n');
    await emitReport({ ok: false, pages: [], thumbs: 0, errors: [String((e && e.message) || e)] }, opts.report);
    process.exitCode = 2;
  }
}

main();
