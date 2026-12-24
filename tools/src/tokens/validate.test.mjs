import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateFiles, shapeError } from './validate.mjs';
import { main } from './main.mjs';

const files = (obj) => new Map(Object.entries(obj).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const blue = { colorSpace: 'srgb', components: [0.1451, 0.3882, 0.9216], hex: '#2563eb' };
const resolver = (extra = {}) => ({
  version: '2025.10',
  sets: { base: { sources: [{ $ref: 'primitives.tokens.json' }, { $ref: 'semantic.tokens.json' }] } },
  resolutionOrder: [{ $ref: '#/sets/base' }],
  ...extra,
});
const messages = (r) => r.errors.map((e) => `${e.file} ${e.path}: ${e.message}`).join('\n');

test('a valid set with a theme modifier passes', () => {
  const r = validateFiles(
    files({
      'primitives.tokens.json': {
        color: { $type: 'color', blue: { 600: { $value: blue } }, white: { $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' } } },
        space: { $type: 'dimension', 4: { $value: { value: 16, unit: 'px' } } },
        shadow: { card: { $type: 'shadow', $value: { color: '{color.blue.600}', offsetX: { value: 0, unit: 'px' }, offsetY: { value: 1, unit: 'px' }, blur: { value: 3, unit: 'px' }, spread: { value: 0, unit: 'px' } } } },
        accent: { $root: { $type: 'color', $value: '{color.blue.600}' }, soft: { $type: 'color', $value: '{accent.$root}' } },
      },
      'semantic.tokens.json': { color: { action: { $type: 'color', $value: '{color.blue.600}', $description: 'Buttons' } } },
      'themes/light.tokens.json': { color: { surface: { $type: 'color', $value: '{color.white}' } } },
      'themes/dark.tokens.json': { color: { surface: { $type: 'color', $value: '{color.blue.600}' } } },
      'product.resolver.json': resolver({
        modifiers: { theme: { contexts: { light: [{ $ref: 'themes/light.tokens.json' }], dark: [{ $ref: 'themes/dark.tokens.json' }] }, default: 'light' } },
        resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
      }),
    }),
  );
  assert.equal(r.ok, true, messages(r));
  assert.deepEqual(r.contexts, ['theme=light', 'theme=dark']);
});

test('catches a reference cycle', () => {
  const r = validateFiles(
    files({
      'primitives.tokens.json': { color: { $type: 'color', a: { $value: '{color.b}' }, b: { $value: '{color.c}' }, c: { $value: '{color.a}' } } },
      'semantic.tokens.json': {},
      'product.resolver.json': resolver(),
    }),
  );
  assert.equal(r.ok, false);
  assert.match(messages(r), /circular reference/);
});

test('catches a token without a type', () => {
  const r = validateFiles(files({ 'primitives.tokens.json': { space: { 4: { $value: { value: 16, unit: 'px' } } } }, 'semantic.tokens.json': {}, 'product.resolver.json': resolver() }));
  assert.equal(r.ok, false);
  assert.match(messages(r), /space\.4: token has no \$type/);
});

test('an alias takes its type from the token it points at', () => {
  const r = validateFiles(files({ 'primitives.tokens.json': { color: { $type: 'color', blue: { $value: blue } } }, 'semantic.tokens.json': { brand: { $value: '{color.blue}' } }, 'product.resolver.json': resolver() }));
  assert.equal(r.ok, true, messages(r));
});

test('catches bad colour shapes', () => {
  const r = validateFiles(
    files({
      'primitives.tokens.json': {
        color: {
          $type: 'color',
          hexString: { $value: '#2563eb' },
          outOfRange: { $value: { colorSpace: 'srgb', components: [2, 0, 0] } },
          noSpace: { $value: { components: [0, 0, 0] } },
          badHex: { $value: { colorSpace: 'srgb', components: [0, 0, 0], hex: '#000' } },
        },
      },
      'semantic.tokens.json': {},
      'product.resolver.json': resolver(),
    }),
  );
  const m = messages(r);
  assert.match(m, /color\.hexString: \$value: a colour must be an object/);
  assert.match(m, /color\.outOfRange: \$value\.components: srgb components must be between 0 and 1/);
  assert.match(m, /color\.noSpace: \$value\.colorSpace: unknown colour space/);
  assert.match(m, /color\.badHex: \$value\.hex/);
});

test('catches bad dimensions, durations, names, unresolved aliases and type mismatches', () => {
  const r = validateFiles(
    files({
      'primitives.tokens.json': {
        space: { $type: 'dimension', bad: { $value: '16px' }, em: { $value: { value: 1, unit: 'em' } } },
        motion: { $type: 'duration', fast: { $value: 200 } },
        'a.b': { $type: 'number', $value: 1 },
        color: { $type: 'color', blue: { $value: blue } },
      },
      'semantic.tokens.json': {
        x: { $type: 'color', $value: '{color.missing}' },
        y: { $type: 'dimension', $value: '{color.blue}' },
        z: { $type: 'color', $value: '{color}' },
        w: { $type: 'color', $value: 'prefix {color.blue}' },
        t: { $type: 'colour', $value: 1 },
      },
      'product.resolver.json': resolver(),
    }),
  );
  const m = messages(r);
  assert.match(m, /space\.bad: \$value: a dimension must be/);
  assert.match(m, /space\.em: \$value: a dimension must be/);
  assert.match(m, /motion\.fast: \$value: a duration must be/);
  assert.match(m, /a\.b: name "a\.b" contains/);
  assert.match(m, /x: \{color\.missing\} does not resolve/);
  assert.match(m, /y: \$type dimension does not match the color token/);
  assert.match(m, /z: \{color\} points at a group/);
  assert.match(m, /w: \$value: a reference must be the whole value/);
  assert.match(m, /t: unknown \$type "colour"/);
});

test('catches unknown properties, bad JSON and broken resolver references', () => {
  const r = validateFiles(
    files({
      'primitives.tokens.json': { color: { $type: 'color', $whatever: 1, blue: { $value: blue, $extra: true, child: {} } } },
      'semantic.tokens.json': '{ not json',
      'product.resolver.json': { version: '2025.9', sets: { base: { sources: [{ $ref: 'missing.tokens.json' }] } }, resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/nope' }] },
    }),
  );
  const m = messages(r);
  assert.match(m, /unknown group property \$whatever/);
  assert.match(m, /unknown token property \$extra/);
  assert.match(m, /a token cannot contain "child"/);
  assert.match(m, /semantic\.tokens\.json : invalid JSON/);
  assert.match(m, /version must be "2025\.10"/);
  assert.match(m, /missing\.tokens\.json does not exist/);
  assert.match(m, /#\/modifiers\/nope does not resolve/);
});

test('composite sub-values are checked, aliases included', () => {
  assert.equal(shapeError('border', { color: { colorSpace: 'srgb', components: [0, 0, 0] }, width: { value: 1, unit: 'px' }, style: 'solid' }), null);
  assert.match(shapeError('border', { color: '#000', width: { value: 1, unit: 'px' }, style: 'solid' }), /color: a colour must be/);
  assert.match(shapeError('typography', { fontFamily: 'Inter', fontSize: { value: 16, unit: 'px' }, fontWeight: 400, letterSpacing: { value: 0, unit: 'px' }, lineHeight: '1.5' }), /lineHeight: must be a number/);
  assert.equal(shapeError('cubicBezier', [0.4, 0, 0.2, 1]), null);
  assert.match(shapeError('gradient', [{ color: { colorSpace: 'srgb', components: [0, 0, 0] }, position: 2 }]), /position/);
});

test('the CLI exits 1 on errors and 2 on bad usage', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-validate-'));
  try {
    fs.writeFileSync(path.join(dir, 'primitives.tokens.json'), JSON.stringify({ size: { 1: { $value: { value: 1, unit: 'px' } } } }));
    let out = '';
    const io = { stdout: (s) => (out += s), stderr: () => {} };
    assert.equal(await main(['validate', '--dir', dir], io), 1);
    const report = JSON.parse(out);
    assert.equal(report.ok, false);
    assert.equal(report.errors[0].path, 'size.1');
    out = '';
    assert.equal(await main(['validate'], io), 2);
    out = '';
    assert.equal(await main(['validate', '--dir', path.join(dir, 'nope')], io), 2);
    assert.equal(JSON.parse(out).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
