// Small long-flag parser shared by the tokens and components tools.
// Flags are long-form only; repeated flags give lists (see docs/contracts.md).

export class UsageError extends Error {}

/**
 * @param {string[]} argv
 * @param {Record<string, 'string'|'list'|'bool'>} spec
 * @returns {{ command: string|null, flags: Record<string, any> }}
 */
export function parseArgs(argv, spec) {
  const flags = {};
  for (const [name, kind] of Object.entries(spec)) {
    if (kind === 'list') flags[name] = [];
    if (kind === 'bool') flags[name] = false;
  }
  let command = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      let name = arg.slice(2);
      let value;
      const eq = name.indexOf('=');
      if (eq >= 0) {
        value = name.slice(eq + 1);
        name = name.slice(0, eq);
      }
      const kind = spec[name];
      if (!kind) throw new UsageError(`unknown flag --${name}`);
      if (kind === 'bool') {
        flags[name] = value === undefined ? true : value !== 'false';
        continue;
      }
      if (value === undefined) {
        value = argv[++i];
        if (value === undefined || value.startsWith('--')) throw new UsageError(`--${name} needs a value`);
      }
      if (kind === 'list') flags[name].push(value);
      else flags[name] = value;
    } else if (command === null) {
      command = arg;
    } else {
      throw new UsageError(`unexpected argument ${arg}`);
    }
  }
  return { command, flags };
}
