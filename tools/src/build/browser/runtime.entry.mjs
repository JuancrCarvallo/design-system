// Browser runtime shipped with every built page as assets/runtime.js.
//
// The page embeds its artboard's template and logic class (plus those of every component it
// imports) as JSON in <script type="application/json" id="dc-data">. This runtime renders them in
// the viewer's browser: {{holes}}, <sc-if>, <sc-for>, <dc-import> with props, and the logic class
// (renderVals, props defaults, setState, lifecycle). Canvas scripts only ever run here, in the
// browser, never in Node.
//
// window.__dc reports progress: { ready, errors, page, mode, size }. Errors are also rethrown
// asynchronously so a page check sees them as uncaught errors.

import { assignRefs, buildNodes, HTML_NS, morphChildren, SVG_NS } from './dom.mjs';
import { attrValue, kebabToCamel, makeScope, resolveDcHref } from './template.mjs';

const BLOB_RE = /\/_blob\/([A-Za-z0-9_-]+)/g;

(function main() {
  const dataEl = document.getElementById('dc-data');
  const status = { ready: false, errors: [], page: null, mode: null, size: null };
  window.__dc = status;
  if (!dataEl) return;

  let DATA;
  try {
    DATA = JSON.parse(dataEl.textContent);
  } catch (e) {
    report(e, 'page data');
    status.ready = true;
    return;
  }
  status.page = DATA.page;
  status.mode = DATA.mode;
  status.size = DATA.size || null;
  const components = DATA.components || {};
  const pages = DATA.pages || {};
  const assets = DATA.assets || {};

  function report(err, where) {
    const msg = (where ? where + ': ' : '') + (err && err.message ? err.message : String(err));
    status.errors.push(msg);
    const e = new Error(msg);
    if (err && err.stack) e.stack = msg + '\n' + String(err.stack).split('\n').slice(1).join('\n');
    setTimeout(() => {
      throw e;
    }, 0);
  }

  function fixUrl(s, fromPath) {
    if (s.indexOf('/_blob/') !== -1) s = s.replace(BLOB_RE, (m, id) => assets[id] || DATA.placeholder || m);
    if (s.indexOf('.dc.html') !== -1) s = resolveDcHref(s, fromPath, pages);
    return s;
  }

  // ---- logic classes ---------------------------------------------------------------------

  class DCLogic {
    constructor(props) {
      this.props = props || {};
      this.state = {};
    }
    setState(partial, cb) {
      const inst = this.__dc;
      const next = typeof partial === 'function' ? partial(this.state, this.props) : partial;
      if (next != null) {
        if (inst && inst.prevState === undefined) inst.prevState = this.state;
        this.state = Object.assign({}, this.state, next);
      }
      if (inst) schedule(inst, cb);
    }
    forceUpdate(cb) {
      if (this.__dc) schedule(this.__dc, cb);
    }
    renderVals() {
      return {};
    }
  }
  window.DCLogic = DCLogic;

  const classes = new Map();
  function classFor(path) {
    if (classes.has(path)) return classes.get(path);
    const def = components[path];
    let C = DCLogic;
    if (def && typeof def.src === 'string' && def.src.trim()) {
      try {
        // eslint-disable-next-line no-new-func
        const make = new Function('DCLogic', def.src + '\n;return typeof Component === "function" ? Component : null;');
        const got = make(DCLogic);
        if (got) C = got;
        else report(new Error('the script defines no Component class'), def.name);
      } catch (e) {
        report(e, def.name + ' script');
      }
    }
    classes.set(path, C);
    return C;
  }

  function defaultProps(path, C) {
    const def = components[path];
    return Object.assign({}, def && def.props, C && C !== DCLogic && C.defaultProps);
  }

  // ---- instances -------------------------------------------------------------------------

  let pending = { mounted: [], updated: [], refs: false };
  let passId = 0;

  function createInstance(path, props, parent) {
    const def = components[path];
    const C = classFor(path);
    const inst = {
      path,
      def,
      parent,
      depth: parent ? parent.depth + 1 : 0,
      children: new Map(),
      host: null,
      mounted: false,
      dead: false,
      callbacks: [],
      prevProps: undefined,
      prevState: undefined,
      pass: 0,
      logic: null,
    };
    let logic;
    try {
      logic = new C(props);
    } catch (e) {
      report(e, def.name + ' constructor');
      logic = new DCLogic(props);
    }
    logic.props = props;
    Object.defineProperty(logic, '__dc', { value: inst, configurable: true, writable: true, enumerable: false });
    inst.logic = logic;
    return inst;
  }

  function resolveImport(inst, name) {
    const map = inst.def && inst.def.imports;
    if (map && Object.prototype.hasOwnProperty.call(map, name)) return map[name];
    for (const p in components) if (components[p].name === name) return p;
    return null;
  }

  function renderInto(inst, target, ns) {
    inst.pass = passId;
    const logic = inst.logic;
    let vals = {};
    try {
      const v = logic.renderVals();
      if (v && typeof v === 'object') vals = v;
    } catch (e) {
      report(e, inst.def.name + ' renderVals');
    }
    const rt = {
      refs: false,
      used: new Set(),
      fixUrl: (s) => fixUrl(s, inst.path),
      mountImport: (attrs, parent, scope, pns, key) => mountImport(inst, rt, attrs, parent, scope, pns, key),
    };
    buildNodes(inst.def.tpl || [], target, rt, makeScope(vals, logic.props, logic.state), ns, '');
    for (const [k, c] of inst.children) {
      if (!rt.used.has(k)) {
        unmount(c);
        inst.children.delete(k);
      }
    }
    (inst.mounted ? pending.updated : pending.mounted).push(inst);
    if (rt.refs) pending.refs = true;
  }

  function mountImport(inst, rt, attrs, parent, scope, ns, key) {
    const name = String((typeof attrs.name === 'string' ? attrValue(attrs.name, scope) : '') || '').trim();
    const host = ns === SVG_NS ? document.createElementNS(SVG_NS, 'g') : document.createElement('div');
    host.setAttribute('class', 'sc-host');
    if (name) host.setAttribute('data-dc', name);
    parent.appendChild(host);
    const path = name ? resolveImport(inst, name) : null;
    if (!path || !components[path]) return;
    if (inst.depth >= 40) {
      report(new Error('components nest too deeply; does a component import itself?'), name);
      return;
    }
    const C = classFor(path);
    const props = defaultProps(path, C);
    for (const k of Object.keys(attrs)) {
      if (k === 'name' || k === 'key' || k.slice(0, 5) === 'hint-') continue;
      props[kebabToCamel(k)] = attrValue(attrs[k], scope);
    }
    rt.used.add(key);
    let child = inst.children.get(key);
    if (child && child.path !== path) {
      unmount(child);
      child = null;
    }
    if (!child) {
      child = createInstance(path, props, inst);
      inst.children.set(key, child);
    } else {
      if (child.prevProps === undefined) child.prevProps = child.logic.props;
      child.logic.props = props;
    }
    child.host = host;
    host.__dcInst = child;
    renderInto(child, host, ns === SVG_NS ? SVG_NS : HTML_NS);
  }

  function unmount(inst) {
    for (const c of inst.children.values()) unmount(c);
    inst.children.clear();
    if (inst.mounted) call(inst, 'componentWillUnmount');
    inst.dead = true;
  }

  function call(inst, method, ...args) {
    const f = inst.logic && inst.logic[method];
    if (typeof f !== 'function') return;
    try {
      f.apply(inst.logic, args);
    } catch (e) {
      report(e, inst.def.name + ' ' + method);
    }
  }

  function update(inst) {
    if (inst.dead || !inst.host) return;
    const frag = document.createDocumentFragment();
    const ns = inst.host.namespaceURI === SVG_NS ? SVG_NS : HTML_NS;
    renderInto(inst, frag, ns);
    morphChildren(inst.host, frag);
  }

  function commit(root) {
    const p = pending;
    pending = { mounted: [], updated: [], refs: false };
    if (p.refs && root) {
      try {
        assignRefs(root);
      } catch (e) {
        report(e, 'refs');
      }
    }
    for (const inst of p.mounted) {
      if (inst.dead) continue;
      inst.mounted = true;
      inst.prevProps = inst.prevState = undefined;
      call(inst, 'componentDidMount');
    }
    for (const inst of p.updated) {
      if (inst.dead) continue;
      const pp = inst.prevProps === undefined ? inst.logic.props : inst.prevProps;
      const ps = inst.prevState === undefined ? inst.logic.state : inst.prevState;
      inst.prevProps = inst.prevState = undefined;
      call(inst, 'componentDidUpdate', pp, ps);
    }
    for (const inst of p.mounted.concat(p.updated)) {
      const cbs = inst.callbacks;
      inst.callbacks = [];
      for (const cb of cbs) {
        try {
          cb.call(inst.logic);
        } catch (e) {
          report(e, inst.def.name + ' setState callback');
        }
      }
    }
  }

  // ---- scheduling ------------------------------------------------------------------------

  const dirty = new Set();
  let scheduled = false;
  let loops = 0;
  let loopReset = false;
  let rootInst = null;

  function schedule(inst, cb) {
    if (cb) inst.callbacks.push(cb);
    dirty.add(inst);
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(flush);
    }
  }

  function flush() {
    scheduled = false;
    if (!loopReset) {
      loopReset = true;
      setTimeout(() => {
        loops = 0;
        loopReset = false;
      }, 0);
    }
    if (++loops > 200) {
      dirty.clear();
      report(new Error('setState keeps triggering renders (a render loop?)'), '');
      return;
    }
    passId++;
    const list = Array.from(dirty).sort((a, b) => a.depth - b.depth);
    dirty.clear();
    for (const inst of list) {
      if (inst.dead || inst.pass === passId) continue;
      update(inst);
    }
    commit(rootInst && rootInst.host);
  }

  // ---- page ------------------------------------------------------------------------------

  function setupFrame(root) {
    const html = document.documentElement;
    const transparent = (c) => !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
    const pick = (el) => {
      const cs = getComputedStyle(el);
      return { c: cs.backgroundColor, i: cs.backgroundImage };
    };
    let bg = pick(document.body);
    if (transparent(bg.c) && (!bg.i || bg.i === 'none')) bg = pick(html);
    root.style.backgroundColor = transparent(bg.c) ? '#fff' : bg.c;
    if (bg.i && bg.i !== 'none') root.style.backgroundImage = bg.i;
    html.classList.add('dc-fixed-on');
  }

  function boot() {
    const root = document.getElementById('dc-root');
    const path = DATA.page;
    if (!root || !components[path]) {
      report(new Error('nothing to render'), 'page');
      return;
    }
    if (DATA.mode === 'fixed') setupFrame(root);
    const C = classFor(path);
    rootInst = createInstance(path, defaultProps(path, C), null);
    rootInst.host = root;
    passId++;
    update(rootInst);
    commit(root);
  }

  try {
    boot();
  } catch (e) {
    report(e, 'render');
  }
  setTimeout(() => {
    status.ready = true;
    document.documentElement.setAttribute('data-dc-ready', '');
  }, 0);
})();
