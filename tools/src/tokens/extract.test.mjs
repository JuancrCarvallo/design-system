import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './main.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(here, '../../test/fixtures/acme-web');
const LABEL = 'acme/acme-web';
let tmp;

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-tokens-'));
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function run(argv) {
  let stdout = '';
  let stderr = '';
  const code = await main(argv, { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) });
  return { code, report: JSON.parse(stdout), stderr };
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const ext = (t) => t.$extensions['design-system-plugin'];

function snapshot(dir) {
  const out = {};
  for (const rel of fs.readdirSync(dir, { recursive: true }).sort()) {
    const abs = path.join(dir, rel);
    if (fs.statSync(abs).isFile()) out[rel.split(path.sep).join('/')] = fs.readFileSync(abs, 'utf8');
  }
  return out;
}

function lineOf(file, needle) {
  const lines = fs.readFileSync(path.join(FIXTURE, file), 'utf8').split('\n');
  const i = lines.findIndex((l) => l.includes(needle));
  assert.ok(i >= 0, `${needle} not in ${file}`);
  return i + 1;
}

test('extract writes Design Tokens files that validate', async () => {
  const out = path.join(tmp, 'guidelines');
  const { code, report, stderr } = await run(['extract', '--source', FIXTURE, '--out', out, '--project', 'Acme', '--label', LABEL]);
  assert.equal(code, 0, stderr);
  assert.equal(report.ok, true);
  assert.deepEqual(report.stack.styling, ['css', 'css-custom-properties', 'css-modules', 'scss', 'tailwind-v3']);
  assert.deepEqual(report.stack.frameworks, ['angular', 'react', 'vue']);
  assert.equal(report.stack.storybook, true);
  assert.deepEqual(report.themes, ['light', 'dark']);
  assert.deepEqual(report.files.sort(), [
    'colors.md', 'deviations.md', 'spacing-and-layout.md', 'tokens/primitives.tokens.json', 'tokens/product.resolver.json',
    'tokens/semantic.tokens.json', 'tokens/themes/dark.tokens.json', 'tokens/themes/light.tokens.json', 'typography.md',
  ]);
  assert.ok(report.counts.color >= 20 && report.counts.dimension >= 15, JSON.stringify(report.counts));
  assert.equal(report.changes.added.length, Object.values(report.counts).reduce((a, b) => a + b, 0) + 3); // themed tokens count once per theme

  const v = await run(['validate', '--dir', path.join(out, 'tokens')]);
  assert.equal(v.code, 0, JSON.stringify(v.report.errors));
  assert.deepEqual(v.report.contexts, ['theme=light', 'theme=dark']);
});

test('known primitives, aliases and provenance', () => {
  const dir = path.join(tmp, 'guidelines/tokens');
  const prim = readJson(path.join(dir, 'primitives.tokens.json'));
  const sem = readJson(path.join(dir, 'semantic.tokens.json'));

  assert.equal(prim.color.$type, 'color');
  assert.deepEqual(prim.color.ocean['500'].$value, { colorSpace: 'srgb', components: [0.1216, 0.498, 0.7137], hex: '#1f7fb6' });
  assert.deepEqual(ext(prim.color.ocean['500']), { source: `${LABEL}/src/styles/tokens.css:${lineOf('src/styles/tokens.css', '--color-ocean-500')}`, cssVar: '--color-ocean-500' });
  assert.equal(prim.color.red['600'].$value.hex, '#c8323c'); // from rgb()
  assert.equal(prim.color.green['600'].$value.colorSpace, 'srgb'); // from hsl()
  assert.equal(prim.color.border.$value.alpha, 0.12);

  // SCSS scale and maps
  assert.deepEqual(prim.space['4'].$value, { value: 16, unit: 'px' });
  assert.equal(ext(prim.space['4']).scssVar, '$space-4');
  assert.deepEqual(prim.breakpoint.md.$value, { value: 768, unit: 'px' });
  assert.deepEqual(ext(prim.breakpoint.md), { source: `${LABEL}/src/styles/_spacing.scss:${lineOf('src/styles/_spacing.scss', 'md: 768px')}`, scssVar: '$breakpoints', scssMapKey: 'md' });

  // Tailwind v3 config
  assert.deepEqual(prim.font.family.display.$value, ['Acme Display', 'Georgia', 'serif']);
  assert.equal(ext(prim.font.family.display).tailwind, 'fontFamily.display');
  assert.deepEqual(prim.space['18'].$value, { value: 4.5, unit: 'rem' });
  assert.deepEqual(prim.shadow.overlay.$value.offsetY, { value: 8, unit: 'px' });
  assert.deepEqual(prim.duration.slow.$value, { value: 300, unit: 'ms' });
  assert.deepEqual(prim.easing.standard.$value, [0.2, 0, 0, 1]);
  assert.equal(prim['z-index'].modal.$value, 100);

  // semantic aliases
  assert.equal(sem.color.primary.$value, '{color.ocean.500}');
  assert.equal(ext(sem.color.primary).cssVar, '--color-primary');
  assert.equal(ext(sem.color.primary).tailwind, 'colors.primary'); // Tailwind's var(--color-primary) is the same token
  assert.equal(sem.color.danger.$value, '{color.red.600}'); // a role-named literal equal to a palette colour
  assert.equal(sem.color.brand.$root.$value, '{color.ocean.500}'); // Tailwind DEFAULT
  assert.equal(sem.radius.panel.$value, '{radius.card}'); // theme('borderRadius.card')
  assert.equal(sem.size['layout-gutter'].$value, '{space.4}'); // SCSS map entry pointing at a variable
  assert.match(sem.color.primary.$description, /^Used in \d+ files?: /);
  for (const t of [sem.color.primary, sem.color.danger, sem.radius.panel]) assert.equal(typeof t.$description, 'string');
});

test('themes: a resolver modifier and one file per theme', () => {
  const dir = path.join(tmp, 'guidelines/tokens');
  const resolver = readJson(path.join(dir, 'product.resolver.json'));
  assert.equal(resolver.version, '2025.10');
  assert.deepEqual(resolver.modifiers.theme.default, 'light');
  assert.deepEqual(Object.keys(resolver.modifiers.theme.contexts), ['light', 'dark']);
  const light = readJson(path.join(dir, 'themes/light.tokens.json'));
  const dark = readJson(path.join(dir, 'themes/dark.tokens.json'));
  assert.equal(light.color.surface.$value, '{color.white}');
  assert.equal(dark.color.surface.$value, '{color.sand.900}');
  assert.equal(dark.color['text-muted'].$value.hex, '#a3a9b3');
  assert.deepEqual(Object.keys(light.color).filter((k) => !k.startsWith('$')).sort(), Object.keys(dark.color).filter((k) => !k.startsWith('$')).sort());
  const sem = readJson(path.join(dir, 'semantic.tokens.json'));
  assert.equal(sem.color.surface, undefined, 'themed tokens live in the theme files only');
});

test('notes list values, descriptions and alias chains; deviations have file and line', () => {
  const g = path.join(tmp, 'guidelines');
  const colors = fs.readFileSync(path.join(g, 'colors.md'), 'utf8');
  assert.match(colors, /^# Acme colours/);
  assert.match(colors, /\| `color\.primary` \| `#1f7fb6` \| `\{color\.primary\} → \{color\.ocean\.500\}` \| Used in/);
  assert.match(colors, /\| `color\.surface` \| light: `#ffffff`<br>dark: `#1e1b16` \|/);
  const type = fs.readFileSync(path.join(g, 'typography.md'), 'utf8');
  assert.match(type, /## Font families/);
  assert.match(type, /`font\.size\.lg` \| `1\.25rem`/);
  const layout = fs.readFileSync(path.join(g, 'spacing-and-layout.md'), 'utf8');
  assert.match(layout, /`radius\.panel` \| `12px` \| `\{radius\.panel\} → \{radius\.card\}`/);
  assert.match(layout, /## Motion/);

  const devs = fs.readFileSync(path.join(g, 'deviations.md'), 'utf8');
  assert.match(devs, /3 deviations in 3 files\./);
  assert.match(devs, new RegExp(`\\| ${lineOf('src/app/button/button.component.scss', 'padding: 13px')} \\| Spacing off the scale \\| \`padding\` \\| \`13px\` \\| \`space\\.3 = 12px\` \\|`));
  assert.match(devs, new RegExp(`\\| ${lineOf('src/react/Card.tsx', 'style={{')} \\| Inline style \\| \`style\` \\| \`\\{\\{ marginTop: 13 \\}\\}\` \\|`));
  assert.match(devs, new RegExp(`\\| ${lineOf('src/vue/Alert.vue', '#7c3aed')} \\| Colour not in the palette \\| \`border-left\` \\| \`#7c3aed\` \\|`));
});

test('running twice gives identical bytes and reports no changes', async () => {
  const out = path.join(tmp, 'guidelines');
  const before = snapshot(out);
  const { code, report } = await run(['extract', '--source', FIXTURE, '--out', out, '--project', 'Acme', '--label', LABEL]);
  assert.equal(code, 0);
  assert.deepEqual(report.changes, { added: [], removed: [], changed: [], deprecated: [] });
  assert.deepEqual(snapshot(out), before);
});

test('a token removed from the code is deprecated for one sync, then removed', async () => {
  const src = path.join(tmp, 'acme-copy');
  fs.cpSync(FIXTURE, src, { recursive: true });
  const out = path.join(tmp, 'copy-guidelines');
  const args = ['extract', '--source', src, '--out', out, '--project', 'Acme', '--label', LABEL];
  assert.equal((await run(args)).code, 0);
  const css = path.join(src, 'src/styles/tokens.css');
  fs.writeFileSync(css, fs.readFileSync(css, 'utf8').replace(/\n\s*--z-modal: 100;/, ''));

  const second = await run(args);
  assert.equal(second.code, 0);
  assert.deepEqual(second.report.changes.removed, ['z-index.modal']);
  assert.deepEqual(second.report.changes.deprecated, ['z-index.modal']);
  let prim = readJson(path.join(out, 'tokens/primitives.tokens.json'));
  assert.match(prim['z-index'].modal.$deprecated, /removed on the next sync/);
  assert.equal((await run(['validate', '--dir', path.join(out, 'tokens')])).code, 0);

  const third = await run(args);
  assert.deepEqual(third.report.changes.removed, ['z-index.modal']);
  assert.deepEqual(third.report.changes.deprecated, []);
  prim = readJson(path.join(out, 'tokens/primitives.tokens.json'));
  assert.equal(prim['z-index'], undefined);
});

test('only style and component code is read: no dependencies, secrets or environment files', async () => {
  const src = path.join(tmp, 'acme-secrets');
  fs.cpSync(FIXTURE, src, { recursive: true });
  fs.writeFileSync(path.join(src, '.env'), 'ACME_BRAND=#010203\n');
  fs.writeFileSync(path.join(src, 'src/styles/secrets.scss'), '$leak-color: #020304;\n');
  fs.mkdirSync(path.join(src, 'node_modules/vendor'), { recursive: true });
  fs.writeFileSync(path.join(src, 'node_modules/vendor/vendor.css'), ':root { --color-vendor: #030405; }\n');
  fs.mkdirSync(path.join(src, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(src, 'dist/app.css'), ':root { --color-built: #040506; }\n');
  const out = path.join(tmp, 'secrets-guidelines');
  const { code, report } = await run(['extract', '--source', src, '--out', out, '--project', 'Acme', '--label', LABEL]);
  assert.equal(code, 0);
  assert.equal(report.skipped.secretLikeFiles, 2);
  const all = Object.values(snapshot(out)).join('\n');
  for (const leaked of ['#010203', '#020304', '#030405', '#040506', 'vendor', 'leak']) assert.ok(!all.includes(leaked), leaked);
});

test('dry run writes nothing; bad usage exits 2', async () => {
  const out = path.join(tmp, 'dry');
  const dry = await run(['extract', '--source', FIXTURE, '--out', out, '--project', 'Acme', '--dry-run']);
  assert.equal(dry.code, 0);
  assert.equal(dry.report.written, false);
  assert.equal(fs.existsSync(out), false);
  assert.equal((await run(['extract', '--out', out, '--project', 'Acme'])).code, 2);
  assert.equal((await run(['extract', '--source', path.join(tmp, 'missing'), '--out', out, '--project', 'Acme'])).code, 2);
  assert.equal((await run(['extract', '--source', FIXTURE, '--out', out])).code, 2);
  assert.equal((await run(['extract', '--source', FIXTURE, '--bogus', 'x'])).code, 2);
  assert.equal((await run(['frobnicate'])).code, 2);
});
