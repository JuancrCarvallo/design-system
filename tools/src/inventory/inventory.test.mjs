import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import {
  FIXTURE,
  INVENTORY_CLI,
  copyFixture,
  editJson,
  readText,
  runTool,
  snapshot,
  writeText,
} from './fixture-helpers.mjs';
import { artboardSlug, artboardUrl, importMatches, kebab } from './inventory.mjs';
import { USED_IN_MARKER, fillUsedIn, usedInLines } from './used-in.mjs';

const fixtureBefore = snapshot(FIXTURE);
after(() => {
  assert.deepEqual(snapshot(FIXTURE), fixtureBefore, 'the fixture itself must never change');
});

const CANVAS = 'https://canvas.example.com/acme';

function screen(design, name, extra) {
  return {
    name,
    path: `${name}.dc.html`,
    title: name,
    page: null,
    kind: 'screen',
    html: `site/${design}/${name}.html`,
    thumb: `site/${design}/thumbs/${name}.webp`,
    artboardUrl: `${CANVAS}/${design}#artboard-${name}`,
    imports: [],
    ...extra,
  };
}

const EXPECTED = {
  schema: 1,
  project: 'Acme',
  designs: [
    {
      id: 'onboarding',
      title: 'Acme — onboarding',
      group: 'Mobile app',
      status: 'published',
      canvas: `${CANVAS}/onboarding`,
      entry: 'Welcome',
      lastVersion: 'v3',
      builtWith: '0.1.0',
      lastPublished: '2027-01-10',
      screens: [
        screen('onboarding', 'Welcome', { imports: ['text-field', 'BUTTON'] }),
        screen('onboarding', 'Profile', { title: 'Your profile', page: 'Setup', imports: ['TextField'] }),
      ],
    },
    {
      id: 'checkout',
      title: 'Acme — checkout flow',
      group: 'Web app',
      status: 'published',
      canvas: `${CANVAS}/checkout`,
      entry: 'Cart',
      lastVersion: 'v12',
      builtWith: '0.1.0',
      lastPublished: '2027-01-15',
      screens: [
        screen('checkout', 'Cart', { imports: ['Button', 'TextField'] }),
        screen('checkout', 'Payment', { title: 'Payment details', page: 'Checkout', imports: ['TextField', 'Button'] }),
        {
          name: 'flows-Order summary',
          path: 'flows/Order summary.dc.html',
          title: 'Order summary',
          page: 'Checkout',
          kind: 'screen',
          html: 'site/checkout/flows-Order summary.html',
          thumb: 'site/checkout/thumbs/flows-Order summary.webp',
          artboardUrl: `${CANVAS}/checkout#artboard-flows-Order-summary`,
          imports: ['button'],
        },
        screen('checkout', 'Button', { kind: 'component', thumb: null }),
      ],
    },
    {
      id: 'settings',
      title: 'Acme — settings',
      group: 'Web app',
      status: 'draft',
      canvas: `${CANVAS}/settings`,
      entry: 'Account',
      lastVersion: null,
      builtWith: null,
      lastPublished: null,
      screens: [],
    },
  ],
  components: [
    {
      name: 'Button',
      status: 'stable',
      note: 'guidelines/components/button.md',
      source: 'acme/acme-web/src/components/button',
      framework: 'react',
      usedIn: [
        { design: 'onboarding', screen: 'Welcome' },
        { design: 'checkout', screen: 'Cart' },
        { design: 'checkout', screen: 'Payment' },
        { design: 'checkout', screen: 'flows-Order summary' },
      ],
    },
    {
      name: 'IconBadge',
      status: 'beta',
      note: 'guidelines/components/icon-badge.md',
      source: 'acme/acme-web/src/components/icon-badge',
      framework: 'react',
      usedIn: [],
    },
    {
      name: 'TextField',
      status: 'stable',
      note: 'guidelines/components/text-field.md',
      source: 'acme/acme-web/src/components/text-field',
      framework: 'react',
      usedIn: [
        { design: 'onboarding', screen: 'Welcome' },
        { design: 'onboarding', screen: 'Profile' },
        { design: 'checkout', screen: 'Cart' },
        { design: 'checkout', screen: 'Payment' },
      ],
    },
  ],
  guidelines: {
    tokenCounts: { color: 9, dimension: 4, fontFamily: 1 },
    sources: [{ repo: 'acme/acme-web', lastSync: '4f2c9a1e0b7d' }],
    designSystem: null,
  },
};

describe('inventory: helpers', () => {
  test('kebab', () => {
    assert.equal(kebab('TextField'), 'text-field');
    assert.equal(kebab('HTTPClient'), 'http-client');
    assert.equal(kebab('primary button'), 'primary-button');
    assert.equal(kebab('icon_badge'), 'icon-badge');
    assert.equal(kebab('Button2'), 'button2');
  });

  test('importMatches is case-insensitive on the name and its kebab form', () => {
    assert.ok(importMatches('Button', 'Button'));
    assert.ok(importMatches('BUTTON', 'Button'));
    assert.ok(importMatches('text-field', 'TextField'));
    assert.ok(importMatches('TEXTFIELD', 'TextField'));
    assert.ok(importMatches('components/TextField.dc.html', 'TextField'));
    assert.ok(!importMatches('Buttons', 'Button'));
    assert.ok(!importMatches('IconButton', 'Button'));
    assert.ok(!importMatches('', 'Button'));
  });

  test('artboard links follow the contract', () => {
    assert.equal(artboardSlug('flows/Order summary.dc.html'), 'flows-Order-summary');
    assert.equal(artboardSlug('Pago (tarjeta).dc.html'), 'Pago--tarjeta-');
    assert.equal(artboardUrl('https://canvas.example.com/x#old', 'A/B.dc.html'), 'https://canvas.example.com/x#artboard-A-B');
    assert.equal(artboardUrl(null, 'A.dc.html'), null);
  });
});

describe('inventory: used-in section', () => {
  const lines = ['- one', '- two'];

  test('replaces what follows the marker up to the next heading, and is idempotent', () => {
    const note = ['---', 'name: X', '---', '', '## Used in', '', USED_IN_MARKER, '- stale', '', '## After', '', 'Kept.', ''].join('\n');
    const once = fillUsedIn(note, lines);
    assert.equal(
      once,
      ['---', 'name: X', '---', '', '## Used in', '', USED_IN_MARKER, '- one', '- two', '', '## After', '', 'Kept.', ''].join('\n'),
    );
    assert.equal(fillUsedIn(once, lines), once);
  });

  test('marker at the end of the file', () => {
    const once = fillUsedIn('# X\n\n## Used in\n\n<!-- used-in -->\n', lines);
    assert.equal(once, '# X\n\n## Used in\n\n<!-- used-in -->\n- one\n- two\n');
    assert.equal(fillUsedIn(once, ['- three']), '# X\n\n## Used in\n\n<!-- used-in -->\n- three\n');
  });

  test('adds the marker under an existing heading, or a new section', () => {
    assert.equal(fillUsedIn('# X\n\n## Used in\n\nold\n', lines), '# X\n\n## Used in\n\n<!-- used-in -->\n- one\n- two\n');
    const added = fillUsedIn('# X\n\nBody.\n', lines);
    assert.equal(added, '# X\n\nBody.\n\n## Used in\n\n<!-- used-in -->\n- one\n- two\n');
    assert.equal(fillUsedIn(added, lines), added);
  });

  test('keeps CRLF line endings', () => {
    const once = fillUsedIn('# X\r\n\r\n<!-- used-in -->\r\n', lines);
    assert.equal(once, '# X\r\n\r\n<!-- used-in -->\r\n- one\r\n- two\r\n');
  });

  test('a marker inside the front matter is not the section', () => {
    const once = fillUsedIn('---\nnote: "<!-- used-in -->"\n---\n\n## Used in\n', lines);
    assert.ok(once.startsWith('---\nnote: "<!-- used-in -->"\n---\n\n## Used in\n\n<!-- used-in -->\n- one'));
  });

  test('list items escape canvas text and link relative to the note', () => {
    const [line] = usedInLines(
      [{ designTitle: 'Acme | [beta] `x`', screenName: '*Cart*', html: 'site/checkout/My Cart.html', artboardUrl: 'javascript:alert(1)' }],
      'guidelines/components/button.md',
    );
    assert.equal(line, '- Acme \\| \\[beta\\] \\`x\\`: [\\*Cart\\*](../../site/checkout/My%20Cart.html)');
    assert.deepEqual(usedInLines([], 'guidelines/components/x.md'), ['Not used in any published screen yet.']);
  });
});

describe('inventory: CLI on the Acme fixture', () => {
  let repo;
  let first;
  before(() => {
    repo = copyFixture();
    first = runTool(INVENTORY_CLI, ['--repo', repo]);
  });
  after(() => fs.rmSync(path.dirname(repo), { recursive: true, force: true }));

  test('writes inventory.json exactly as the contract shows', () => {
    assert.equal(first.code, 0, first.stderr);
    assert.deepEqual(JSON.parse(readText(repo, 'inventory.json')), EXPECTED);
    assert.ok(readText(repo, 'inventory.json').endsWith('}\n'));
  });

  test('reports counts, updated notes and no warnings', () => {
    assert.deepEqual(first.report, {
      ok: true,
      designs: 3,
      screens: 6,
      components: 3,
      notesUpdated: ['guidelines/components/button.md', 'guidelines/components/icon-badge.md', 'guidelines/components/text-field.md'],
      written: [
        'inventory.json',
        'guidelines/components/button.md',
        'guidelines/components/icon-badge.md',
        'guidelines/components/text-field.md',
      ],
      warnings: [],
    });
  });

  test('fills each note’s Used in section and keeps the marker', () => {
    const button = readText(repo, 'guidelines/components/button.md');
    const section = button.slice(button.indexOf('## Used in'));
    assert.equal(
      section,
      [
        '## Used in',
        '',
        USED_IN_MARKER,
        `- Acme — onboarding: [Welcome](../../site/onboarding/Welcome.html) · [artboard](${CANVAS}/onboarding#artboard-Welcome)`,
        `- Acme — checkout flow: [Cart](../../site/checkout/Cart.html) · [artboard](${CANVAS}/checkout#artboard-Cart)`,
        `- Acme — checkout flow: [Payment](../../site/checkout/Payment.html) · [artboard](${CANVAS}/checkout#artboard-Payment)`,
        `- Acme — checkout flow: [flows-Order summary](../../site/checkout/flows-Order%20summary.html) · [artboard](${CANVAS}/checkout#artboard-flows-Order-summary)`,
        '',
      ].join('\n'),
    );
    // Everything before the section is untouched.
    const original = fs.readFileSync(path.join(FIXTURE, 'guidelines/components/button.md'), 'utf8');
    assert.equal(button.slice(0, button.indexOf('## Used in')), original.slice(0, original.indexOf('## Used in')));

    const textField = readText(repo, 'guidelines/components/text-field.md');
    assert.ok(!textField.includes('Stale line'), 'stale generated lines are replaced');
    assert.ok(textField.includes('[Profile](../../site/onboarding/Profile.html)'));

    assert.ok(readText(repo, 'guidelines/components/icon-badge.md').endsWith(`${USED_IN_MARKER}\nNot used in any published screen yet.\n`));
  });

  test('a second run changes nothing', () => {
    const before = snapshot(repo);
    const second = runTool(INVENTORY_CLI, ['--repo', repo]);
    assert.equal(second.code, 0, second.stderr);
    assert.deepEqual(second.report.written, []);
    assert.deepEqual(second.report.notesUpdated, []);
    assert.deepEqual(snapshot(repo), before);
  });

  test('--report writes the same report to a file', () => {
    const file = path.join(path.dirname(repo), 'report.json');
    const r = runTool(INVENTORY_CLI, ['--repo', repo, '--report', file]);
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), r.report);
  });
});

describe('inventory: edge cases', () => {
  test('a published design without a manifest is listed without screens, with a warning', (t) => {
    const repo = copyFixture(t);
    fs.rmSync(path.join(repo, 'site/onboarding/build-manifest.json'));
    const r = runTool(INVENTORY_CLI, ['--repo', repo]);
    assert.equal(r.code, 0, r.stderr);
    const inv = JSON.parse(readText(repo, 'inventory.json'));
    assert.deepEqual(inv.designs.find((d) => d.id === 'onboarding').screens, []);
    assert.equal(r.report.warnings.length, 1);
    assert.match(r.report.warnings[0], /onboarding/);
  });

  test('ungrouped designs are listed last; a missing thumbnail is null', (t) => {
    const repo = copyFixture(t);
    editJson(repo, 'designs.json', (d) => {
      d.designs.push({ id: 'aaa', title: 'Acme — about', canvas: null, group: null, status: 'draft' });
    });
    fs.rmSync(path.join(repo, 'site/checkout/thumbs/Cart.webp'));
    assert.equal(runTool(INVENTORY_CLI, ['--repo', repo]).code, 0);
    const inv = JSON.parse(readText(repo, 'inventory.json'));
    assert.deepEqual(
      inv.designs.map((d) => d.id),
      ['onboarding', 'checkout', 'settings', 'aaa'],
    );
    assert.equal(inv.designs[1].screens[0].thumb, null);
  });

  test('no guidelines and no designs.json give an empty inventory', (t) => {
    const repo = copyFixture(t);
    fs.rmSync(path.join(repo, 'designs.json'));
    fs.rmSync(path.join(repo, 'guidelines'), { recursive: true });
    const r = runTool(INVENTORY_CLI, ['--repo', repo]);
    assert.equal(r.code, 0, r.stderr);
    const inv = JSON.parse(readText(repo, 'inventory.json'));
    assert.deepEqual(inv.designs, []);
    assert.deepEqual(inv.components, []);
    assert.deepEqual(inv.guidelines.tokenCounts, {});
  });

  test('a note without front matter is skipped with a warning', (t) => {
    const repo = copyFixture(t);
    writeText(repo, 'guidelines/components/loose.md', '# Loose\n');
    writeText(repo, 'guidelines/components/README.md', '# Components\n');
    const r = runTool(INVENTORY_CLI, ['--repo', repo]);
    assert.equal(r.code, 0);
    assert.equal(r.report.components, 3);
    assert.deepEqual(r.report.warnings, ['guidelines/components/loose.md has no front matter; it is not listed as a component']);
    assert.equal(readText(repo, 'guidelines/components/loose.md'), '# Loose\n');
  });

  test('usage errors exit 2', (t) => {
    assert.equal(runTool(INVENTORY_CLI, []).code, 2);
    assert.equal(runTool(INVENTORY_CLI, ['--repo']).code, 2);
    assert.equal(runTool(INVENTORY_CLI, ['--repo', '/nonexistent/acme']).code, 2);
    const repo = copyFixture(t);
    assert.equal(runTool(INVENTORY_CLI, ['--repo', repo, '--unknown', 'x']).code, 2);
    fs.rmSync(path.join(repo, 'design-system.json'));
    const r = runTool(INVENTORY_CLI, ['--repo', repo]);
    assert.equal(r.code, 2);
    assert.equal(r.report.ok, false);
    assert.match(r.report.errors[0], /design-system\.json/);
  });

  test('content errors exit 1 and write nothing', (t) => {
    const cases = [
      ['designs.json', '{ "designs": [ '],
      ['designs.json', JSON.stringify({ designs: [{ id: 'a', status: 'draft' }, { id: 'a', status: 'draft' }] })],
      ['designs.json', JSON.stringify({ designs: [{ id: '../escape', status: 'draft' }] })],
      ['site/checkout/build-manifest.json', '{ "screens": 3 }'],
      ['design-system.json', JSON.stringify({ project: 'Acme', publish: { path: '../outside' } })],
    ];
    for (const [rel, text] of cases) {
      const repo = copyFixture(t);
      writeText(repo, rel, text);
      const before = snapshot(repo);
      const r = runTool(INVENTORY_CLI, ['--repo', repo]);
      assert.equal(r.code, 1, `${rel}: ${text}`);
      assert.equal(r.report.ok, false);
      assert.deepEqual(snapshot(repo), before);
    }
  });
});
