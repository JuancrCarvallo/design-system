// DOM side of the browser runtime: builds fresh DOM from a template tree and morphs it
// into the live DOM, so re-renders keep focus, caret and scroll positions.
//
// Template tree (from the build): a text node is a string; an element is
// [tag, attrs?, children?]. <sc-if>, <sc-for> and <dc-import> are elements too.

import { attrValue, childScope, eventType, interpolateText, parseHoles, toList } from './template.mjs';

export const HTML_NS = 'http://www.w3.org/1999/xhtml';
export const SVG_NS = 'http://www.w3.org/2000/svg';
const MATH_NS = 'http://www.w3.org/1998/Math/MathML';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

const EMPTY = {};
const NONE = [];
const BOOL_ATTRS = new Set(['checked', 'disabled', 'readonly', 'required', 'selected', 'multiple', 'hidden', 'open',
  'autofocus', 'novalidate', 'formnovalidate', 'allowfullscreen', 'async', 'defer', 'controls', 'loop', 'muted',
  'playsinline', 'reversed', 'default', 'inert', 'itemscope', 'nomodule', 'autoplay']);
const STRING_BOOL = new Set(['draggable', 'spellcheck', 'contenteditable']);
const REACT_NAMES = { classname: 'class', htmlfor: 'for' };
const CHECKABLE = new Set(['checkbox', 'radio']);
const UNITLESS = new Set(['animationIterationCount', 'aspectRatio', 'columnCount', 'columns', 'flex', 'flexGrow',
  'flexShrink', 'fontWeight', 'gridArea', 'gridColumn', 'gridColumnEnd', 'gridColumnStart', 'gridRow', 'gridRowEnd',
  'gridRowStart', 'lineClamp', 'lineHeight', 'opacity', 'order', 'orphans', 'tabSize', 'widows', 'zIndex', 'zoom',
  'fillOpacity', 'floodOpacity', 'stopOpacity', 'strokeDasharray', 'strokeDashoffset', 'strokeMiterlimit',
  'strokeOpacity', 'strokeWidth']);

/**
 * Builds DOM for `nodes` into `parent`.
 * `rt` is the render context: { fixUrl(s), mountImport(attrs, parent, scope, ns, key), refs }.
 * `key` identifies a position in the template (with loop indexes), so an imported component
 * keeps its state across renders.
 */
export function buildNodes(nodes, parent, rt, scope, ns, key) {
  for (let i = 0; i < nodes.length; i++) buildNode(nodes[i], parent, rt, scope, ns, key + '.' + i);
}

function buildNode(node, parent, rt, scope, ns, key) {
  if (typeof node === 'string') {
    const ph = node.indexOf('{{') === -1 ? null : parseHoles(node);
    parent.appendChild(document.createTextNode(ph ? interpolateText(ph, scope) : node));
    return;
  }
  const tag = node[0];
  const attrs = node[1] || EMPTY;
  const kids = node[2] || NONE;
  if (tag === 'sc-if') {
    const raw = attrs.value;
    let on;
    if (typeof raw !== 'string') on = false;
    else if (parseHoles(raw) === null) on = !(raw.trim() === '' || raw.trim() === 'false' || raw.trim() === '0');
    else on = !!attrValue(raw, scope);
    if (on) buildNodes(kids, parent, rt, scope, ns, key);
    return;
  }
  if (tag === 'sc-for') {
    const list = toList(typeof attrs.list === 'string' ? attrValue(attrs.list, scope) : undefined);
    const as = typeof attrs.as === 'string' && attrs.as.trim() ? attrs.as.trim() : 'item';
    for (let i = 0; i < list.length; i++) {
      buildNodes(kids, parent, rt, childScope(scope, { [as]: list[i], $index: i }), ns, key + '[' + i + ']');
    }
    return;
  }
  if (tag === 'dc-import') {
    rt.mountImport(attrs, parent, scope, ns, key);
    return;
  }
  if (tag.slice(0, 3) === 'sc-') {
    buildNodes(kids, parent, rt, scope, ns, key); // unknown control tag: render its content
    return;
  }
  let elNs = ns;
  if (tag === 'svg') elNs = SVG_NS;
  else if (tag === 'math') elNs = MATH_NS;
  let el;
  try {
    el = elNs === HTML_NS ? document.createElement(tag) : document.createElementNS(elNs, tag);
  } catch (e) {
    buildNodes(kids, parent, rt, scope, ns, key);
    return;
  }
  applyAttrs(el, attrs, scope, rt);
  bindEvents(el);
  const childNs = elNs === SVG_NS && tag === 'foreignObject' ? HTML_NS : elNs;
  buildNodes(kids, tag === 'template' && el.content ? el.content : el, rt, scope, childNs, key);
  if (el.__dcValue !== undefined && tag !== 'input') el.value = el.__dcValue;
  if (el.__dcChecked !== undefined) el.checked = el.__dcChecked;
  if (el.__dcSelected !== undefined) el.selected = el.__dcSelected;
  parent.appendChild(el);
}

function applyAttrs(el, attrs, scope, rt) {
  const isHtml = el.namespaceURI === HTML_NS;
  const tag = el.localName;
  const keys = Object.keys(attrs);
  const t = keys.indexOf('type');
  if (t > 0) {
    keys.splice(t, 1);
    keys.unshift('type'); // the input type first, so values and handlers see it
  }
  for (const key of keys) {
    if (key.slice(0, 5) === 'hint-' || key === 'key') continue;
    const raw = attrs[key];
    const dynamic = typeof raw === 'string' && parseHoles(raw) !== null;
    const v = dynamic ? attrValue(raw, scope) : raw;
    if (key.length > 2 && key[0] === 'o' && key[1] === 'n' && (/^on[A-Z]/.test(key) || typeof v === 'function' || key in el)) {
      // Handlers are functions from renderVals(); inline handler strings are not run.
      if (typeof v === 'function') addHandler(el, key, v, tag);
      continue;
    }
    if (key === 'ref') {
      if (dynamic && v) {
        el.__dcRef = v;
        rt.refs = true;
      }
      continue;
    }
    const name = isHtml ? REACT_NAMES[key] || key : key === 'className' ? 'class' : key;
    setAttr(el, name, v, dynamic, isHtml, tag, rt);
  }
}

function setAttr(el, name, v, dynamic, isHtml, tag, rt) {
  if (name === 'style') {
    setStyle(el, v, rt);
    return;
  }
  if (isHtml && name === 'value' && (tag === 'select' || tag === 'textarea' || (tag === 'input' && dynamic && !CHECKABLE.has(el.type)))) {
    const s = v == null ? '' : String(v);
    el.__dcValue = s;
    if (tag === 'input') {
      el.setAttribute('value', s);
      el.value = s;
    }
    return;
  }
  if (isHtml && dynamic && (name === 'checked' || name === 'selected')) {
    const b = !!v;
    if (name === 'checked') el.__dcChecked = b;
    else el.__dcSelected = b;
    if (b) el.setAttribute(name, '');
    return;
  }
  if (isHtml && dynamic && BOOL_ATTRS.has(name)) {
    if (v) el.setAttribute(name, '');
    return;
  }
  if (v == null || typeof v === 'function') return;
  let s;
  if (typeof v === 'boolean') {
    if (name.slice(0, 5) === 'aria-' || name.slice(0, 5) === 'data-' || STRING_BOOL.has(name)) s = String(v);
    else if (v) s = '';
    else return;
  } else if (typeof v === 'object') {
    if (!Array.isArray(v)) return;
    s = v.join(' ');
  } else s = String(v);
  if (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'poster') s = rt.fixUrl(s);
  try {
    if (name.slice(0, 6) === 'xlink:') el.setAttributeNS(XLINK_NS, name, s);
    else el.setAttribute(name, s);
  } catch (e) {
    // not a valid attribute name: skipped, as the browser's parser would drop it
  }
}

function setStyle(el, v, rt) {
  if (v == null || v === false || v === '') return;
  if (typeof v === 'string') {
    el.setAttribute('style', v.indexOf('/_blob/') !== -1 ? rt.fixUrl(v) : v);
    return;
  }
  if (typeof v !== 'object') return;
  for (const k of Object.keys(v)) {
    const val = v[k];
    if (val == null || val === false || val === '') continue;
    const prop = k.slice(0, 2) === '--' || k.indexOf('-') !== -1 ? k : k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
    const css = typeof val === 'number' && val !== 0 && !UNITLESS.has(k) ? val + 'px' : String(val);
    el.style.setProperty(prop, css);
  }
}

function addHandler(el, key, fn, tag) {
  const type = eventType(key, tag, el.getAttribute('type'));
  const on = el.__dcOn || (el.__dcOn = {});
  (on[type] || (on[type] = [])).push(fn);
}

function noop() {}

function dispatch(e) {
  const hs = this.__dcOn && this.__dcOn[e.type];
  if (!hs) return;
  if (e.nativeEvent === undefined) {
    try {
      e.nativeEvent = e;
      e.persist = noop;
    } catch (_) {
      // read-only event object: handlers still get the event
    }
  }
  for (let i = 0; i < hs.length; i++) hs[i].call(undefined, e);
}

function bindEvents(el) {
  const on = el.__dcOn;
  if (!on) return;
  const bound = el.__dcBound || (el.__dcBound = new Set());
  for (const type in on) {
    if (!bound.has(type)) {
      el.addEventListener(type, dispatch);
      bound.add(type);
    }
  }
}

// ---- morph -------------------------------------------------------------------------------

const LOOKAHEAD = 12;

/** Makes the children of `live` match the children of `fresh`, reusing live nodes where it can. */
export function morphChildren(live, fresh) {
  let o = live.firstChild;
  let n = fresh.firstChild;
  while (n) {
    const next = n.nextSibling;
    if (!o) {
      live.appendChild(n);
      n = next;
      continue;
    }
    if (same(o, n)) {
      morphNode(o, n);
      o = o.nextSibling;
      n = next;
      continue;
    }
    let m = o.nextSibling;
    let steps = 0;
    while (m && steps < LOOKAHEAD && !(same(m, n) && strong(m, n))) {
      m = m.nextSibling;
      steps++;
    }
    if (m && steps < LOOKAHEAD) {
      while (o !== m) {
        const nx = o.nextSibling;
        live.removeChild(o);
        o = nx;
      }
      morphNode(o, n);
      o = o.nextSibling;
      n = next;
      continue;
    }
    live.insertBefore(n, o);
    n = next;
  }
  while (o) {
    const nx = o.nextSibling;
    live.removeChild(o);
    o = nx;
  }
}

function same(o, n) {
  if (o.nodeType !== n.nodeType) return false;
  if (o.nodeType !== 1) return true;
  if (o.localName !== n.localName || o.namespaceURI !== n.namespaceURI) return false;
  if ((o.__dcInst || null) !== (n.__dcInst || null)) return false;
  const oid = o.getAttribute('id');
  const nid = n.getAttribute('id');
  return oid === nid || (!oid && !nid);
}

function strong(o, n) {
  if (o.nodeType === 3) return o.nodeValue === n.nodeValue;
  if (o.nodeType !== 1 || o.__dcInst) return true;
  return o.getAttribute('class') === n.getAttribute('class');
}

function morphNode(o, n) {
  if (o.nodeType !== 1) {
    if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue;
    return;
  }
  syncAttrs(o, n);
  o.__dcOn = n.__dcOn;
  bindEvents(o);
  o.__dcRef = n.__dcRef;
  if (n.__dcInst) {
    o.__dcInst = n.__dcInst;
    n.__dcInst.host = o;
  }
  const tag = o.localName;
  if (tag === 'template' && o.content) morphChildren(o.content, n.content);
  else if (tag !== 'textarea') morphChildren(o, n);
  if (n.__dcValue !== undefined) {
    o.__dcValue = n.__dcValue;
    if (o.value !== n.__dcValue) o.value = n.__dcValue;
  }
  if (n.__dcChecked !== undefined && o.checked !== n.__dcChecked) o.checked = n.__dcChecked;
  if (n.__dcSelected !== undefined && o.selected !== n.__dcSelected) o.selected = n.__dcSelected;
}

function syncAttrs(o, n) {
  const oa = o.attributes;
  for (let i = oa.length - 1; i >= 0; i--) {
    const a = oa[i];
    if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
  }
  const na = n.attributes;
  for (let i = 0; i < na.length; i++) {
    const a = na[i];
    if (o.getAttribute(a.name) !== a.value) {
      if (a.namespaceURI) o.setAttributeNS(a.namespaceURI, a.name, a.value);
      else o.setAttribute(a.name, a.value);
    }
  }
}

/** Points refs (functions or { current }) at the live elements under `root`. */
export function assignRefs(root) {
  const all = root.querySelectorAll('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const r = el.__dcRef;
    if (!r) continue;
    if (typeof r === 'function') r(el);
    else if (typeof r === 'object') r.current = el;
  }
}
