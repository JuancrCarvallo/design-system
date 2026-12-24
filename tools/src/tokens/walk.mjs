// Walks source folders and returns only style and component code.
// Never follows symlinks; skips dependencies, build output, VCS folders,
// binaries, images, environment files and anything that looks like secrets.

import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set([
  'node_modules', 'bower_components', 'jspm_packages', 'vendor',
  'dist', 'build', 'out', 'coverage', 'storybook-static', 'tmp', 'temp',
  '.git', '.hg', '.svn', '.angular', '.next', '.nuxt', '.output', '.svelte-kit',
  '.turbo', '.cache', '.parcel-cache', '.vercel', '.netlify', '.yarn', '.pnpm-store',
  '.idea', '.vscode', '.terraform', '__pycache__',
]);

/** Extensions read as style or component code. Everything else is ignored. */
export const CODE_EXTENSIONS = new Set([
  '.css', '.scss', '.sass', '.less', '.styl',
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
  '.vue', '.svelte', '.html', '.htm',
]);

const MAX_BYTES = 512 * 1024;

const SECRET_NAME = /(^\.env)|(\.env$)|(\.env\.)|^environment(\.[\w-]+)*\.[cm]?[jt]s$|secret|credential|private[-_.]?key|id_rsa|id_ed25519|\.pem$|\.key$|\.p12$|\.pfx$|\.crt$|\.cer$|\.der$|\.jks$|\.keystore$|^\.npmrc$|^\.netrc$|^\.pgpass$|^\.htpasswd$/i;
const GENERATED_NAME = /\.min\.(css|js)$|\.map$|\.d\.ts$|\.bundle\.js$|\.chunk\.js$/i;

export function isSecretLike(name) {
  return SECRET_NAME.test(name);
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Pairs each --source with the folder its paths are relative to and a label.
 * @param {{ sources: string[], root?: string|null, labels?: string[] }} opts
 */
export function resolveSources({ sources, root = null, labels = [] }) {
  const absRoot = root ? path.resolve(root) : null;
  return sources.map((src, i) => {
    const dir = path.resolve(src);
    const base = absRoot && isInside(dir, absRoot) ? absRoot : dir;
    let label = labels.length === sources.length ? labels[i] : labels.length === 1 ? labels[0] : path.basename(base);
    label = String(label).replace(/\/+$/, '');
    return { dir, base, label };
  });
}

/**
 * Lists the style and component files of one source, sorted, with POSIX paths.
 * @returns {{ abs: string, rel: string, ext: string, name: string, ref: string, label: string }[]}
 */
export function walkSource(source, { skipped } = {}) {
  const out = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const abs = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name) || isSecretLike(ent.name)) continue;
        visit(abs);
        continue;
      }
      if (!ent.isFile()) continue;
      if (isSecretLike(ent.name)) {
        if (skipped) skipped.secrets++;
        continue;
      }
      if (GENERATED_NAME.test(ent.name)) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) continue;
      let size = 0;
      try {
        size = fs.statSync(abs).size;
      } catch {
        continue;
      }
      if (size > MAX_BYTES) {
        if (skipped) skipped.large++;
        continue;
      }
      const rel = toPosix(path.relative(source.base, abs));
      out.push({ abs, rel, ext, name: ent.name, ref: `${source.label}/${rel}`, label: source.label });
    }
  };
  visit(source.dir);
  return out;
}

/** Walks every source; files reached from two sources are listed once. */
export function walkSources(sources) {
  const skipped = { secrets: 0, large: 0 };
  const seen = new Set();
  const files = [];
  for (const src of sources) {
    for (const f of walkSource(src, { skipped })) {
      if (seen.has(f.abs)) continue;
      seen.add(f.abs);
      files.push(f);
    }
  }
  files.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  return { files, skipped };
}

/** Reads a text file, or returns null when it cannot be read. */
export function readText(abs) {
  try {
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) return null; // binary
    return buf.toString('utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

/** Builds a fast offset -> line function for one text. */
export function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}
