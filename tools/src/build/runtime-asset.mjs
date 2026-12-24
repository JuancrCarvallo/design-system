// Finds the browser runtime shipped with built pages.
// Bundled tool: dist/build.mjs reads dist/assets/runtime.js next to it.
// From sources: bundles src/build/browser/runtime.entry.mjs on the fly with esbuild (a dev dependency).

import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

let cached = null;

export async function loadRuntime() {
  if (cached) return cached;
  const shipped = fileURLToPath(new URL('./assets/runtime.js', import.meta.url));
  if (fs.existsSync(shipped)) {
    cached = fs.readFileSync(shipped, 'utf8');
    return cached;
  }
  const entry = fileURLToPath(new URL('./browser/runtime.entry.mjs', import.meta.url));
  if (!fs.existsSync(entry)) throw new Error('the page runtime (assets/runtime.js) is missing from the plugin');
  let esbuild;
  try {
    const req = createRequire(import.meta.url);
    const id = 'esbuild';
    esbuild = req(id);
  } catch (e) {
    throw new Error('cannot bundle the page runtime: esbuild is not installed (run npm install in tools/)');
  }
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2019'],
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  cached = result.outputFiles[0].text;
  return cached;
}
