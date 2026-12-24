// Small long-flag parser shared by the build and check CLIs.
// Flags are long-form only. `--flag value` or `--flag=value`; booleans take no value;
// a flag declared as a list may repeat.

export class UsageError extends Error {}

/**
 * @param {string[]} argv
 * @param {Record<string, 'string' | 'boolean' | 'list' | 'number'>} spec
 */
export function parseArgs(argv, spec) {
  const opts = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    let name = arg.slice(2);
    let inline;
    const eq = name.indexOf('=');
    if (eq !== -1) {
      inline = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    const type = spec[name];
    if (!type) throw new UsageError(`unknown flag --${name}`);
    if (type === 'boolean') {
      if (inline !== undefined) throw new UsageError(`--${name} takes no value`);
      opts[name] = true;
      continue;
    }
    let value = inline;
    if (value === undefined) {
      value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`--${name} needs a value`);
      i++;
    }
    if (type === 'list') {
      (opts[name] ||= []).push(value);
    } else if (type === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) throw new UsageError(`--${name} must be a positive number`);
      opts[name] = n;
    } else {
      if (name in opts) throw new UsageError(`--${name} given twice`);
      opts[name] = value;
    }
  }
  return { opts, positionals };
}

/** Writes the single JSON report to stdout (and to --report when given). */
export async function emitReport(report, reportFile) {
  const text = JSON.stringify(report, null, 2) + '\n';
  if (reportFile) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(reportFile, text);
  }
  process.stdout.write(text);
}
