// Checks the plugin's own files: the two manifests, the project template,
// the changelog and the README's links.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

const PLACEHOLDERS = ['__PROJECT__', '__OWNER__', '__REPO__', '__PLUGIN_REPO__'];
const ACME = {
  __PROJECT__: 'Acme',
  __OWNER__: 'acme-org',
  __REPO__: 'acme-design-system',
  __PLUGIN_REPO__: 'acme-org/design-system',
};

const TEMPLATE_FILES = [
  '.claude/settings.json',
  '.gitignore',
  'CHANGELOG.md',
  'README.md',
  'design-system.json',
  'designs.json',
  'guidelines/README.md',
  'site/.gitkeep',
];

function listFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.relative(dir, path.join(d.parentPath ?? d.path, d.name)).split(path.sep).join('/'))
    .sort();
}

function fillTemplate(text) {
  return text.replace(/__PLUGIN_REPO__|__PROJECT__|__OWNER__|__REPO__/g, (p) => ACME[p]);
}

test('plugin.json: name, version, description, repository', () => {
  const plugin = readJson('.claude-plugin/plugin.json');
  assert.equal(plugin.name, 'design-system');
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  assert.equal(typeof plugin.description, 'string');
  assert.ok(plugin.description.length > 20);
  assert.equal(plugin.repository, 'https://github.com/JuancrCarvallo/design-system');
  assert.ok(Array.isArray(plugin.keywords) && plugin.keywords.length > 0);
  if (plugin.author) assert.equal(typeof plugin.author.name, 'string');
});

test('marketplace.json: one plugin, "design-system", from the repo root, version only in plugin.json', () => {
  const market = readJson('.claude-plugin/marketplace.json');
  assert.equal(market.name, 'design-system');
  assert.equal(typeof market.owner?.name, 'string');
  assert.ok(market.owner.name.length > 0);
  assert.equal(market.plugins.length, 1);
  const [entry] = market.plugins;
  assert.equal(entry.name, 'design-system');
  assert.equal(entry.source, './');
  assert.equal(entry.version, undefined, 'set the version in plugin.json only');
  assert.equal(market.version, undefined);
  assert.equal(market.metadata?.version, undefined);
});

test('CHANGELOG.md has an entry for the current version', () => {
  const { version } = readJson('.claude-plugin/plugin.json');
  const headings = read('CHANGELOG.md').split('\n').filter((l) => l.startsWith('## '));
  assert.ok(headings.length > 0);
  assert.ok(headings[0].includes(version), `the newest CHANGELOG entry should name ${version}: ${headings[0]}`);
});

test('template/ holds exactly the files the contracts list', () => {
  assert.deepEqual(listFiles(path.join(REPO, 'template')), [...TEMPLATE_FILES].sort());
});

test('template uses only the four placeholders, and fills into valid files', () => {
  for (const rel of TEMPLATE_FILES) {
    const text = read(`template/${rel}`);
    for (const token of text.match(/__[A-Z_]+__/g) ?? []) {
      assert.ok(PLACEHOLDERS.includes(token), `template/${rel}: unknown placeholder ${token}`);
    }
    const filled = fillTemplate(text);
    assert.ok(!/__[A-Z_]+__/.test(filled), `template/${rel}: placeholder left after filling`);
    if (rel.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(filled), `template/${rel} is not valid JSON once filled`);
  }
});

test('template .claude/settings.json declares the marketplace and enables the plugin', () => {
  const settings = JSON.parse(fillTemplate(read('template/.claude/settings.json')));
  assert.deepEqual(settings, {
    extraKnownMarketplaces: {
      'design-system': { source: { source: 'github', repo: 'acme-org/design-system' } },
    },
    enabledPlugins: { 'design-system@design-system': true },
  });
});

test('template design-system.json and designs.json follow the spec', () => {
  const config = JSON.parse(fillTemplate(read('template/design-system.json')));
  assert.deepEqual(config, {
    project: 'Acme',
    publish: { repo: 'acme-org/acme-design-system', branch: 'main', path: 'site' },
    guidelines: { sources: [], designSystem: null },
  });
  assert.deepEqual(readJson('template/designs.json'), { designs: [] });
});

test('.gitignore keeps tools/dist/ in git', () => {
  const lines = read('.gitignore')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  for (const required of ['node_modules/', '.DS_Store', '*.log', 'tools/.cache/']) {
    assert.ok(lines.includes(required), `.gitignore should contain ${required}`);
  }
  assert.ok(!lines.some((l) => /(^|\/)dist\/?$/.test(l) || l === 'dist'), 'dist/ must not be ignored');
});

test('README links point at files that exist and give the install commands', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('/plugin marketplace add JuancrCarvallo/design-system'));
  assert.ok(readme.includes('/plugin install design-system@design-system'));
  assert.ok(readme.includes('claude.ai/customize/plugins'));
  assert.ok(readme.includes('github.com/bronz3beard/ai.tech-lead-stack'));
  const local = [...readme.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map((m) => m[1]).filter((href) => !/^[a-z]+:/.test(href));
  assert.ok(local.includes('SPEC.md') && local.includes('docs/contracts.md'));
  for (const href of local) assert.ok(fs.existsSync(path.join(REPO, href)), `README links to a missing file: ${href}`);
});
