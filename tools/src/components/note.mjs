// Component notes: front matter that tools read (name, status, source,
// framework, tokens, variants, states, props) and a body that people read
// (Purpose, When to use and when not to, Anatomy, Accessibility, Used in).

export const USED_IN_MARKER = '<!-- used-in -->';
export const REMOVED_MARKER = '<!-- removed-from-code -->';

const RESERVED = /^(true|false|null|yes|no|on|off|y|n|~)$/i;

/** A YAML scalar that is safe in block and flow context. */
export function yamlScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  const s = String(v);
  if (/^[A-Za-z_][\w./-]*(?: [\w./-]+)*$/.test(s) && !RESERVED.test(s)) return s;
  return JSON.stringify(s);
}

const flowList = (items) => `[${items.map(yamlScalar).join(', ')}]`;

export function kebab(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

const code = (s) => `\`${String(s).replace(/`/g, "'").replace(/\|/g, '\\|')}\``;
const esc = (s) => String(s).replace(/\|/g, '\\|');

function frontMatter(c) {
  const lines = ['---'];
  lines.push(`name: ${yamlScalar(c.name)}`);
  lines.push(`status: ${yamlScalar(c.status)}`);
  lines.push(`source: ${yamlScalar(c.source)}`);
  lines.push(`framework: ${yamlScalar(c.framework)}`);
  lines.push(`tokens: ${flowList(c.tokens)}`);
  lines.push(`variants: ${flowList(c.variants)}`);
  lines.push(`states: ${flowList(c.states)}`);
  if (c.props.length === 0) lines.push('props: []');
  else {
    lines.push('props:');
    for (const p of c.props) {
      const parts = [`name: ${yamlScalar(p.name)}`, `type: ${yamlScalar(p.type)}`];
      if (p.default !== undefined) parts.push(`default: ${yamlScalar(p.default)}`);
      if (p.required) parts.push('required: true');
      lines.push(`  - { ${parts.join(', ')} }`);
    }
  }
  lines.push('---');
  return lines;
}

const FRAMEWORK = { angular: 'Angular', react: 'React', vue: 'Vue' };

/**
 * Renders one note. `usedIn` is the existing "Used in" section body (from
 * the marker on), kept so that inventory's list survives a re-sync.
 */
export function renderNote(c, { usedIn = null, removed = false } = {}) {
  const out = [...frontMatter(c), ''];
  out.push(`# ${c.name}`, '');
  out.push('> Generated from the product\'s code by the design-system plugin. Change the component in the code, then sync the guidelines again.', '');

  out.push('## Purpose', '');
  if (removed) out.push(REMOVED_MARKER, 'This component is no longer found in the code. The note is removed on the next sync.', '');
  const where = c.selector ? `, selector ${code(`<${c.selector}>`)}` : '';
  out.push(`${FRAMEWORK[c.framework] ?? c.framework} component${where}, defined in ${code(c.source)}.`);
  if (c.status === 'deprecated' && !removed) out.push('', 'It is marked as deprecated in the code: do not use it in new designs.');
  out.push('');

  out.push('## When to use, and when not to', '');
  const when = [];
  if (c.variantProp && c.variants.length) when.push(`Pick one variant with ${code(c.variantProp)}: ${c.variants.map(code).join(', ')}.`);
  else if (c.variants.length) when.push(`Variants: ${c.variants.map(code).join(', ')}.`);
  if (c.sizes && c.sizes.values.length) when.push(`Sizes, with ${code(c.sizes.prop)}: ${c.sizes.values.map(code).join(', ')}.`);
  const extraStates = c.states.filter((s) => s !== 'default');
  if (extraStates.length) when.push(`States to design for: ${extraStates.join(', ')}.`);
  if (c.stories.length) when.push(`Storybook: ${c.stories.map((s) => s.name).join(', ')} (${code(c.storyFile)}).`);
  when.push('Use this component rather than a one-off element with the same look: it already uses the product\'s tokens.');
  out.push(...when.map((w) => `- ${w}`), '');

  out.push('## Anatomy', '');
  const anatomy = [];
  if (c.root) anatomy.push(`Root element: ${code(`<${c.root}>`)}.`);
  if (c.parts.length) anatomy.push(`Parts: ${c.parts.map(code).join(', ')}.`);
  if (c.styleFiles.length) anatomy.push(`Styles: ${c.styleFiles.map(code).join(', ')}.`);
  if (anatomy.length) out.push(...anatomy.map((a) => `- ${a}`), '');
  if (c.props.length) {
    out.push('| Prop | Type | Default | Required |', '| --- | --- | --- | --- |');
    for (const p of c.props) out.push(`| ${code(p.name)} | ${code(p.type)} | ${p.default === undefined ? '—' : code(typeof p.default === 'string' ? p.default : JSON.stringify(p.default))} | ${p.required ? 'yes' : 'no'} |`);
    out.push('');
  }
  if (c.tokenRows.length) {
    out.push('| Token | Value |', '| --- | --- |');
    for (const t of c.tokenRows) out.push(`| ${code(t.alias)} | ${t.value ? code(t.value) : '—'} |`);
    out.push('');
  } else out.push('No design tokens were found in its styles.', '');

  out.push('## Accessibility', '');
  const a11y = [];
  const native = ['button', 'a', 'input', 'select', 'textarea', 'details', 'dialog'];
  if (c.root && native.includes(c.root)) a11y.push(`Built on a native ${code(`<${c.root}>`)}, so keyboard and screen reader support come from the browser.`);
  if (c.roles.length) a11y.push(`Roles: ${c.roles.map(code).join(', ')}.`);
  if (c.aria.length) a11y.push(`ARIA attributes: ${c.aria.map(code).join(', ')}.`);
  if (c.focusStyle) a11y.push('Has a visible focus style.');
  else if (c.interactive) a11y.push('No focus style was found in its styles: check that keyboard focus is visible.');
  if (c.disabledAttr) a11y.push(`The disabled state uses the native ${code('disabled')} attribute.`);
  if (c.clickableWithoutRole) a11y.push(`${c.clickableWithoutRole} clickable element${c.clickableWithoutRole === 1 ? '' : 's'} without a role or a native interactive element.`);
  if (c.imgWithoutAlt) a11y.push(`${c.imgWithoutAlt} image${c.imgWithoutAlt === 1 ? '' : 's'} without ${code('alt')} text.`);
  if (a11y.length === 0) a11y.push('No accessibility attributes were found in its template.');
  out.push(...a11y.map((a) => `- ${esc(a)}`), '');

  out.push('## Used in', '');
  if (usedIn) out.push(usedIn.replace(/\n+$/, ''));
  else out.push(USED_IN_MARKER);
  return `${out.join('\n')}\n`;
}

/** The part of a note that the extraction owns (everything before Used in). */
export function ownedPart(text) {
  const i = text.indexOf('\n## Used in');
  return i >= 0 ? text.slice(0, i) : text;
}

/** The existing Used in section body, from the marker on, if the note has one. */
export function usedInSection(text) {
  const i = text.indexOf(USED_IN_MARKER);
  if (i < 0) return null;
  const head = text.indexOf('\n## Used in');
  if (head < 0 || head > i) return null;
  return text.slice(i);
}

/** Reads `name` and `status` from a note's front matter. */
export function readFrontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split('\n')) {
    const kv = /^(\w+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}
