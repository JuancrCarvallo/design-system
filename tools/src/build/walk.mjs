// Lists the regular files under a folder without following symbolic links (Node's recursive
// readdir follows linked folders, which could reach files outside the folder).

import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {string} root
 * @param {(name: string) => boolean} [skipDir] folders (by name) not to enter
 * @returns {string[]} sorted POSIX paths relative to root
 */
export function walkFiles(root, skipDir = () => false) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    const abs = rel ? path.join(root, ...rel.split('/')) : root;
    for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isSymbolicLink()) continue;
      if (d.isDirectory()) {
        if (!skipDir(d.name)) stack.push(r);
      } else if (d.isFile()) out.push(r);
    }
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
