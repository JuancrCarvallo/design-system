// Maps Tailwind utility classes (bg-primary, p-4, rounded-lg …) to tokens,
// using each token's provenance (its Tailwind v3 config key, or its v4
// @theme variable name).

const COLOR_UTILS = ['bg', 'text', 'border', 'border-x', 'border-y', 'border-t', 'border-r', 'border-b', 'border-l', 'border-s', 'border-e', 'ring', 'ring-offset', 'outline', 'fill', 'stroke', 'from', 'via', 'to', 'divide', 'placeholder', 'accent', 'caret', 'decoration', 'shadow'];
const SPACE_UTILS = ['p', 'px', 'py', 'pt', 'pr', 'pb', 'pl', 'ps', 'pe', 'm', 'mx', 'my', 'mt', 'mr', 'mb', 'ml', 'ms', 'me', 'gap', 'gap-x', 'gap-y', 'space-x', 'space-y', 'inset', 'inset-x', 'inset-y', 'top', 'right', 'bottom', 'left', 'w', 'h', 'min-w', 'min-h', 'max-h', 'size', 'scroll-m', 'scroll-p', 'translate-x', 'translate-y'];
const RADIUS_UTILS = ['rounded', 'rounded-t', 'rounded-r', 'rounded-b', 'rounded-l', 'rounded-tl', 'rounded-tr', 'rounded-br', 'rounded-bl', 'rounded-s', 'rounded-e', 'rounded-ss', 'rounded-se', 'rounded-es', 'rounded-ee'];

const V3_UTILS = {
  colors: COLOR_UTILS,
  backgroundColor: ['bg'],
  textColor: ['text'],
  borderColor: ['border'],
  ringColor: ['ring'],
  outlineColor: ['outline'],
  placeholderColor: ['placeholder'],
  divideColor: ['divide'],
  fill: ['fill'],
  stroke: ['stroke'],
  spacing: SPACE_UTILS,
  borderRadius: RADIUS_UTILS,
  boxShadow: ['shadow'],
  fontSize: ['text'],
  fontWeight: ['font'],
  fontFamily: ['font'],
  lineHeight: ['leading'],
  letterSpacing: ['tracking'],
  borderWidth: ['border'],
  opacity: ['opacity'],
  zIndex: ['z'],
  transitionDuration: ['duration'],
  transitionTimingFunction: ['ease'],
  maxWidth: ['max-w'],
};

/** v4 @theme namespaces and the utilities they feed. */
const V4_NAMESPACES = [
  ['--color-', COLOR_UTILS],
  ['--spacing-', SPACE_UTILS],
  ['--radius-', RADIUS_UTILS],
  ['--shadow-', ['shadow']],
  ['--text-', ['text']],
  ['--font-weight-', ['font']],
  ['--font-', ['font']],
  ['--leading-', ['leading']],
  ['--tracking-', ['tracking']],
  ['--ease-', ['ease']],
  ['--container-', ['max-w', 'w']],
  ['--breakpoint-', []],
];

/**
 * @param {{ path: string[], provenance: object }[]} tokens
 * @returns {Map<string, string[]>} class name -> token path
 */
export function buildClassIndex(tokens) {
  const index = new Map();
  const put = (cls, path) => {
    if (!index.has(cls)) index.set(cls, path);
  };
  for (const t of tokens) {
    const p = t.provenance ?? {};
    if (p.tailwind) {
      const [cat, ...rest] = p.tailwind.replace(/\[1\]\.lineHeight$/, '').split('.');
      if (/\[1\]\.lineHeight$/.test(p.tailwind)) continue;
      const utils = V3_UTILS[cat];
      if (!utils) continue;
      const keys = rest.filter((k) => k !== 'DEFAULT');
      const suffix = keys.join('-');
      for (const u of utils) put(suffix ? `${u}-${suffix}` : u, t.path);
    }
    if (p.cssVar && (t.fromTwTheme || p.tailwindTheme)) {
      for (const [ns, utils] of V4_NAMESPACES) {
        if (!p.cssVar.startsWith(ns)) continue;
        const suffix = p.cssVar.slice(ns.length);
        if (!suffix || suffix.includes('--')) break;
        for (const u of utils) put(`${u}-${suffix}`, t.path);
        break;
      }
    }
  }
  return index;
}

/**
 * Splits a class string into utilities: variants (hover:, focus: …), the
 * utility, and whether it is an arbitrary value.
 */
export function parseClass(raw) {
  let cls = raw.replace(/^!/, '');
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of cls) {
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (ch === ':' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  const utility = cur.replace(/^!/, '').replace(/\/[\w.[\]]+$/, '');
  return { variants: parts, utility, arbitrary: /-\[[^\]]+\]$/.test(utility) && !/^(data|aria|group|peer|supports|has)-/.test(utility) };
}
