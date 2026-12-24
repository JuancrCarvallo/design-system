import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { main as tokensMain } from '../tokens/main.mjs';
import { main } from './main.mjs';
import { parseSource } from '../tokens/static-eval.mjs';
import { analyzeReact } from './react.mjs';
import { analyzeVue } from './vue.mjs';
import { analyzeAngular } from './angular.mjs';
import { analyzeStories } from './storybook.mjs';
import { yamlScalar } from './note.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(here, '../../test/fixtures/acme-web');
const LABEL = 'acme/acme-web';
let tmp;
let guidelines;

const silent = (sink) => ({ stdout: (s) => (sink.out += s), stderr: (s) => (sink.err += s) });

async function run(fn, argv) {
  const sink = { out: '', err: '' };
  const code = await fn(argv, silent(sink));
  return { code, report: JSON.parse(sink.out), stderr: sink.err };
}

function note(name) {
  const text = fs.readFileSync(path.join(guidelines, 'components', name), 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, 'front matter');
  return { text, fm: YAML.parse(m[1]) };
}

const componentsArgs = () => ['extract', '--source', FIXTURE, '--tokens', path.join(guidelines, 'tokens'), '--out', path.join(guidelines, 'components'), '--label', LABEL];

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-components-'));
  guidelines = path.join(tmp, 'guidelines');
  const t = await run(tokensMain, ['extract', '--source', FIXTURE, '--out', guidelines, '--project', 'Acme', '--label', LABEL]);
  assert.equal(t.code, 0, t.stderr);
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('finds the Angular, React and Vue components and writes one note each', async () => {
  const { code, report } = await run(main, componentsArgs());
  assert.equal(code, 0);
  assert.equal(report.count, 3);
  assert.deepEqual(report.frameworks, ['angular', 'react', 'vue']);
  assert.deepEqual(report.components, ['Alert', 'Button', 'Card']);
  assert.deepEqual(report.changes, { added: ['Alert', 'Button', 'Card'], removed: [], changed: [] });
  assert.deepEqual(fs.readdirSync(path.join(guidelines, 'components')).sort(), ['alert.md', 'button.md', 'card.md']);
});

test('Angular button: inputs, signal inputs, variants, states and tokens', () => {
  const { fm, text } = note('button.md');
  assert.equal(fm.name, 'Button');
  assert.equal(fm.status, 'stable');
  assert.equal(fm.framework, 'angular');
  assert.equal(fm.source, `${LABEL}/src/app/button/button.component.ts`);
  assert.deepEqual(fm.variants, ['primary', 'secondary', 'ghost']);
  assert.deepEqual(fm.states, ['default', 'hover', 'focus', 'disabled', 'loading']);
  assert.deepEqual(fm.props, [
    { name: 'variant', type: 'primary | secondary | ghost', default: 'primary' },
    { name: 'disabled', type: 'boolean', default: false },
    { name: 'loading', type: 'boolean', default: false },
    { name: 'size', type: 'sm | md', default: 'md' },
  ]);
  for (const t of ['{color.primary}', '{color.primary-hover}', '{radius.md}', '{space.2}', '{space.4}', '{font.weight.bold}', '{easing.standard}']) assert.ok(fm.tokens.includes(t), t);
  assert.match(text, /selector `<acme-button>`/);
  assert.match(text, /Built on a native `<button>`/);
  assert.match(text, /\| `\{radius\.md\}` \| `8px` \|/);
  for (const h of ['## Purpose', '## When to use, and when not to', '## Anatomy', '## Accessibility', '## Used in']) assert.ok(text.includes(`\n${h}\n`), h);
  assert.ok(text.endsWith('## Used in\n\n<!-- used-in -->\n'));
});

test('React card: props type, defaults, story variants and Tailwind classes', () => {
  const { fm, text } = note('card.md');
  assert.equal(fm.framework, 'react');
  assert.deepEqual(fm.variants, ['default', 'elevated', 'outlined']);
  assert.deepEqual(fm.states, ['default', 'focus', 'loading']);
  assert.deepEqual(fm.props.find((p) => p.name === 'title'), { name: 'title', type: 'string', required: true });
  assert.deepEqual(fm.props.find((p) => p.name === 'variant'), { name: 'variant', type: 'default | elevated | outlined', default: 'default' });
  assert.ok(fm.tokens.includes('{shadow.card}'));
  assert.ok(fm.tokens.includes('{color.brand.$root}'), 'text-brand class');
  assert.ok(fm.tokens.includes('{radius.card}'), 'rounded-card class');
  assert.match(text, /Storybook: Default, Elevated, Outlined, Loading/);
});

test('Vue alert: defineProps with withDefaults, BEM modifiers as variants', () => {
  const { fm, text } = note('alert.md');
  assert.equal(fm.framework, 'vue');
  assert.deepEqual(fm.variants, ['info', 'success', 'warning', 'error']);
  assert.deepEqual(fm.states, ['default']);
  assert.deepEqual(fm.props, [
    { name: 'severity', type: 'info | success | warning | error', default: 'info' },
    { name: 'title', type: 'string' },
    { name: 'dismissible', type: 'boolean', default: false },
  ]);
  assert.deepEqual(fm.tokens, ['{color.danger}', '{color.success}', '{color.text}', '{color.warning}', '{radius.sm}']);
  assert.match(text, /Roles: `alert`/);
  assert.match(text, /Parts: `title`/);
});

test('running twice gives identical bytes; the Used in list filled by inventory is kept', async () => {
  const dir = path.join(guidelines, 'components');
  const button = path.join(dir, 'button.md');
  const filled = fs.readFileSync(button, 'utf8').replace('<!-- used-in -->\n', '<!-- used-in -->\n- checkout / Cart\n');
  fs.writeFileSync(button, filled);
  const before = Object.fromEntries(fs.readdirSync(dir).sort().map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]));
  const { code, report } = await run(main, componentsArgs());
  assert.equal(code, 0);
  assert.deepEqual(report.changes, { added: [], removed: [], changed: [] });
  const after = Object.fromEntries(fs.readdirSync(dir).sort().map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]));
  assert.deepEqual(after, before);
});

test('a component removed from the code is deprecated for one sync, then its note is removed', async () => {
  const src = path.join(tmp, 'acme-copy');
  fs.cpSync(FIXTURE, src, { recursive: true });
  const out = path.join(tmp, 'copy-components');
  const args = ['extract', '--source', src, '--tokens', path.join(guidelines, 'tokens'), '--out', out, '--label', LABEL];
  assert.equal((await run(main, args)).code, 0);
  fs.rmSync(path.join(src, 'src/vue/Alert.vue'));
  const second = await run(main, args);
  assert.deepEqual(second.report.changes.removed, ['Alert']);
  const marked = fs.readFileSync(path.join(out, 'alert.md'), 'utf8');
  assert.match(marked, /^status: deprecated$/m);
  assert.match(marked, /no longer found in the code/);
  const third = await run(main, args);
  assert.deepEqual(third.report.deleted, ['alert.md']);
  assert.equal(fs.existsSync(path.join(out, 'alert.md')), false);
});

test('React: forwardRef, propTypes and defaultProps in plain JavaScript', () => {
  const src = `
import React, { forwardRef } from 'react';
import PropTypes from 'prop-types';
export const IconButton = forwardRef(function IconButton({ tone = 'neutral', label }, ref) {
  return <button ref={ref} aria-label={label} className={'icon ' + tone} />;
});
IconButton.propTypes = { tone: PropTypes.oneOf(['neutral', 'danger']), label: PropTypes.string.isRequired, onPress: PropTypes.func };
export function helper() { return 1; }
export default class Legacy extends React.Component { render() { return <div />; } }
Legacy.defaultProps = { compact: true };
`;
  const found = analyzeReact(parseSource('acme/IconButton.jsx', src), 'acme/IconButton.jsx');
  assert.deepEqual(found.map((c) => c.name), ['IconButton', 'Legacy']);
  const ib = found[0];
  assert.deepEqual(ib.props.map((p) => [p.name, p.type, p.default, p.required]), [
    ['tone', 'neutral | danger', 'neutral', false],
    ['label', 'string', undefined, true],
    ['onPress', 'function', undefined, false],
  ]);
  assert.deepEqual(ib.props[0].values, ['neutral', 'danger']);
  assert.equal(ib.root, 'button');
  assert.deepEqual(found[1].props.map((p) => [p.name, p.default]), [['compact', true]]);
});

test('React: forwardRef generics and intersections with local types', () => {
  const src = `
type Size = 'sm' | 'lg';
interface BaseProps { size?: Size }
export interface InputProps extends BaseProps { invalid?: boolean; /** @deprecated */ old?: string }
export const Input = React.forwardRef<HTMLInputElement, InputProps & React.InputHTMLAttributes<HTMLInputElement>>((props, ref) => <input ref={ref} {...props} />);
`;
  const [c] = analyzeReact(parseSource('acme/Input.tsx', src), 'acme/Input.tsx');
  assert.equal(c.name, 'Input');
  assert.deepEqual(c.props.map((p) => [p.name, p.type]), [['size', 'sm | lg'], ['invalid', 'boolean'], ['old', 'string']]);
});

test('Vue: runtime props with validators, and the options API', () => {
  const sfc = `<script setup>
const props = defineProps({
  tone: { type: String, default: 'info', validator: (v) => ['info', 'warn'].includes(v) },
  count: Number,
  open: { type: Boolean, required: true },
});
</script>
<template><div /></template>`;
  const v = analyzeVue(sfc, 'acme/src/tone-badge.vue');
  assert.equal(v.name, 'ToneBadge');
  assert.deepEqual(v.props.map((p) => [p.name, p.type, p.default, p.required]), [
    ['tone', 'info | warn', 'info', false],
    ['count', 'number', undefined, false],
    ['open', 'boolean', undefined, true],
  ]);
  const opts = analyzeVue(`<script>\nexport default defineComponent({ name: 'AcmeTag', props: { label: String } })\n</script>`, 'acme/Tag.vue');
  assert.equal(opts.name, 'AcmeTag');
  assert.deepEqual(opts.props.map((p) => p.name), ['label']);
});

test('Angular: aliased and required inputs, setters, model()', () => {
  const src = `
@Component({ selector: 'acme-tab', template: '<div role="tab"></div>', styles: [':host { color: var(--x); }'] })
export class TabComponent {
  @Input('tabLabel') label!: string;
  @Input({ required: true }) id!: string;
  @Input() set tone(v: 'a' | 'b') {}
  readonly active = model(false);
  readonly index = input.required<number>();
}`;
  const [c] = analyzeAngular(parseSource('acme/tab.component.ts', src));
  assert.equal(c.name, 'Tab');
  assert.equal(c.selector, 'acme-tab');
  assert.deepEqual(c.props.map((p) => [p.name, p.type, p.required]), [
    ['tabLabel', 'string', true],
    ['id', 'string', true],
    ['tone', 'a | b', false],
    ['active', 'boolean', false],
    ['index', 'number', true],
  ]);
});

test('Storybook CSF2 stories with Template.bind', () => {
  const src = `
import { Badge } from './Badge';
export default { title: 'Atoms/Badge', component: Badge };
const Template = (args) => <Badge {...args} />;
export const Primary = Template.bind({});
Primary.args = { kind: 'primary' };
export const WithIcon = Template.bind({});
WithIcon.storyName = 'With an icon';
`;
  const s = analyzeStories(parseSource('acme/Badge.stories.jsx', src));
  assert.equal(s.component, 'Badge');
  assert.equal(s.componentImport, './Badge');
  assert.deepEqual(s.stories.map((x) => [x.exportName, x.name, x.args]), [
    ['Primary', 'Primary', { kind: 'primary' }],
    ['WithIcon', 'With an icon', {}],
  ]);
});

test('YAML scalars are quoted when they would be ambiguous', () => {
  assert.equal(yamlScalar('primary'), 'primary');
  assert.equal(yamlScalar('true'), '"true"');
  assert.equal(yamlScalar('2xl'), '"2xl"');
  assert.equal(yamlScalar('{color.primary}'), '"{color.primary}"');
  assert.equal(yamlScalar('a | b'), '"a | b"');
  assert.equal(yamlScalar(false), 'false');
});

test('bad usage exits 2', async () => {
  assert.equal((await run(main, ['extract', '--source', FIXTURE, '--out', path.join(tmp, 'x')])).code, 2);
  assert.equal((await run(main, ['extract', '--source', path.join(tmp, 'nope'), '--tokens', path.join(guidelines, 'tokens'), '--out', path.join(tmp, 'x')])).code, 2);
  assert.equal((await run(main, ['list'])).code, 2);
});

test('credential-like prop defaults never reach a note', async () => {
  const src = path.join(tmp, 'acme-secret');
  fs.mkdirSync(path.join(src, 'src'), { recursive: true });
  const key = 'acme-test-key-Q7w8E9r0T1y2U3i4O5p6';
  const hash = '3f9a1c2b4d5e6f708192a3b4c5d6e7f8';
  fs.writeFileSync(path.join(src, 'src/StoreMap.tsx'), `export function StoreMap({ apiKey = '${key}', mapId = '${hash}', zoom = 12, label = 'Acme stores', author = 'Acme' }: { apiKey?: string; mapId?: string; zoom?: number; label?: string; author?: string }) {
  return <div className="store-map" aria-label={label} />;
}
`);
  const out = path.join(tmp, 'secret-components');
  const r = await run(main, ['extract', '--source', src, '--tokens', path.join(guidelines, 'tokens'), '--out', out, '--label', LABEL]);
  assert.equal(r.code, 0, r.stderr);
  const text = fs.readFileSync(path.join(out, 'store-map.md'), 'utf8');
  assert.ok(!text.includes(key) && !text.includes(hash), text);
  const fm = YAML.parse(/^---\n([\s\S]*?)\n---\n/.exec(text)[1]);
  assert.deepEqual(fm.props.map((p) => [p.name, p.default]), [
    ['apiKey', '<redacted>'],
    ['mapId', '<redacted>'],
    ['zoom', 12],
    ['label', 'Acme stores'],
    ['author', 'Acme'],
  ]);
});
