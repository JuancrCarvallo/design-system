// Colour parsing and formatting for Design Tokens 2025.10 (Color module).
// hex, rgb(a), hsl(a) and named colours become srgb colour objects with a hex
// fallback; oklch/oklab keep their space with a gamut-clipped hex fallback;
// lab, lch and color(<space> …) keep their space.

const NAMED = Object.fromEntries(
  (
    'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 ' +
    'blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 ' +
    'chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b ' +
    'darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b ' +
    'darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a ' +
    'darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 ' +
    'darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff ' +
    'firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 ' +
    'goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 ' +
    'indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 ' +
    'lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 ' +
    'lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa ' +
    'lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 ' +
    'linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 ' +
    'mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc ' +
    'mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead ' +
    'navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 ' +
    'palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 ' +
    'peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 ' +
    'rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 ' +
    'seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 ' +
    'snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 ' +
    'turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32'
  )
    .split(' ')
    .map((p) => p.split(':')),
);

export const COLOR_SPACES = new Set([
  'srgb', 'srgb-linear', 'hsl', 'hwb', 'lab', 'lch', 'oklab', 'oklch',
  'display-p3', 'a98-rgb', 'prophoto-rgb', 'rec2020', 'xyz-d65', 'xyz-d50',
]);

const round = (x, d = 4) => {
  const f = 10 ** d;
  const r = Math.round(x * f) / f;
  return Object.is(r, -0) ? 0 : r;
};
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const hex2 = (x) => Math.round(clamp01(x) * 255).toString(16).padStart(2, '0');

export function isNamedColor(word) {
  return Object.prototype.hasOwnProperty.call(NAMED, String(word).toLowerCase());
}

function srgb(r, g, b, alpha = 1) {
  const value = {
    colorSpace: 'srgb',
    components: [round(clamp01(r)), round(clamp01(g)), round(clamp01(b))],
  };
  if (alpha < 1) value.alpha = round(clamp01(alpha));
  value.hex = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return value;
}

function parseHex(text) {
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
  if (!m) return null;
  let h = m[1].toLowerCase();
  if (h.length <= 4) h = [...h].map((c) => c + c).join('');
  const n = (i) => parseInt(h.slice(i, i + 2), 16);
  const alpha = h.length === 8 ? n(6) / 255 : 1;
  const value = {
    colorSpace: 'srgb',
    components: [round(n(0) / 255), round(n(2) / 255), round(n(4) / 255)],
  };
  if (alpha < 1) value.alpha = round(alpha);
  value.hex = `#${h.slice(0, 6)}`;
  return value;
}

/** Splits the inside of a colour function into its channel strings and alpha. */
function channels(inner, count = 3) {
  const s = inner.trim();
  let main = s;
  let alpha = null;
  if (s.includes('/')) {
    const i = s.lastIndexOf('/');
    main = s.slice(0, i).trim();
    alpha = s.slice(i + 1).trim();
  }
  let parts = main.includes(',') ? main.split(',').map((p) => p.trim()) : main.split(/\s+/);
  parts = parts.filter((p) => p !== '');
  if (alpha === null && parts.length === count + 1) alpha = parts.pop();
  return { parts, alpha };
}

const NUM = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

function num(p, { percentScale = 1, allowNone = false } = {}) {
  if (p === undefined) return NaN;
  if (allowNone && p === 'none') return 'none';
  if (p.endsWith('%')) {
    const v = p.slice(0, -1);
    return NUM.test(v) ? (parseFloat(v) / 100) * percentScale : NaN;
  }
  return NUM.test(p) ? parseFloat(p) : NaN;
}

function hue(p) {
  if (p === 'none') return 0;
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(deg|rad|grad|turn)?$/i.exec(p ?? '');
  if (!m) return NaN;
  const v = parseFloat(m[1]);
  switch ((m[2] || 'deg').toLowerCase()) {
    case 'rad': return (v * 180) / Math.PI;
    case 'grad': return v * 0.9;
    case 'turn': return v * 360;
    default: return v;
  }
}

function alphaOf(a) {
  if (a === null || a === undefined) return 1;
  const v = num(a);
  return Number.isNaN(v) ? NaN : v;
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

function oklabToSrgb(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((x) => {
    const c = clamp01(x);
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  });
}

function hexOf(rgb) {
  return `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}`;
}

/**
 * Parses a CSS colour into a Design Tokens colour object, or returns null.
 * `channelsFn` ('rgb'|'hsl') parses a bare channel list such as "37 99 235".
 */
export function parseColor(input, { channelsFn = null } = {}) {
  if (input === null || input === undefined) return null;
  let text = String(input).trim();
  if (text === '') return null;
  if (channelsFn && !/[a-z(#]/i.test(text.replace(/%/g, ''))) text = `${channelsFn}(${text})`;
  const lower = text.toLowerCase();
  if (lower.startsWith('#')) return parseHex(lower);
  if (lower === 'transparent') return { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0, hex: '#000000' };
  if (NAMED[lower]) return parseHex(`#${NAMED[lower]}`);
  const fm = /^([a-z0-9-]+)\((.*)\)$/s.exec(lower);
  if (!fm) return null;
  const fn = fm[1];
  const inner = fm[2];
  if (/var\(|calc\(|env\(|from\s/.test(inner)) return null;
  if (fn === 'rgb' || fn === 'rgba') {
    const { parts, alpha } = channels(inner);
    if (parts.length !== 3) return null;
    const vals = parts.map((p) => (p.endsWith('%') ? num(p) : num(p) / 255));
    const a = alphaOf(alpha);
    if (vals.some((v) => Number.isNaN(v)) || Number.isNaN(a)) return null;
    return srgb(vals[0], vals[1], vals[2], a);
  }
  if (fn === 'hsl' || fn === 'hsla') {
    const { parts, alpha } = channels(inner);
    if (parts.length !== 3) return null;
    const h = hue(parts[0]);
    const s = parts[1].endsWith('%') ? num(parts[1]) : num(parts[1]) / 100;
    const l = parts[2].endsWith('%') ? num(parts[2]) : num(parts[2]) / 100;
    const a = alphaOf(alpha);
    if ([h, s, l, a].some((v) => Number.isNaN(v))) return null;
    const [r, g, b] = hslToRgb(h, s, l);
    return srgb(r, g, b, a);
  }
  if (fn === 'oklch' || fn === 'oklab' || fn === 'lab' || fn === 'lch') {
    const { parts, alpha } = channels(inner);
    if (parts.length !== 3) return null;
    const a = alphaOf(alpha);
    let comps;
    if (fn === 'oklch') comps = [num(parts[0], { allowNone: true }), num(parts[1], { percentScale: 0.4, allowNone: true }), parts[2] === 'none' ? 'none' : hue(parts[2])];
    else if (fn === 'oklab') comps = [num(parts[0], { allowNone: true }), num(parts[1], { percentScale: 0.4, allowNone: true }), num(parts[2], { percentScale: 0.4, allowNone: true })];
    else if (fn === 'lab') comps = [num(parts[0], { percentScale: 100, allowNone: true }), num(parts[1], { percentScale: 125, allowNone: true }), num(parts[2], { percentScale: 125, allowNone: true })];
    else comps = [num(parts[0], { percentScale: 100, allowNone: true }), num(parts[1], { percentScale: 150, allowNone: true }), parts[2] === 'none' ? 'none' : hue(parts[2])];
    if (comps.some((v) => Number.isNaN(v)) || Number.isNaN(a)) return null;
    const value = { colorSpace: fn, components: comps.map((v) => (v === 'none' ? v : round(v))) };
    if (a < 1) value.alpha = round(a);
    if (fn === 'oklch' || fn === 'oklab') {
      const n = comps.map((v) => (v === 'none' ? 0 : v));
      const ab = fn === 'oklch' ? [n[1] * Math.cos((n[2] * Math.PI) / 180), n[1] * Math.sin((n[2] * Math.PI) / 180)] : [n[1], n[2]];
      value.hex = hexOf(oklabToSrgb(n[0], ab[0], ab[1]));
    }
    return value;
  }
  if (fn === 'color') {
    const { parts, alpha } = channels(inner, 4);
    if (parts.length !== 4) return null;
    const space = parts[0];
    if (!COLOR_SPACES.has(space)) return null;
    const comps = parts.slice(1).map((p) => num(p, { allowNone: true }));
    const a = alphaOf(alpha);
    if (comps.some((v) => Number.isNaN(v)) || Number.isNaN(a)) return null;
    if (space === 'srgb') return srgb(...comps.map((v) => (v === 'none' ? 0 : v)), a);
    const value = { colorSpace: space, components: comps.map((v) => (v === 'none' ? v : round(v))) };
    if (a < 1) value.alpha = round(a);
    return value;
  }
  return null;
}

/** True when a CSS word or function looks like a colour literal. */
export function looksLikeColor(text) {
  return parseColor(text) !== null;
}

/** A CSS string for a colour object, for notes and comparisons. */
export function colorToCss(value) {
  if (!value || typeof value !== 'object') return String(value);
  const a = value.alpha ?? 1;
  if (value.colorSpace === 'srgb' && Array.isArray(value.components)) {
    if (a >= 1 && value.hex) return value.hex;
    const [r, g, b] = value.components.map((c) => Math.round(c * 255));
    return `rgb(${r} ${g} ${b} / ${round(a, 3)})`;
  }
  const comps = (value.components || []).join(' ');
  const alpha = a < 1 ? ` / ${round(a, 3)}` : '';
  if (['oklch', 'oklab', 'lab', 'lch', 'hsl', 'hwb'].includes(value.colorSpace)) return `${value.colorSpace}(${comps}${alpha})`;
  return `color(${value.colorSpace} ${comps}${alpha})`;
}

/** Canonical key used to compare colours for equality. */
export function colorKey(value) {
  if (!value || typeof value !== 'object') return null;
  const a = round(value.alpha ?? 1, 3);
  if (value.hex) return `${value.hex.toLowerCase()}/${a}`;
  return `${value.colorSpace}(${(value.components || []).join(',')})/${a}`;
}

/** sRGB 0..1 triple of a colour, when it can be computed. */
export function colorRgb(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.colorSpace === 'srgb' && Array.isArray(value.components)) return value.components;
  if (value.hex) {
    const h = value.hex.slice(1);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  }
  return null;
}

/** Euclidean distance in sRGB, used to suggest the nearest token. */
export function colorDistance(a, b) {
  const x = colorRgb(a);
  const y = colorRgb(b);
  if (!x || !y) return Infinity;
  const da = (a.alpha ?? 1) - (b.alpha ?? 1);
  return Math.sqrt((x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2 + da ** 2);
}
