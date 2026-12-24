import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColor, colorToCss } from './color.mjs';
import { parseDimension, parseDuration, parseCubicBezier, parseFontFamily, parseFontWeight, parseShadow, parseBorder, parseTransition, parseRef, formatValue } from './values.mjs';
import { nameWords, categoryCandidates, restToPath, sanitizeSegment, isRoleName } from './names.mjs';
import { compareSegments, stringify } from './serialize.mjs';

test('hex colours become srgb objects with a hex fallback', () => {
  assert.deepEqual(parseColor('#2563EB'), { colorSpace: 'srgb', components: [0.1451, 0.3882, 0.9216], hex: '#2563eb' });
  assert.deepEqual(parseColor('#fff'), { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' });
  assert.deepEqual(parseColor('#00000080'), { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0.502, hex: '#000000' });
});

test('rgb, hsl and named colours normalise to srgb', () => {
  assert.equal(parseColor('rgb(37, 99, 235)').hex, '#2563eb');
  assert.equal(parseColor('rgba(37 99 235 / 50%)').alpha, 0.5);
  assert.equal(parseColor('hsl(0 100% 50%)').hex, '#ff0000');
  assert.equal(parseColor('hsla(120, 100%, 25%, 0.4)').hex, '#008000');
  assert.equal(parseColor('hsla(120, 100%, 25%, 0.4)').alpha, 0.4);
  assert.equal(parseColor('rebeccapurple').hex, '#663399');
  assert.equal(parseColor('210 40% 98%', { channelsFn: 'hsl' }).hex, '#f8fafc');
  assert.equal(parseColor('37 99 235', { channelsFn: 'rgb' }).hex, '#2563eb');
});

test('oklch keeps its space with a hex fallback; unknown values are rejected', () => {
  const c = parseColor('oklch(62.3% 0.214 259.8)');
  assert.equal(c.colorSpace, 'oklch');
  assert.deepEqual(c.components, [0.623, 0.214, 259.8]);
  assert.match(c.hex, /^#[0-9a-f]{6}$/);
  assert.equal(parseColor('color(display-p3 1 0 0)').colorSpace, 'display-p3');
  assert.equal(parseColor('var(--x)'), null);
  assert.equal(parseColor('calc(1px + 2px)'), null);
  assert.equal(parseColor('16px'), null);
  assert.equal(colorToCss(parseColor('rgb(0 0 0 / 0.25)')), 'rgb(0 0 0 / 0.25)');
});

test('dimensions, durations, easings, families and weights', () => {
  assert.deepEqual(parseDimension('16px'), { value: 16, unit: 'px' });
  assert.deepEqual(parseDimension('.5rem'), { value: 0.5, unit: 'rem' });
  assert.deepEqual(parseDimension('0'), { value: 0, unit: 'px' });
  assert.equal(parseDimension('1em'), null);
  assert.equal(parseDimension('50%'), null);
  assert.deepEqual(parseDuration('0.2s'), { value: 0.2, unit: 's' });
  assert.deepEqual(parseCubicBezier('ease-in-out'), [0.42, 0, 0.58, 1]);
  assert.deepEqual(parseCubicBezier('cubic-bezier(0.4, 0, 0.2, 1)'), [0.4, 0, 0.2, 1]);
  assert.equal(parseCubicBezier('cubic-bezier(1.4, 0, 0.2, 1)'), null);
  assert.deepEqual(parseFontFamily('"Inter", system-ui, sans-serif'), ['Inter', 'system-ui', 'sans-serif']);
  assert.equal(parseFontFamily('Georgia'), 'Georgia');
  assert.equal(parseFontFamily('700'), null);
  assert.equal(parseFontWeight('700'), 700);
  assert.equal(parseFontWeight('semibold'), 'semi-bold');
  assert.equal(parseFontWeight('1200'), null);
});

test('composite values: shadow, border, transition', () => {
  const s = parseShadow('0 1px 2px 0 rgb(0 0 0 / 0.05)');
  assert.deepEqual(s.offsetY, { value: 1, unit: 'px' });
  assert.equal(s.color.alpha, 0.05);
  const two = parseShadow('0 1px 2px #000, inset 0 0 0 1px #fff');
  assert.equal(two.length, 2);
  assert.equal(two[1].inset, true);
  const withRef = parseShadow('0 1px 2px var(--shadow-color)');
  assert.deepEqual(withRef.color, { $ref: { kind: 'css', name: '--shadow-color', fallback: null } });
  assert.equal(parseShadow('0 1px 2px'), null);
  assert.deepEqual(parseBorder('1px solid #e5e7eb').width, { value: 1, unit: 'px' });
  assert.deepEqual(parseTransition('opacity 200ms ease-out').duration, { value: 200, unit: 'ms' });
  assert.equal(formatValue('shadow', s), '0px 1px 2px 0px rgb(0 0 0 / 0.05)');
});

test('references: var(), SCSS variables, maps and theme()', () => {
  assert.deepEqual(parseRef('var(--color-primary)'), { kind: 'css', name: '--color-primary', fallback: null });
  assert.deepEqual(parseRef('var(--x, #fff)'), { kind: 'css', name: '--x', fallback: '#fff' });
  assert.deepEqual(parseRef('$blue-600 !default'), { kind: 'scss', name: '$blue-600' });
  assert.deepEqual(parseRef('tokens.$blue-600'), { kind: 'scss', name: '$blue-600' });
  assert.deepEqual(parseRef("map.get($radii, 'md')"), { kind: 'scss-map', name: '$radii', keys: ['md'] });
  assert.deepEqual(parseRef("theme('colors.blue.500')"), { kind: 'tailwind', key: 'colors.blue.500' });
  assert.deepEqual(parseRef('rgb(var(--primary) / <alpha-value>)'), { kind: 'css', name: '--primary', fallback: null, channels: 'rgb' });
  assert.equal(parseRef('calc(var(--x) * 2)'), null);
});

test('names become token paths', () => {
  const path = (name) => {
    const words = nameWords(name);
    const [c] = categoryCandidates(words);
    return c ? [...c.group, ...restToPath(c.rest)].join('.') : null;
  };
  assert.equal(path('--color-blue-600'), 'color.blue.600');
  assert.equal(path('--font-size-lg'), 'font.size.lg');
  assert.equal(path('$border-radius-sm'), 'radius.sm');
  assert.equal(path('--space-4'), 'space.4');
  assert.equal(path('--spacing'), 'space.$root');
  assert.equal(path('--z-index-modal'), 'z-index.modal');
  assert.equal(path('--text-color-muted'), 'font.size.color-muted'); // first candidate; the value decides later
  assert.equal(sanitizeSegment('0.5'), '0_5');
  assert.equal(sanitizeSegment('primaryHover'), 'primary-hover');
  assert.equal(sanitizeSegment('DEFAULT'), '$root');
  assert.equal(sanitizeSegment('{bad}.name'), 'bad-_name');
  assert.ok(isRoleName(['color', 'text-muted']));
  assert.ok(!isRoleName(['color', 'blue', '600']));
});

test('sibling order: $root, numbers, t-shirt sizes, then names', () => {
  const keys = ['lg', 'b', '100', '$root', 'sm', '50', '2xl', 'md', 'a', '0_5'];
  assert.deepEqual([...keys].sort(compareSegments), ['$root', '0_5', '50', '100', 'sm', 'md', 'lg', '2xl', 'a', 'b']);
});

test('stringify keeps Map order and inlines primitive arrays', () => {
  const m = new Map([['$type', 'color'], ['600', { components: [0, 0.5, 1] }]]);
  assert.equal(stringify(m), '{\n  "$type": "color",\n  "600": {\n    "components": [0, 0.5, 1]\n  }\n}');
});
