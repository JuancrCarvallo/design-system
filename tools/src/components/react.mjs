// React components: exported function, arrow, forwardRef/memo and class
// components (.tsx, .jsx and .js), their props from TypeScript types or
// propTypes, and their default values.

import ts from 'typescript';
import { unwrap, propName, lineOf } from '../tokens/static-eval.mjs';
import { localTypes, membersOf, literalValue, typeOfLiteral, containsJsx, isPascal, hasDeprecatedTag } from './ts-util.mjs';

const WRAPPERS = new Set(['forwardRef', 'memo', 'observer', 'React.forwardRef', 'React.memo']);

function calleeName(call) {
  const c = unwrap(call.expression);
  return c ? c.getText().replace(/\s+/g, '') : '';
}

/** Follows forwardRef(...)/memo(...) to the inner function and any props type argument. */
function unwrapComponent(expr, locals, depth = 0) {
  expr = unwrap(expr);
  if (!expr || depth > 4) return null;
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr) || ts.isFunctionDeclaration(expr)) return { fn: expr, propsType: null };
  if (ts.isClassDeclaration(expr) || ts.isClassExpression(expr)) return { cls: expr };
  if (ts.isCallExpression(expr) && WRAPPERS.has(calleeName(expr))) {
    const inner = unwrapComponent(expr.arguments[0], locals, depth + 1);
    if (!inner) return null;
    const ta = expr.typeArguments;
    const name = calleeName(expr);
    const propsType = ta ? (/forwardRef$/.test(name) ? ta[1] : ta[0]) ?? null : null;
    return { ...inner, propsType: inner.propsType ?? propsType };
  }
  if (ts.isIdentifier(expr) && locals.has(expr.text)) return unwrapComponent(locals.get(expr.text), locals, depth + 1);
  return null;
}

const PROP_TYPES = { string: 'string', number: 'number', bool: 'boolean', func: 'function', node: 'node', element: 'element', object: 'object', array: 'array', any: 'any', symbol: 'symbol', elementType: 'elementType' };

/** Reads one PropTypes expression: its type text, union values and required flag. */
export function readPropType(expr, sf) {
  let e = unwrap(expr);
  let required = false;
  if (ts.isPropertyAccessExpression(e) && e.name.text === 'isRequired') {
    required = true;
    e = e.expression;
  }
  if (ts.isPropertyAccessExpression(e) && PROP_TYPES[e.name.text]) return { type: PROP_TYPES[e.name.text], required, values: null };
  if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
    const fn = e.expression.name.text;
    const arg = unwrap(e.arguments[0]);
    if (fn === 'oneOf' && arg && ts.isArrayLiteralExpression(arg)) {
      const vals = arg.elements.map((x) => literalValue(x, sf));
      const strings = vals.every((v) => typeof v === 'string');
      return { type: vals.map((v) => String(v)).join(' | '), required, values: strings ? vals : null };
    }
    if (fn === 'oneOfType' && arg && ts.isArrayLiteralExpression(arg)) return { type: arg.elements.map((x) => readPropType(x, sf).type).join(' | '), required, values: null };
    if (fn === 'arrayOf' && arg) return { type: `${readPropType(arg, sf).type}[]`, required, values: null };
    if (fn === 'shape' || fn === 'exact' || fn === 'objectOf') return { type: 'object', required, values: null };
    if (fn === 'instanceOf' && arg) return { type: arg.getText(sf), required, values: null };
  }
  return { type: 'unknown', required, values: null };
}

function objectProps(obj, sf) {
  const out = new Map();
  const o = unwrap(obj);
  if (!o || !ts.isObjectLiteralExpression(o)) return out;
  for (const p of o.properties) {
    if (ts.isPropertyAssignment(p)) {
      const k = propName(p.name, sf);
      if (k) out.set(k, p.initializer);
    }
  }
  return out;
}

function firstJsxTag(node) {
  let tag = null;
  const visit = (n) => {
    if (tag) return;
    if (ts.isJsxElement(n)) tag = n.openingElement.tagName.getText();
    else if (ts.isJsxSelfClosingElement(n)) tag = n.tagName.getText();
    else ts.forEachChild(n, visit);
  };
  visit(node);
  return tag;
}

/**
 * @returns {{ name: string, line: number, deprecated: boolean, props: object[], root: string|null, node: ts.Node, types: Map }[]}
 */
export function analyzeReact(sf, file) {
  const types = localTypes(sf);
  const locals = new Map();
  const exported = new Map(); // exported name -> local node
  let defaultExport = null;

  const isExported = (n) => (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export) !== 0;
  const isDefault = (n) => (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Default) !== 0;

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      locals.set(stmt.name.text, stmt);
      if (isExported(stmt)) exported.set(stmt.name.text, stmt);
    } else if (ts.isFunctionDeclaration(stmt) && !stmt.name && isDefault(stmt)) {
      defaultExport = stmt;
    } else if (ts.isClassDeclaration(stmt)) {
      if (stmt.name) {
        locals.set(stmt.name.text, stmt);
        if (isExported(stmt)) exported.set(stmt.name.text, stmt);
      } else if (isDefault(stmt)) defaultExport = stmt;
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        locals.set(d.name.text, d.initializer);
        if (isExported(stmt)) exported.set(d.name.text, d.initializer);
      }
    } else if (ts.isExportDeclaration(stmt) && !stmt.moduleSpecifier && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) {
        const local = (el.propertyName ?? el.name).text;
        exported.set(el.name.text === 'default' ? local : el.name.text, local);
      }
    } else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      defaultExport = stmt.expression;
    }
  }
  for (const [name, v] of exported) if (typeof v === 'string') exported.set(name, locals.get(v) ?? null);
  if (defaultExport) {
    const e = unwrap(defaultExport);
    if (ts.isIdentifier(e)) {
      if (!exported.has(e.text) && locals.has(e.text)) exported.set(e.text, locals.get(e.text));
    } else {
      const base = file.split('/').pop().replace(/\.[^.]+$/, '').replace(/(^|[-_.])(\w)/g, (_, __, c) => c.toUpperCase());
      if (!exported.has(base)) exported.set(base, e);
    }
  }

  // X.propTypes = {...}, X.defaultProps = {...}
  const propTypes = new Map();
  const defaultProps = new Map();
  for (const stmt of sf.statements) {
    if (!ts.isExpressionStatement(stmt) || !ts.isBinaryExpression(stmt.expression)) continue;
    const { left, right, operatorToken } = stmt.expression;
    if (operatorToken.kind !== ts.SyntaxKind.EqualsToken || !ts.isPropertyAccessExpression(left) || !ts.isIdentifier(left.expression)) continue;
    if (left.name.text === 'propTypes') propTypes.set(left.expression.text, right);
    if (left.name.text === 'defaultProps') defaultProps.set(left.expression.text, right);
  }

  const out = [];
  for (const [name, node] of [...exported.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (!node || !isPascal(name)) continue;
    const comp = unwrapComponent(node, locals);
    if (!comp) continue;
    let propsTypeNode = comp.propsType ?? null;
    let binding = null;
    let body = null;
    let classDefaults = null;
    let classPropTypes = null;
    if (comp.fn) {
      body = comp.fn.body;
      if (!body || !containsJsx(body)) continue;
      const p = comp.fn.parameters[0];
      if (p) {
        propsTypeNode = propsTypeNode ?? p.type ?? null;
        if (ts.isObjectBindingPattern(p.name)) binding = p.name;
      }
    } else if (comp.cls) {
      const ext = (comp.cls.heritageClauses ?? []).find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
      const base = ext?.types[0];
      if (!base || !/(^|\.)(Pure)?Component$/.test(base.expression.getText(sf))) continue;
      propsTypeNode = base.typeArguments?.[0] ?? null;
      body = comp.cls;
      for (const m of comp.cls.members) {
        if (ts.isPropertyDeclaration(m) && m.name && propName(m.name, sf) === 'defaultProps' && m.initializer) classDefaults = m.initializer;
        if (ts.isPropertyDeclaration(m) && m.name && propName(m.name, sf) === 'propTypes' && m.initializer) classPropTypes = m.initializer;
      }
    }
    const props = new Map();
    if (propsTypeNode) {
      const { members } = membersOf(propsTypeNode, sf, types);
      for (const m of members) props.set(m.name, { name: m.name, type: m.type, required: m.required, typeNode: m.typeNode, deprecated: m.deprecated });
    }
    const pt = propTypes.get(name) ?? classPropTypes;
    if (pt) {
      for (const [k, v] of objectProps(pt, sf)) {
        const r = readPropType(v, sf);
        const prev = props.get(k) ?? { name: k };
        props.set(k, { ...prev, type: prev.type && prev.type !== 'unknown' ? prev.type : r.type, required: prev.required ?? r.required, values: r.values });
      }
    }
    if (binding) {
      for (const el of binding.elements) {
        if (el.dotDotDotToken) continue;
        const k = el.propertyName ? propName(el.propertyName, sf) : ts.isIdentifier(el.name) ? el.name.text : null;
        if (!k) continue;
        const prev = props.get(k) ?? { name: k, type: 'unknown', required: !el.initializer };
        const def = el.initializer ? literalValue(el.initializer, sf) : undefined;
        props.set(k, { ...prev, default: def, type: prev.type === 'unknown' && def !== undefined ? typeOfLiteral(def) : prev.type, required: el.initializer ? false : prev.required });
      }
    }
    const dp = defaultProps.get(name) ?? classDefaults;
    if (dp) {
      for (const [k, v] of objectProps(dp, sf)) {
        const prev = props.get(k) ?? { name: k, type: 'unknown' };
        const def = literalValue(v, sf);
        props.set(k, { ...prev, default: def, required: false, type: prev.type === 'unknown' ? typeOfLiteral(def) : prev.type });
      }
    }
    const declNode = ts.isVariableDeclaration(node.parent) ? node.parent.parent.parent : node;
    out.push({
      name,
      line: lineOf(sf, declNode),
      deprecated: hasDeprecatedTag(declNode) || (ts.isVariableStatement(declNode) && hasDeprecatedTag(declNode)),
      props: [...props.values()],
      root: body ? firstJsxTag(body) : null,
      node: body ?? node,
      types,
    });
  }
  return out;
}
