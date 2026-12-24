// Turns variable names and config keys into token paths.
//
// A name is split into kebab-case words. Category words (color, space,
// font-size, radius …) choose the top-level group and the token type; the
// remaining words form the token name, with a trailing numeric scale step as
// its own level: --color-blue-600 -> color.blue.600, $font-size-lg ->
// font.size.lg, --text-color-muted -> color.text-muted.

/** Category words, longest first within each meaning. */
const CATEGORY_DEFS = [
  [['font', 'family'], ['font', 'family'], ['fontFamily']],
  [['font', 'families'], ['font', 'family'], ['fontFamily']],
  [['font', 'face'], ['font', 'family'], ['fontFamily']],
  [['fonts'], ['font', 'family'], ['fontFamily']],
  [['typeface'], ['font', 'family'], ['fontFamily']],
  [['ff'], ['font', 'family'], ['fontFamily']],
  [['font', 'size'], ['font', 'size'], ['dimension']],
  [['font', 'sizes'], ['font', 'size'], ['dimension']],
  [['fs'], ['font', 'size'], ['dimension']],
  [['text'], ['font', 'size'], ['dimension']],
  [['font', 'weight'], ['font', 'weight'], ['fontWeight']],
  [['font', 'weights'], ['font', 'weight'], ['fontWeight']],
  [['fw'], ['font', 'weight'], ['fontWeight']],
  [['weight'], ['font', 'weight'], ['fontWeight']],
  [['line', 'height'], ['font', 'line-height'], ['number', 'dimension']],
  [['line', 'heights'], ['font', 'line-height'], ['number', 'dimension']],
  [['leading'], ['font', 'line-height'], ['number', 'dimension']],
  [['lh'], ['font', 'line-height'], ['number', 'dimension']],
  [['letter', 'spacing'], ['font', 'letter-spacing'], ['dimension']],
  [['letter', 'spacings'], ['font', 'letter-spacing'], ['dimension']],
  [['tracking'], ['font', 'letter-spacing'], ['dimension']],
  [['font'], ['font', 'family'], ['fontFamily']],
  [['color'], ['color'], ['color']],
  [['colors'], ['color'], ['color']],
  [['colour'], ['color'], ['color']],
  [['colours'], ['color'], ['color']],
  [['clr'], ['color'], ['color']],
  [['palette'], ['color'], ['color']],
  [['space'], ['space'], ['dimension']],
  [['spaces'], ['space'], ['dimension']],
  [['spacing'], ['space'], ['dimension']],
  [['spacings'], ['space'], ['dimension']],
  [['spacer'], ['space'], ['dimension']],
  [['spacers'], ['space'], ['dimension']],
  [['border', 'radius'], ['radius'], ['dimension']],
  [['border', 'radii'], ['radius'], ['dimension']],
  [['radius'], ['radius'], ['dimension']],
  [['radii'], ['radius'], ['dimension']],
  [['rounded'], ['radius'], ['dimension']],
  [['corner'], ['radius'], ['dimension']],
  [['box', 'shadow'], ['shadow'], ['shadow']],
  [['box', 'shadows'], ['shadow'], ['shadow']],
  [['drop', 'shadow'], ['shadow'], ['shadow']],
  [['shadow'], ['shadow'], ['shadow']],
  [['shadows'], ['shadow'], ['shadow']],
  [['elevation'], ['shadow'], ['shadow']],
  [['elevations'], ['shadow'], ['shadow']],
  [['border', 'width'], ['border-width'], ['dimension']],
  [['border', 'widths'], ['border-width'], ['dimension']],
  [['border', 'style'], ['border-style'], ['strokeStyle']],
  [['border'], ['border'], ['border']],
  [['borders'], ['border'], ['border']],
  [['transition', 'duration'], ['duration'], ['duration']],
  [['transition', 'durations'], ['duration'], ['duration']],
  [['motion', 'duration'], ['duration'], ['duration']],
  [['duration'], ['duration'], ['duration']],
  [['durations'], ['duration'], ['duration']],
  [['transition', 'timing', 'function'], ['easing'], ['cubicBezier']],
  [['timing', 'function'], ['easing'], ['cubicBezier']],
  [['easing'], ['easing'], ['cubicBezier']],
  [['easings'], ['easing'], ['cubicBezier']],
  [['ease'], ['easing'], ['cubicBezier']],
  [['timing'], ['easing'], ['cubicBezier']],
  [['transition'], ['transition'], ['transition']],
  [['transitions'], ['transition'], ['transition']],
  [['grid', 'breakpoints'], ['breakpoint'], ['dimension']],
  [['breakpoint'], ['breakpoint'], ['dimension']],
  [['breakpoints'], ['breakpoint'], ['dimension']],
  [['screen'], ['breakpoint'], ['dimension']],
  [['screens'], ['breakpoint'], ['dimension']],
  [['bp'], ['breakpoint'], ['dimension']],
  [['z', 'index'], ['z-index'], ['number']],
  [['z', 'indices'], ['z-index'], ['number']],
  [['z', 'indexes'], ['z-index'], ['number']],
  [['zindex'], ['z-index'], ['number']],
  [['z'], ['z-index'], ['number']],
  [['layer'], ['z-index'], ['number']],
  [['opacity'], ['opacity'], ['number']],
  [['opacities'], ['opacity'], ['number']],
  [['container'], ['container'], ['dimension']],
  [['containers'], ['container'], ['dimension']],
  [['max', 'width'], ['size'], ['dimension']],
  [['size'], ['size'], ['dimension']],
  [['sizes'], ['size'], ['dimension']],
  [['sizing'], ['size'], ['dimension']],
];

export const CATEGORIES = CATEGORY_DEFS.map(([words, group, types]) => ({ words, group, types }));

/** Groups a value falls back to when the name has no category word. */
export const FALLBACK_GROUPS = [
  { type: 'color', group: ['color'] },
  { type: 'dimension', group: ['size'] },
  { type: 'duration', group: ['duration'] },
  { type: 'cubicBezier', group: ['easing'], strict: true },
  { type: 'shadow', group: ['shadow'] },
];

/** Words that name a role rather than a raw value. */
export const ROLE_WORDS = new Set([
  'primary', 'secondary', 'tertiary', 'accent', 'brand', 'success', 'warning', 'danger', 'error', 'info',
  'surface', 'background', 'bg', 'foreground', 'fg', 'text', 'muted', 'border', 'outline', 'ring', 'focus',
  'link', 'disabled', 'overlay', 'backdrop', 'card', 'popover', 'destructive', 'highlight', 'selection',
  'hover', 'active', 'pressed', 'inverse', 'on', 'body', 'heading', 'subtle', 'emphasis', 'strong',
  'positive', 'negative', 'critical', 'notice', 'action', 'interactive', 'input', 'placeholder', 'default',
  'caution', 'attention', 'canvas', 'elevated', 'raised', 'sunken', 'divider', 'separator', 'icon', 'label',
]);

export function camelToKebab(s) {
  return String(s)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/**
 * One legal token-name segment: no leading $, no { } or . (dots become _),
 * kebab-case. Returns '' when nothing is left.
 */
export function sanitizeSegment(raw) {
  let s = String(raw).replace(/\\(.)/g, '$1');
  if (s === 'DEFAULT' || s === '$root') return '$root';
  s = camelToKebab(s)
    .replace(/\./g, '_')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-$]+|-+$/g, '');
  return s;
}

/** Splits a CSS custom property or SCSS variable name into words. */
export function nameWords(name) {
  const bare = String(name).replace(/^(--|\$)/, '').replace(/\\(.)/g, '$1');
  return camelToKebab(bare)
    .split(/-+/)
    .map((w) => w.trim())
    .filter((w) => w !== '');
}

const isStep = (w) => /^\d+([._]\d+)?$/.test(w);

/** Rest words -> path segments; a trailing numeric step is its own level. */
export function restToPath(rest) {
  const words = rest.map((w) => sanitizeSegment(w)).filter((w) => w !== '');
  if (words.length === 0) return ['$root'];
  if (words.length >= 2 && isStep(words[words.length - 1]) && !isStep(words[words.length - 2])) {
    return [words.slice(0, -1).join('-'), words[words.length - 1]];
  }
  return [words.join('-')];
}

/**
 * Category matches in a word list, earliest first and longest first at the
 * same position. Each match carries the words left once it is removed.
 */
export function categoryCandidates(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const here = CATEGORIES.filter((c) => c.words.every((w, k) => words[i + k] === w)).sort((a, b) => b.words.length - a.words.length);
    for (const c of here) {
      const rest = [...words.slice(0, i), ...words.slice(i + c.words.length)];
      out.push({ ...c, rest });
    }
  }
  return out;
}

/** The category of a structured key such as Tailwind's `fontSize` or a theme's `colors`. */
export function categoryOfKey(key) {
  const words = nameWords(key);
  const exact = CATEGORIES.find((c) => c.words.length === words.length && c.words.every((w, i) => words[i] === w));
  return exact ?? null;
}

export function isRoleName(path) {
  if (path.length === 0) return false;
  const last = path[path.length - 1];
  if (isStep(last)) return false;
  return path.slice(1).some((seg) => seg.split('-').some((w) => ROLE_WORDS.has(w)));
}

export function pathKey(path) {
  return path.join('.');
}

export function isNumericStep(seg) {
  return isStep(seg);
}
