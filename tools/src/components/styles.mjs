// What a component's styles and template say: token references, states
// (:hover, .is-loading …), BEM modifiers and elements, ARIA attributes,
// roles, the root element and focus styles.

import postcssScss from 'postcss-scss';
import ts from 'typescript';
import { Parser } from 'htmlparser2';
import { fullSelector } from '../tokens/sources/css.mjs';
import { parseClass } from '../tokens/tailwind-classes.mjs';

const STATE_ORDER = ['default', 'hover', 'focus', 'active', 'pressed', 'selected', 'checked', 'open', 'disabled', 'loading', 'error', 'readonly'];

export function sortStates(states) {
  return [...new Set(states)].sort((a, b) => {
    const ia = STATE_ORDER.indexOf(a);
    const ib = STATE_ORDER.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

const STATE_WORDS = {
  hover: 'hover', hovered: 'hover',
  focus: 'focus', focused: 'focus', 'focus-visible': 'focus', 'focus-within': 'focus',
  active: 'active', pressed: 'pressed',
  disabled: 'disabled', loading: 'loading', busy: 'loading',
  selected: 'selected', checked: 'checked',
  open: 'open', opened: 'open', expanded: 'open',
  error: 'error', invalid: 'error', 'has-error': 'error', danger: null,
  readonly: 'readonly', 'read-only': 'readonly',
};

/** The state a word (class, prop or story name) names, if any. */
export function stateOf(word) {
  const w = String(word).toLowerCase().replace(/^(is|has)-/, '').replace(/^is(?=[A-Z])/, '');
  return Object.prototype.hasOwnProperty.call(STATE_WORDS, w) ? STATE_WORDS[w] : null;
}

const PSEUDO_STATES = [
  [/:hover\b/, 'hover'],
  [/:focus(-visible|-within)?\b/, 'focus'],
  [/:active\b/, 'active'],
  [/:disabled\b|\[disabled\]|\[aria-disabled(=["']?true["']?)?\]/, 'disabled'],
  [/:checked\b|\[aria-checked(=["']?true["']?)?\]/, 'checked'],
  [/\[aria-selected(=["']?true["']?)?\]/, 'selected'],
  [/\[aria-pressed(=["']?true["']?)?\]/, 'pressed'],
  [/\[aria-busy(=["']?true["']?)?\]/, 'loading'],
  [/:invalid\b|\[aria-invalid(=["']?true["']?)?\]/, 'error'],
  [/\[aria-expanded(=["']?true["']?)?\]|\[open\]/, 'open'],
  [/:read-only\b|\[readonly\]/, 'readonly'],
];

const VAR_RE = /var\(\s*(--[\w-]+)/g;
const SCSS_RE = /(?:^|[^\w$-])(?:[\w-]+\.)?(\$[\w-]+)/g;
const MAP_RE = /(?:map-get|map\.get)\(\s*(?:[\w-]+\.)?(\$[\w-]+)\s*,\s*([^)]+)\)/g;

export function emptyFacts() {
  return {
    refs: { css: new Set(), scss: new Set(), scssMap: new Set() },
    classes: new Set(),
    states: new Set(),
    modifiers: new Set(),
    modifierStates: new Set(),
    elements: new Set(),
    focusStyle: false,
    aria: new Set(),
    roles: new Set(),
    root: null,
    disabledAttr: false,
    clickableWithoutRole: 0,
    imgWithoutAlt: 0,
    warnings: [],
  };
}

function refsIn(text, facts) {
  for (const m of text.matchAll(VAR_RE)) facts.refs.css.add(m[1]);
  for (const m of text.matchAll(MAP_RE)) facts.refs.scssMap.add(`${m[1]}|${m[2].split(',').map((k) => k.trim().replace(/^['"]|['"]$/g, '')).join('.')}`);
  for (const m of text.matchAll(SCSS_RE)) facts.refs.scss.add(m[1]);
}

function selectorFacts(selector, facts) {
  for (const [re, state] of PSEUDO_STATES) if (re.test(selector)) facts.states.add(state);
  if (/:focus/.test(selector)) facts.focusStyle = true;
  for (const m of selector.matchAll(/\.([A-Za-z_][\w-]*)/g)) {
    const cls = m[1];
    facts.classes.add(cls);
    const s = /^(is|has)-/.test(cls) ? stateOf(cls) : null;
    if (s) facts.states.add(s);
    const bem = /^[\w-]+?(?:__([\w-]+?))?--([\w-]+)$/.exec(cls);
    if (bem && !bem[1]) {
      // a modifier named like a state (--disabled) is a state, unless it is
      // also one of the component's variants (decided later)
      if (stateOf(bem[2])) facts.modifierStates.add(bem[2]);
      else facts.modifiers.add(bem[2]);
    } else if (bem && stateOf(bem[2])) facts.states.add(stateOf(bem[2]));
    const el = /^[\w-]+?__([\w-]+?)(?:--[\w-]+)?$/.exec(cls);
    if (el) facts.elements.add(el[1]);
  }
  for (const m of selector.matchAll(/\[data-(?:variant|kind|appearance)=["']?([\w-]+)["']?\]/g)) facts.modifiers.add(m[1]);
}

/** Facts from one stylesheet (CSS or SCSS, parsed leniently as SCSS). */
export function analyzeStyleText(text, facts = emptyFacts(), label = '') {
  let root;
  try {
    root = postcssScss.parse(text, { from: undefined });
  } catch (err) {
    facts.warnings.push(`${label}: could not parse styles (${String(err.reason || err.message).slice(0, 60)})`);
    refsIn(text, facts);
    return facts;
  }
  root.walkRules((rule) => selectorFacts(fullSelector(rule), facts));
  root.walkDecls((decl) => refsIn(decl.value, facts));
  return facts;
}

function attrName(raw) {
  return raw
    .replace(/^\[attr\.([^\]]+)\]$/, '$1')
    .replace(/^\[([^\]]+)\]$/, '$1')
    .replace(/^(?::|v-bind:)/, '');
}

function classTextFacts(text, facts) {
  for (const word of text.split(/[\s'"`{},?()=!&|<>+]+/)) {
    if (!word) continue;
    const { variants, utility } = parseClass(word);
    if (/^[A-Za-z_][\w-]*$/.test(utility)) facts.classes.add(utility);
    for (const v of variants) {
      const s = stateOf(v);
      if (s) facts.states.add(s);
      if (/^focus/.test(v)) facts.focusStyle = true;
    }
    selectorFacts(`.${utility.replace(/[^\w-]/g, '')}`, facts);
  }
}

/** Facts from an HTML template (Angular or Vue). */
export function analyzeTemplate(text, facts = emptyFacts()) {
  let depth = 0;
  const parser = new Parser(
    {
      onopentag(name, attribs) {
        depth++;
        if (!facts.root && !['ng-container', 'ng-template', 'template', 'slot', 'ng-content', 'transition'].includes(name)) facts.root = name;
        let hasRole = false;
        let clickable = false;
        for (const [raw, value] of Object.entries(attribs)) {
          const a = attrName(raw);
          if (/^aria-[\w-]+$/.test(a)) {
            facts.aria.add(a);
            const s = { 'aria-busy': 'loading', 'aria-disabled': 'disabled', 'aria-invalid': 'error', 'aria-expanded': 'open', 'aria-pressed': 'pressed', 'aria-selected': 'selected', 'aria-checked': 'checked' }[a];
            if (s && /^(\[attr\.|:|v-bind:)/.test(raw)) facts.states.add(s);
          }
          if (a === 'role') {
            hasRole = true;
            if (!/^(\[|:|v-bind:)/.test(raw)) facts.roles.add(value);
          }
          if (a === 'disabled') facts.disabledAttr = true;
          if (/^(\(click\)|@click|v-on:click|onclick)$/i.test(raw)) clickable = true;
          if (raw === 'class') classTextFacts(value, facts);
          if (/^\[class\.([\w-]+)\]$/.test(raw)) classTextFacts(raw.slice(7, -1), facts);
          if (raw === '[ngClass]' || raw === ':class' || raw === 'v-bind:class') classTextFacts(value.replace(/\$\{[^}]*\}/g, ' '), facts);
          if (/style/.test(raw)) refsIn(value, facts);
        }
        if (clickable && !hasRole && !['button', 'a', 'input', 'select', 'textarea', 'summary', 'details', 'option', 'label'].includes(name)) facts.clickableWithoutRole++;
        if (name === 'img' && !('alt' in attribs) && !('[alt]' in attribs) && !(':alt' in attribs) && !('[attr.alt]' in attribs)) facts.imgWithoutAlt++;
      },
      onclosetag() {
        depth--;
      },
    },
    { lowerCaseAttributeNames: false, lowerCaseTags: true, recognizeSelfClosing: true },
  );
  parser.write(text);
  parser.end();
  return facts;
}

/** Facts from a React component's JSX. */
export function analyzeJsx(node, sf, facts = emptyFacts()) {
  const visit = (n) => {
    let tag = null;
    let attrs = null;
    if (ts.isJsxElement(n)) {
      tag = n.openingElement.tagName.getText(sf);
      attrs = n.openingElement.attributes;
    } else if (ts.isJsxSelfClosingElement(n)) {
      tag = n.tagName.getText(sf);
      attrs = n.attributes;
    }
    if (tag && attrs) {
      if (!facts.root) facts.root = tag;
      let hasRole = false;
      let clickable = false;
      for (const a of attrs.properties) {
        if (!ts.isJsxAttribute(a)) continue;
        const name = a.name.getText(sf);
        const init = a.initializer;
        const text = init ? init.getText(sf) : '';
        if (/^aria-[\w-]+$/.test(name)) {
          facts.aria.add(name);
          const s = { 'aria-busy': 'loading', 'aria-disabled': 'disabled', 'aria-invalid': 'error', 'aria-expanded': 'open', 'aria-pressed': 'pressed', 'aria-selected': 'selected', 'aria-checked': 'checked' }[name];
          if (s && init && ts.isJsxExpression(init)) facts.states.add(s);
        }
        if (name === 'role') {
          hasRole = true;
          if (init && ts.isStringLiteral(init)) facts.roles.add(init.text);
        }
        if (name === 'disabled') facts.disabledAttr = true;
        if (name === 'onClick') clickable = true;
        if (name === 'className' || name === 'class') {
          const strings = [];
          const collect = (x) => {
            if (ts.isStringLiteralLike(x)) strings.push(x.text);
            else if (ts.isTemplateExpression(x)) {
              strings.push(x.head.text);
              for (const s of x.templateSpans) {
                collect(s.expression);
                strings.push(s.literal.text);
              }
            } else ts.forEachChild(x, collect);
          };
          if (init) collect(init);
          classTextFacts(strings.join(' '), facts);
        }
        if (name === 'style') refsIn(text, facts);
      }
      if (clickable && !hasRole && /^[a-z]/.test(tag) && !['button', 'a', 'input', 'select', 'textarea', 'summary', 'details', 'option', 'label'].includes(tag)) facts.clickableWithoutRole++;
      if (tag === 'img' && !attrs.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'alt')) facts.imgWithoutAlt++;
    }
    // class lists built with helpers (clsx, cn, cva …)
    if (ts.isCallExpression(n) && /^(clsx|cn|classNames|classnames|cx|cva|tv|twMerge|twJoin)$/.test(n.expression.getText(sf))) {
      const strings = [];
      const collect = (x) => {
        if (ts.isStringLiteralLike(x)) strings.push(x.text);
        ts.forEachChild(x, collect);
      };
      n.arguments.forEach(collect);
      classTextFacts(strings.join(' '), facts);
    }
    // styled-components / emotion templates
    if (ts.isTaggedTemplateExpression(n) && /^(styled\b|css$|createGlobalStyle$)/.test(n.tag.getText(sf))) {
      const tpl = n.template;
      const text = ts.isNoSubstitutionTemplateLiteral(tpl) ? tpl.text : [tpl.head.text, ...tpl.templateSpans.map((s) => `0${s.literal.text}`)].join('');
      analyzeStyleText(`&{${text}}`, facts, 'styled template');
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return facts;
}
