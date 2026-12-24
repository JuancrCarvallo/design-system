// Vue single-file components: defineProps (type-based and runtime),
// withDefaults, the options API `props`, and the component name.

import ts from 'typescript';
import { vueBlocks } from '../tokens/sources/frameworks.mjs';
import { parseSource, unwrap, propName } from '../tokens/static-eval.mjs';
import { localTypes, membersOf, literalValue, typeOfLiteral } from './ts-util.mjs';

const CTOR_TYPES = { String: 'string', Number: 'number', Boolean: 'boolean', Array: 'array', Object: 'object', Function: 'function', Date: 'Date', Symbol: 'symbol' };

function ctorType(node, sf) {
  const n = unwrap(node);
  if (!n) return 'unknown';
  if (ts.isIdentifier(n)) return CTOR_TYPES[n.text] ?? n.text;
  if (ts.isArrayLiteralExpression(n)) return n.elements.map((e) => ctorType(e, sf)).join(' | ');
  if (ts.isAsExpression(n)) return ctorType(n.expression, sf);
  return n.getText(sf);
}

function validatorValues(fn) {
  let values = null;
  const visit = (n) => {
    if (values) return;
    if (ts.isArrayLiteralExpression(n) && n.elements.length > 0 && n.elements.every((e) => ts.isStringLiteralLike(e))) {
      values = n.elements.map((e) => e.text);
      return;
    }
    ts.forEachChild(n, visit);
  };
  if (fn) visit(fn);
  return values;
}

/** Props declared with a runtime object or array. */
function runtimeProps(arg, sf) {
  const out = [];
  const a = unwrap(arg);
  if (!a) return out;
  if (ts.isArrayLiteralExpression(a)) {
    for (const e of a.elements) if (ts.isStringLiteralLike(e)) out.push({ name: e.text, type: 'unknown', required: false });
    return out;
  }
  if (!ts.isObjectLiteralExpression(a)) return out;
  for (const p of a.properties) {
    if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) continue;
    const name = propName(p.name, sf);
    if (!name) continue;
    const init = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : p.name;
    if (ts.isObjectLiteralExpression(init)) {
      const prop = { name, type: 'unknown', required: false };
      for (const q of init.properties) {
        if (!ts.isPropertyAssignment(q) && !ts.isMethodDeclaration(q)) continue;
        const k = propName(q.name, sf);
        if (k === 'type' && ts.isPropertyAssignment(q)) prop.type = ctorType(q.initializer, sf);
        else if (k === 'required' && ts.isPropertyAssignment(q)) prop.required = unwrap(q.initializer).kind === ts.SyntaxKind.TrueKeyword;
        else if (k === 'default' && ts.isPropertyAssignment(q)) prop.default = literalValue(q.initializer, sf);
        else if (k === 'validator') prop.values = validatorValues(ts.isPropertyAssignment(q) ? q.initializer : q);
      }
      if (prop.values && prop.type === 'string') prop.type = prop.values.join(' | ');
      out.push(prop);
    } else out.push({ name, type: ctorType(init, sf), required: false });
  }
  return out;
}

function findCall(sf, names) {
  const found = [];
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.includes(n.expression.text)) found.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

function optionsObject(sf) {
  for (const stmt of sf.statements) {
    if (!ts.isExportAssignment(stmt)) continue;
    let e = unwrap(stmt.expression);
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'defineComponent') e = unwrap(e.arguments[0]);
    if (e && ts.isObjectLiteralExpression(e)) return e;
  }
  return null;
}

function pascalFromFile(file) {
  const base = file.split('/').pop().replace(/\.vue$/, '');
  return base.replace(/(^|[-_.\s])(\w)/g, (_, __, c) => c.toUpperCase());
}

/**
 * @returns {{ name: string, line: number, props: object[], deprecated: boolean, blocks: object } | null}
 */
export function analyzeVue(text, file) {
  const blocks = vueBlocks(text, file);
  if (!blocks) return null;
  let name = null;
  const props = new Map();
  let line = 1;
  let types = new Map();
  for (const block of [blocks.scriptSetup, blocks.script].filter(Boolean)) {
    const lang = block.lang === 'tsx' || block.lang === 'jsx' ? `.${block.lang}` : block.lang === 'ts' ? '.ts' : '.js';
    const sf = parseSource(`${file}${lang}`, block.content);
    types = new Map([...types, ...localTypes(sf)]);
    for (const call of findCall(sf, ['defineOptions'])) {
      const o = unwrap(call.arguments[0]);
      if (o && ts.isObjectLiteralExpression(o)) {
        for (const p of o.properties) if (ts.isPropertyAssignment(p) && propName(p.name, sf) === 'name' && ts.isStringLiteralLike(unwrap(p.initializer))) name = unwrap(p.initializer).text;
      }
    }
    for (const call of findCall(sf, ['defineProps'])) {
      line = block.line + sf.getLineAndCharacterOfPosition(call.getStart(sf)).line;
      const typeArg = call.typeArguments?.[0];
      if (typeArg) {
        for (const m of membersOf(typeArg, sf, types).members) props.set(m.name, { name: m.name, type: m.type, required: m.required, typeNode: m.typeNode, deprecated: m.deprecated });
      } else for (const p of runtimeProps(call.arguments[0], sf)) props.set(p.name, p);
      const parent = call.parent;
      if (parent && ts.isCallExpression(parent) && ts.isIdentifier(parent.expression) && parent.expression.text === 'withDefaults') {
        const defs = unwrap(parent.arguments[1]);
        if (defs && ts.isObjectLiteralExpression(defs)) {
          for (const p of defs.properties) {
            if (!ts.isPropertyAssignment(p)) continue;
            const k = propName(p.name, sf);
            if (!k) continue;
            const prev = props.get(k) ?? { name: k, type: 'unknown' };
            const def = literalValue(p.initializer, sf);
            props.set(k, { ...prev, default: def, required: false, type: prev.type === 'unknown' ? typeOfLiteral(def) : prev.type });
          }
        }
      }
    }
    const opts = optionsObject(sf);
    if (opts) {
      for (const p of opts.properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const k = propName(p.name, sf);
        if (k === 'name' && ts.isStringLiteralLike(unwrap(p.initializer))) name = name ?? unwrap(p.initializer).text;
        if (k === 'props') for (const q of runtimeProps(p.initializer, sf)) if (!props.has(q.name)) props.set(q.name, q);
      }
    }
  }
  return { name: name ?? pascalFromFile(file), line, props: [...props.values()], deprecated: /@deprecated\b/.test((blocks.scriptSetup ?? blocks.script)?.content.slice(0, 400) ?? ''), blocks, types };
}
