// Stack discovery: which styling engines and component frameworks a source
// uses, from its manifests, config files and file types. Runs before any
// style is read, so the rest of the extraction knows what to look for.

import fs from 'node:fs';
import path from 'node:path';
import { readText } from './walk.mjs';

const CONFIG_NAMES = [
  'package.json', 'angular.json', 'nx.json', 'project.json',
  'tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts', 'tailwind.config.cts', 'tailwind.config.mts',
  'postcss.config.js', 'postcss.config.cjs', 'postcss.config.mjs', 'vite.config.ts', 'vite.config.js', 'nuxt.config.ts', 'next.config.js', 'next.config.mjs',
];

function majorOf(range) {
  const m = /(\d+)/.exec(String(range ?? ''));
  return m ? Number(m[1]) : null;
}

/**
 * Reads package.json files and lists config files found in the given folders
 * (only at their top level) plus those found while walking.
 */
export function readManifests(dirs, walkedFiles) {
  const deps = {};
  const configFiles = new Set();
  const storybookDirs = new Set();
  const tailwindConfigs = new Map();
  const seenPkg = new Set();
  const readPkg = (abs, ref) => {
    if (seenPkg.has(abs)) return;
    seenPkg.add(abs);
    const text = readText(abs);
    if (!text) return;
    try {
      const pkg = JSON.parse(text);
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
        for (const [name, range] of Object.entries(pkg[field] ?? {})) if (!(name in deps)) deps[name] = String(range);
      }
      configFiles.add(ref);
    } catch {
      // an unreadable manifest is ignored
    }
  };
  for (const { dir, ref } of dirs) {
    for (const name of CONFIG_NAMES) {
      const abs = path.join(dir, name);
      let st;
      try {
        st = fs.lstatSync(abs);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      if (name === 'package.json') readPkg(abs, `${ref}/${name}`);
      else configFiles.add(`${ref}/${name}`);
      if (name.startsWith('tailwind.config.')) tailwindConfigs.set(abs, { abs, ref: `${ref}/${name}`, name });
    }
    try {
      if (fs.lstatSync(path.join(dir, '.storybook')).isDirectory()) storybookDirs.add(`${ref}/.storybook`);
    } catch {
      // none
    }
  }
  for (const f of walkedFiles) {
    if (f.name === 'package.json') readPkg(f.abs, f.ref);
    if (CONFIG_NAMES.includes(f.name)) configFiles.add(f.ref);
    if (f.name.startsWith('tailwind.config.')) tailwindConfigs.set(f.abs, { abs: f.abs, ref: f.ref, name: f.name });
    if (f.rel.split('/').includes('.storybook')) storybookDirs.add(f.ref.slice(0, f.ref.indexOf('.storybook') + '.storybook'.length));
  }
  return {
    deps,
    configFiles: [...configFiles].sort(),
    storybook: storybookDirs.size > 0,
    tailwindConfigs: [...tailwindConfigs.values()].sort((a, b) => (a.ref < b.ref ? -1 : 1)),
  };
}

/**
 * @param {{ files: object[], manifests: object, hints: { customProperties: boolean, twTheme: boolean, twDirectives: boolean, twImport: boolean, jsTheme: boolean } }} input
 */
export function discoverStack({ files, manifests, hints }) {
  const deps = manifests.deps;
  const has = (re) => Object.keys(deps).some((d) => re.test(d));
  const exts = new Set(files.map((f) => f.ext));
  const names = files.map((f) => f.name);
  const styling = new Set();
  const frameworks = new Set();
  const unsupported = new Set();

  if (exts.has('.css')) styling.add('css');
  if (hints.customProperties) styling.add('css-custom-properties');
  if (exts.has('.scss') || has(/^(sass|node-sass|sass-embedded)$/)) styling.add('scss');
  if (names.some((n) => /\.module\.(css|scss|sass|less)$/.test(n))) styling.add('css-modules');
  const twMajor = majorOf(deps.tailwindcss ?? deps['@tailwindcss/postcss'] ?? deps['@tailwindcss/vite']);
  const twConfig = manifests.configFiles.some((f) => /\/tailwind\.config\.[cm]?[jt]s$/.test(f));
  if (twConfig || hints.twDirectives || (twMajor !== null && twMajor < 4)) styling.add('tailwind-v3');
  if (hints.twTheme || hints.twImport || (twMajor !== null && twMajor >= 4) || deps['@tailwindcss/postcss'] || deps['@tailwindcss/vite']) styling.add('tailwind-v4');
  if (hints.jsTheme || has(/^(styled-components|@emotion\/|@vanilla-extract\/css|@stitches\/|@mui\/material|@chakra-ui\/|@pandacss\/|styled-system|theme-ui)/)) styling.add('css-in-js');
  if (exts.has('.less')) unsupported.add('less');
  if (exts.has('.sass')) unsupported.add('sass (indented syntax)');
  if (exts.has('.styl')) unsupported.add('stylus');

  if (deps['@angular/core'] || names.some((n) => /\.component\.ts$/.test(n))) frameworks.add('angular');
  if (deps.react || deps['react-dom'] || deps.next || exts.has('.tsx') || exts.has('.jsx')) frameworks.add('react');
  if (deps.vue || deps.nuxt || exts.has('.vue')) frameworks.add('vue');
  if (deps.svelte || exts.has('.svelte')) unsupported.add('svelte');

  const storybook = manifests.storybook || has(/^@storybook\//) || names.some((n) => /\.stories\.[cm]?[jt]sx?$/.test(n));

  return {
    styling: [...styling].sort(),
    frameworks: [...frameworks].sort(),
    storybook,
    unsupported: [...unsupported].sort(),
    configFiles: manifests.configFiles,
    files: countByExt(files),
  };
}

function countByExt(files) {
  const counts = {};
  for (const f of files) counts[f.ext.slice(1)] = (counts[f.ext.slice(1)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
}

