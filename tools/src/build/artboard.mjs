// Parses one .dc.html file into data: head items, helmet items, the <x-dc> template as a
// JSON tree, the logic class source and its data-props. The logic class is only read as text
// here; it runs in the browser, never in Node.

import { parseDocument } from 'htmlparser2';
import { posix } from 'node:path';
import { blobIds, rebaseUrl, resolveDcLink, rewriteBlobs, rewriteScriptLinks } from './urls.mjs';

// The HTML parser lowercases tag names; SVG needs these in camelCase.
const SVG_TAGS = Object.fromEntries(
  ['altGlyph', 'altGlyphDef', 'altGlyphItem', 'animateColor', 'animateMotion', 'animateTransform', 'clipPath',
    'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix', 'feDiffuseLighting',
    'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR',
    'feGaussianBlur', 'feImage', 'feMerge', 'feMergeNode', 'feMorphology', 'feOffset', 'fePointLight',
    'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence', 'foreignObject', 'glyphRef', 'linearGradient',
    'radialGradient', 'textPath'].map((t) => [t.toLowerCase(), t]),
);
// SVG attributes written in lowercase get the case the browser's own parser would give them.
const SVG_ATTRS = Object.fromEntries(
  ['attributeName', 'attributeType', 'baseFrequency', 'baseProfile', 'calcMode', 'clipPathUnits',
    'diffuseConstant', 'edgeMode', 'filterUnits', 'glyphRef', 'gradientTransform', 'gradientUnits', 'kernelMatrix',
    'kernelUnitLength', 'keyPoints', 'keySplines', 'keyTimes', 'lengthAdjust', 'limitingConeAngle', 'markerHeight',
    'markerUnits', 'markerWidth', 'maskContentUnits', 'maskUnits', 'numOctaves', 'pathLength',
    'patternContentUnits', 'patternTransform', 'patternUnits', 'pointsAtX', 'pointsAtY', 'pointsAtZ',
    'preserveAlpha', 'preserveAspectRatio', 'primitiveUnits', 'refX', 'refY', 'repeatCount', 'repeatDur',
    'requiredExtensions', 'requiredFeatures', 'specularConstant', 'specularExponent', 'spreadMethod',
    'startOffset', 'stdDeviation', 'stitchTiles', 'surfaceScale', 'systemLanguage', 'tableValues', 'targetX',
    'targetY', 'textLength', 'viewBox', 'viewTarget', 'xChannelSelector', 'yChannelSelector', 'zoomAndPan']
    .map((a) => [a.toLowerCase(), a]),
);
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'poster', 'action', 'formaction', 'data']);
const HEAD_TAGS = new Set(['link', 'style', 'script']);
const ATTR_NAME_RE = /^[^\s"'<>/=]+$/;

/**
 * @param {string} source  file text
 * @param {string} filePath canvas-relative path
 * @param {{ pages: Map<string,string>, assetUrl: (id: string) => string, warn: (m: string) => void }} env
 */
export function parseArtboard(source, filePath, env) {
  const doc = parseDocument(source, { lowerCaseAttributeNames: false, decodeEntities: true });
  const dir = posix.dirname(filePath) === '.' ? '' : posix.dirname(filePath);
  const ctx = { filePath, dir, env, helmet: [], imports: [], blobs: [] };

  const htmlEl = find(doc, (n) => n.name === 'html');
  const headEl = find(doc, (n) => n.name === 'head');
  const xdc = find(doc, (n) => n.name === 'x-dc');
  const scriptEl = find(doc, (n) => n.name === 'script' && (n.attribs.type === 'text/x-dc' || 'data-dc-script' in n.attribs));

  const lang = htmlEl && typeof htmlEl.attribs.lang === 'string' && htmlEl.attribs.lang.trim() ? htmlEl.attribs.lang.trim() : 'en';
  let docTitle = null;
  const head = [];
  if (headEl) {
    for (const n of headEl.children) {
      if (!isElement(n)) continue;
      if (n.name === 'title') docTitle = textOf(n).trim() || null;
      else if (HEAD_TAGS.has(n.name)) {
        const item = headItem(n, ctx);
        if (item) head.push(item);
      }
    }
  }

  let tpl = [];
  if (xdc) tpl = convertChildren(xdc.children, ctx, false);
  else {
    env.warn(`${filePath}: no <x-dc> root; nothing to render`);
  }
  const helmet = [];
  for (const n of ctx.helmet) {
    if (!isElement(n) || !HEAD_TAGS.has(n.name)) continue;
    const item = headItem(n, ctx);
    if (!item) continue;
    if (item.text && item.text.includes('{{')) env.warn(`${filePath}: holes inside <helmet> are not filled in`);
    helmet.push(item);
  }

  let src = '';
  let props = {};
  let preview = null;
  if (scriptEl) {
    src = textOf(scriptEl);
    ctx.blobs.push(...blobIds(src));
    src = rewriteScriptLinks(rewriteBlobs(src, env.assetUrl), filePath, env.pages);
    const raw = scriptEl.attribs['data-props'];
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const spec = JSON.parse(raw);
        if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
          for (const [k, v] of Object.entries(spec)) {
            if (k === '$preview') {
              if (v && pos(v.width) && pos(v.height)) preview = { w: Math.round(v.width), h: Math.round(v.height) };
            } else if (!k.startsWith('$') && v && typeof v === 'object' && 'default' in v) {
              props[k] = v.default;
            }
          }
        }
      } catch (e) {
        env.warn(`${filePath}: data-props is not valid JSON (${e.message}); props start empty`);
        props = {};
      }
    }
  }

  return {
    lang,
    docTitle,
    head,
    helmet,
    tpl,
    src,
    props,
    preview,
    imports: [...new Set(ctx.imports)],
    blobs: [...new Set(ctx.blobs)],
  };
}

/** Serializes a head or helmet item for the page's <head>. */
export function serializeHeadItem(item) {
  const attrs = Object.entries(item.attrs)
    .filter(([k]) => ATTR_NAME_RE.test(k))
    .map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escAttr(v)}"`))
    .join('');
  if (item.tag === 'link') return `<link${attrs}>`;
  return `<${item.tag}${attrs}>${item.text || ''}</${item.tag}>`;
}

export function escAttr(v) {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function escText(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function headItem(n, ctx) {
  const attrs = {};
  for (const [k, v] of Object.entries(n.attribs)) attrs[k.toLowerCase()] = v;
  if (n.name === 'script') {
    if (attrs.type === 'text/x-dc' || 'data-dc-script' in attrs) return null;
    if (typeof attrs.src === 'string' && /(^|\/)support\.js(\?|#|$)/.test(attrs.src.trim())) return null; // editor runtime
  }
  for (const k of ['href', 'src']) {
    if (typeof attrs[k] !== 'string') continue;
    ctx.blobs.push(...blobIds(attrs[k]));
    let v = rewriteBlobs(attrs[k], ctx.env.assetUrl);
    const rebased = rebaseUrl(v, ctx.dir);
    if (rebased === null) {
      ctx.env.warn(`${ctx.filePath}: ${n.name} points outside the canvas, dropped: ${attrs[k]}`);
      return null;
    }
    attrs[k] = rebased;
  }
  let text = n.name === 'style' || n.name === 'script' ? textOf(n) : '';
  if (n.name === 'style') {
    ctx.blobs.push(...blobIds(text));
    text = rewriteBlobs(text, ctx.env.assetUrl);
  }
  return { tag: n.name, attrs, text };
}

function convertChildren(nodes, ctx, inSvg) {
  const out = [];
  for (const n of nodes) {
    const c = convertNode(n, ctx, inSvg);
    if (c !== null && c !== '') out.push(c);
  }
  return out;
}

function convertNode(n, ctx, inSvg) {
  if (n.type === 'text') {
    if (n.data.includes('/_blob/')) {
      ctx.blobs.push(...blobIds(n.data));
      return rewriteBlobs(n.data, ctx.env.assetUrl);
    }
    return n.data;
  }
  if (!isElement(n)) return null; // comments, directives
  let tag = n.name;
  if (tag === 'helmet') {
    ctx.helmet.push(...n.children);
    return null;
  }
  if (tag === 'script') return null; // markup scripts never ran in the editor's renderer
  const svg = inSvg || tag === 'svg';
  if (svg) tag = SVG_TAGS[tag] || tag;
  const special = tag === 'dc-import' || tag.startsWith('sc-');
  const attrs = {};
  for (const [k, v] of Object.entries(n.attribs)) {
    let key = k;
    if (!special) {
      if (svg) key = SVG_ATTRS[k.toLowerCase()] || k;
      else if (!/^on[A-Z]/.test(k)) key = k.toLowerCase();
    }
    attrs[key] = special ? rewriteBlobAttr(v, ctx) : rewriteAttr(tag, key, v, ctx);
  }
  if (tag === 'dc-import') {
    if (typeof attrs.name === 'string' && attrs.name && !attrs.name.includes('{{')) ctx.imports.push(attrs.name.trim());
    else ctx.env.warn(`${ctx.filePath}: <dc-import> without a literal name`);
  }
  const kids = convertChildren(n.children || [], ctx, svg && tag !== 'foreignObject');
  if (kids.length) return [tag, attrs, kids];
  if (Object.keys(attrs).length) return [tag, attrs];
  return [tag];
}

function rewriteBlobAttr(v, ctx) {
  if (typeof v !== 'string' || !v.includes('/_blob/')) return v;
  ctx.blobs.push(...blobIds(v));
  return rewriteBlobs(v, ctx.env.assetUrl);
}

function rewriteAttr(tag, key, v, ctx) {
  if (typeof v !== 'string') return v;
  v = rewriteBlobAttr(v, ctx);
  if (v.includes('{{')) return v;
  if (key === 'href' || key === 'xlink:href') {
    const link = resolveDcLink(v, ctx.filePath, ctx.env.pages);
    if (link) {
      if (!link.known) ctx.env.warn(`${ctx.filePath}: link to an artboard that is not in the canvas: ${v}`);
      return link.href;
    }
  }
  if (URL_ATTRS.has(key)) {
    const r = rebaseUrl(v, ctx.dir);
    if (r === null) {
      ctx.env.warn(`${ctx.filePath}: ${tag} ${key} points outside the canvas: ${v}`);
      return v;
    }
    return r;
  }
  if (key === 'srcset' && ctx.dir) {
    return v
      .split(',')
      .map((part) => {
        const m = part.trim().match(/^(\S+)(\s+.*)?$/);
        if (!m) return part;
        const r = rebaseUrl(m[1], ctx.dir);
        return (r === null ? m[1] : r) + (m[2] || '');
      })
      .join(', ');
  }
  return v;
}

function isElement(n) {
  return n && (n.type === 'tag' || n.type === 'script' || n.type === 'style');
}

function find(node, pred) {
  const stack = [...(node.children || [])].reverse();
  while (stack.length) {
    const n = stack.pop();
    if (isElement(n) && pred(n)) return n;
    if (n.children) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
  return null;
}

function textOf(n) {
  let s = '';
  for (const c of n.children || []) {
    if (c.type === 'text') s += c.data;
    else if (c.children) s += textOf(c);
  }
  return s;
}

function pos(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}
