// Finds Playwright for the page check: tools/node_modules when present (development), else a
// copy installed once into ${XDG_CACHE_HOME:-$HOME/.cache}/design-system-plugin/. Chromium is
// installed on first use when it is missing.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLAYWRIGHT_VERSION = '1.66.1';
const TOOLS_PACKAGE = 'design-system-plugin-tools';

export class EnvError extends Error {}

/** The plugin's tools/ folder: the nearest parent holding its package.json. */
export function findToolsDir(start = path.dirname(fileURLToPath(import.meta.url))) {
  let dir = start;
  for (let i = 0; i < 4; i++) {
    const pkg = path.join(dir, 'package.json');
    if (fs.existsSync(pkg)) {
      try {
        if (JSON.parse(fs.readFileSync(pkg, 'utf8')).name === TOOLS_PACKAGE) return dir;
      } catch {
        // not ours
      }
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

export function cacheDir(env = process.env) {
  const base = env.XDG_CACHE_HOME && path.isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : path.join(os.homedir(), '.cache');
  return path.join(base, 'design-system-plugin');
}

function readVersion(pkgJson) {
  try {
    return JSON.parse(fs.readFileSync(pkgJson, 'utf8')).version;
  } catch {
    return null;
  }
}

/**
 * Where to load Playwright from, without installing anything.
 * @returns {null | { root: string, source: 'local' | 'cache' }} root holds node_modules/playwright
 */
export function locatePlaywright({ toolsDir, cache }) {
  if (toolsDir && fs.existsSync(path.join(toolsDir, 'node_modules', 'playwright', 'package.json'))) {
    return { root: toolsDir, source: 'local' };
  }
  if (cache && readVersion(path.join(cache, 'node_modules', 'playwright', 'package.json')) === PLAYWRIGHT_VERSION) {
    return { root: cache, source: 'cache' };
  }
  return null;
}

function installIntoCache(cache, log) {
  log(`check: installing playwright@${PLAYWRIGHT_VERSION} into ${cache} (first run only)`);
  fs.mkdirSync(cache, { recursive: true });
  const pkg = path.join(cache, 'package.json');
  if (!fs.existsSync(pkg)) fs.writeFileSync(pkg, JSON.stringify({ name: 'design-system-plugin-cache', private: true }, null, 2) + '\n');
  const win = process.platform === 'win32';
  const r = spawnSync(win ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--save-exact', `playwright@${PLAYWRIGHT_VERSION}`], {
    cwd: cache,
    stdio: ['ignore', 2, 2],
    shell: win,
  });
  if (r.error || r.status !== 0) {
    throw new EnvError(`could not install Playwright (${r.error ? r.error.message : `npm exited with ${r.status}`}); the page check needs network access once`);
  }
}

/** @returns {Promise<{ chromium: any, cli: string, source: string }>} */
export async function loadPlaywright({ log = () => {} } = {}) {
  const toolsDir = findToolsDir();
  const cache = cacheDir();
  let loc = locatePlaywright({ toolsDir, cache });
  if (!loc) {
    installIntoCache(cache, log);
    loc = locatePlaywright({ toolsDir: null, cache });
    if (!loc) throw new EnvError('Playwright was installed but cannot be found');
  }
  const req = createRequire(path.join(loc.root, 'node_modules', 'noop.js'));
  const id = 'playwright';
  let pw;
  try {
    pw = req(id);
  } catch (e) {
    throw new EnvError(`cannot load Playwright from ${loc.root}: ${e.message}`);
  }
  return { chromium: pw.chromium, cli: path.join(loc.root, 'node_modules', 'playwright', 'cli.js'), source: loc.source };
}

/** Chromium flags for the check: WebRTC may not open direct UDP connections (no proxy is set, so none). */
export const CHROMIUM_ARGS = ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'];

/** Launches headless Chromium, installing it first if Playwright reports it missing. */
export async function launchChromium(pw, { log = () => {} } = {}) {
  try {
    return await pw.chromium.launch({ headless: true, args: CHROMIUM_ARGS });
  } catch (e) {
    if (!/Executable doesn't exist|playwright install|browserType\.launch/i.test(String(e && e.message))) throw new EnvError(`cannot start Chromium: ${e.message}`);
    log('check: installing Chromium for Playwright (first run only)');
    const r = spawnSync(process.execPath, [pw.cli, 'install', 'chromium'], { stdio: ['ignore', 2, 2] });
    if (r.error || r.status !== 0) throw new EnvError('could not install Chromium for the page check');
    try {
      return await pw.chromium.launch({ headless: true, args: CHROMIUM_ARGS });
    } catch (e2) {
      throw new EnvError(`cannot start Chromium: ${e2.message}`);
    }
  }
}
