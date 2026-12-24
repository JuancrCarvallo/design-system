#!/usr/bin/env node
// build --canvas <dir> --out <dir> --id <design-id> [--entry <Name>] [--title <text>]
//       [--assets <dir>] [--index-href ../index.html] [--plugin-version <x.y.z>] [--report <file>]
// stdout: one JSON report. Exit 0 ok, 1 the content failed, 2 bad usage or environment.

import { UsageError, emitReport, parseArgs } from './args.mjs';
import { buildCanvas } from './build.mjs';

const SPEC = {
  canvas: 'string',
  out: 'string',
  id: 'string',
  entry: 'string',
  title: 'string',
  assets: 'string',
  'index-href': 'string',
  'plugin-version': 'string',
  report: 'string',
};

async function main() {
  let opts;
  try {
    ({ opts } = parseArgs(process.argv.slice(2), SPEC));
  } catch (e) {
    return usage(e);
  }
  try {
    const report = await buildCanvas({
      canvas: opts.canvas,
      out: opts.out,
      id: opts.id,
      entry: opts.entry,
      title: opts.title,
      assets: opts.assets,
      indexHref: opts['index-href'],
      pluginVersion: opts['plugin-version'],
      log: (m) => process.stderr.write(m + '\n'),
    });
    await emitReport(report, opts.report);
    process.exitCode = report.ok ? 0 : 1;
  } catch (e) {
    if (e instanceof UsageError) return usage(e, opts.report);
    await emitReport({ ok: false, screens: 0, warnings: [], missingAssets: [], errors: [String(e && e.message || e)] }, opts.report);
    process.stderr.write(`build: ${e && e.stack || e}\n`);
    process.exitCode = 2;
  }
}

async function usage(e, reportFile) {
  process.stderr.write(`build: ${e.message}\n` +
    'usage: build --canvas <dir> --out <dir> --id <design-id> [--entry <Name>] [--title <text>] ' +
    '[--assets <dir>] [--index-href ../index.html] [--plugin-version <x.y.z>] [--report <file>]\n');
  await emitReport({ ok: false, screens: 0, warnings: [], missingAssets: [], errors: [e.message] }, reportFile);
  process.exitCode = 2;
}

main();
