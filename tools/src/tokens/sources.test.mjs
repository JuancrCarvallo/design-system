import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractStylesheet, classifySelector, parseScssMap } from './sources/css.mjs';
import { extractTailwindConfig } from './sources/tailwind.mjs';
import { extractJsTheme } from './sources/js-theme.mjs';
import { extractTokens } from './extract.mjs';

test('selectors: :root, theme attributes and classes, components', () => {
  assert.deepEqual(classifySelector(':root'), { kind: 'root', defaultName: null });
  assert.deepEqual(classifySelector(':root, [data-theme="light"]'), { kind: 'root', defaultName: 'light' });
  assert.deepEqual(classifySelector('[data-theme=dark]'), { kind: 'theme', name: 'dark' });
  assert.deepEqual(classifySelector('html.dark'), { kind: 'theme', name: 'dark' });
  assert.deepEqual(classifySelector('.theme-high-contrast'), { kind: 'theme', name: 'high-contrast' });
  assert.deepEqual(classifySelector(':host-context(.dark)'), { kind: 'theme', name: 'dark' });
  assert.deepEqual(classifySelector('.dark .button'), { kind: 'component' });
  assert.deepEqual(classifySelector('.button'), { kind: 'component' });
});

test('custom properties: root, themes, prefers-color-scheme, @theme; responsive overrides are skipped', () => {
  const css = `
:root { --color-a: #fff; }
[data-theme="dark"] { --color-a: #000; }
@media (prefers-color-scheme: dark) { :root { --color-b: #111; } }
@media (min-width: 768px) { :root { --gutter: 24px; } }
@layer base { :root { --color-c: #222; } }
@theme { --color-d: oklch(0.6 0.2 250); --color-*: initial; }
.btn { --btn-bg: var(--color-a); color: var(--color-a); }
`;
  const r = extractStylesheet(css, { file: 'a.css', lang: 'css' });
  const defs = r.defs.map((d) => `${d.cssVar}@${d.context ?? 'base'}${d.twTheme ? ' tw' : ''}`);
  assert.deepEqual(defs, ['--color-a@base', '--color-a@dark', '--color-b@dark', '--color-c@base', '--color-d@base tw']);
  assert.deepEqual(r.skipped.map((s) => s.name), ['--gutter']);
  assert.deepEqual(r.decls.map((d) => d.prop), ['--btn-bg', 'color']);
  assert.equal(r.twTheme, true);
});

test('SCSS: global variables and maps are definitions; component variables are local', () => {
  const scss = `$space-1: 4px !default;\n$radii: (\n  sm: 4px,\n  'md': 8px,\n  nested: (a: 1px),\n);\n.x { $local: 2px; padding: $space-1; }`;
  const g = extractStylesheet(scss, { file: '_tokens.scss', lang: 'scss', global: true });
  assert.deepEqual(g.defs.map((d) => [d.scssVar, d.scssMapKey ?? null, d.input, d.line]), [
    ['$space-1', null, '4px', 1],
    ['$radii', 'sm', '4px', 3],
    ['$radii', 'md', '8px', 4],
    ['$radii', 'nested.a', '1px', 5],
  ]);
  const c = extractStylesheet('$brand: #ff6600;\n.x { color: $brand; }', { file: 'x.component.scss', lang: 'scss', global: false });
  assert.equal(c.defs.length, 0);
  assert.deepEqual(c.localScss, [{ name: '$brand', value: '#ff6600', line: 1 }]);
  assert.deepEqual(parseScssMap('(1, 2)'), null);
});

test('Tailwind v3 config is parsed, never executed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-tw-'));
  try {
    const marker = path.join(dir, 'executed.txt');
    const config = `
require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran');
const colors = require('tailwindcss/colors');
const brand = '#123456';
module.exports = {
  theme: {
    screens: { md: '768px' },
    extend: {
      colors: { brand, gray: colors.gray, primary: { DEFAULT: 'var(--primary)', soft: \`#abcdef\` } },
      fontSize: { sm: ['0.875rem', { lineHeight: '1.25rem' }] },
      spacing: { '0.5': '0.125rem' },
      borderRadius: ({ theme }) => ({ pill: '999px', card: theme('borderRadius.pill') }),
    },
  },
  plugins: [require('x')],
};`;
    const r = extractTailwindConfig(config, { file: 'acme/tailwind.config.js' });
    assert.equal(fs.existsSync(marker), false);
    const got = r.defs.map((d) => `${d.tailwind}=${d.input}`);
    assert.deepEqual(got, [
      'screens.md=768px',
      'colors.brand=#123456',
      'colors.primary.DEFAULT=var(--primary)',
      'colors.primary.soft=#abcdef',
      'fontSize.sm=0.875rem',
      'fontSize.sm[1].lineHeight=1.25rem',
      'spacing.0.5=0.125rem',
      'borderRadius.pill=999px',
      "borderRadius.card=theme('borderRadius.pill')",
    ]);
    const unresolved = r.unresolved.map((u) => u.name);
    assert.ok(unresolved.includes('theme.extend.colors.gray'));
    assert.ok(unresolved.includes('plugins'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CSS-in-JS theme objects are read statically', () => {
  const src = `
import { createTheme } from '@mui/material/styles';
const palette = { blue: '#2563eb' };
export const theme = {
  colors: { primary: palette.blue, text: '#111111' },
  space: [0, 4, 8],
  fonts: { body: 'Inter, sans-serif' },
  radii: { md: '8px' },
};
export const darkTheme = { colors: { text: '#eeeeee' } };
export const muiTheme = createTheme({ palette: { secondary: { main: '#ff0000' } } });
`;
  const r = extractJsTheme(src, { file: 'acme/src/theme.ts' });
  assert.equal(r.found, true);
  const got = r.defs.map((d) => `${d.themePath}=${JSON.stringify(d.input)}@${d.context ?? 'base'}`);
  assert.deepEqual(got, [
    'theme.colors.primary="#2563eb"@base',
    'theme.colors.text="#111111"@base',
    'theme.space.0="0px"@base',
    'theme.space.1="4px"@base',
    'theme.space.2="8px"@base',
    'theme.fonts.body="Inter, sans-serif"@base',
    'theme.radii.md="8px"@base',
    'darkTheme.colors.text="#eeeeee"@dark',
    'muiTheme.palette.secondary.main="#ff0000"@base',
  ]);
});

test('Tailwind v4 @theme and a CSS-in-JS theme go through the whole extraction', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-v4-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { tailwindcss: '^4.0.0', react: '^19.0.0', 'styled-components': '^6.0.0' } }));
    fs.writeFileSync(
      path.join(dir, 'src/app.css'),
      '@import "tailwindcss";\n@theme {\n  --color-acme-500: oklch(0.62 0.19 259);\n  --color-primary: var(--color-acme-500);\n  --spacing: 0.25rem;\n  --radius-lg: 0.5rem;\n  --font-display: "Acme Sans", sans-serif;\n}\n',
    );
    fs.writeFileSync(path.join(dir, 'src/theme.ts'), "export const theme = { colors: { accent: '#ff8800' }, space: { gutter: '24px' } };\n");
    fs.writeFileSync(path.join(dir, 'src/Badge.tsx'), 'export function Badge() { return <span className="bg-primary rounded-lg p-[7px]">x</span>; }\n');
    const out = path.join(dir, 'out');
    const report = extractTokens({ sources: [dir], out, project: 'Acme', labels: ['acme/acme-ui'] });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.ok(report.stack.styling.includes('tailwind-v4'));
    assert.ok(report.stack.styling.includes('css-in-js'));
    const prim = JSON.parse(fs.readFileSync(path.join(out, 'tokens/primitives.tokens.json'), 'utf8'));
    const sem = JSON.parse(fs.readFileSync(path.join(out, 'tokens/semantic.tokens.json'), 'utf8'));
    assert.equal(prim.color.acme['500'].$value.colorSpace, 'oklch');
    assert.equal(prim.color.acme['500'].$extensions['design-system-plugin'].tailwindTheme, true);
    assert.equal(sem.color.primary.$value, '{color.acme.500}');
    assert.match(sem.color.primary.$description, /Badge\.tsx/);
    assert.deepEqual(prim.space.$root.$value, { value: 0.25, unit: 'rem' });
    assert.equal(prim.color.accent.$extensions['design-system-plugin'].themePath, 'theme.colors.accent');
    assert.deepEqual(prim.font.family.display.$value, ['Acme Sans', 'sans-serif']);
    const devs = fs.readFileSync(path.join(out, 'deviations.md'), 'utf8');
    assert.match(devs, /Tailwind arbitrary value \| `p` \| `p-\[7px\]`/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
