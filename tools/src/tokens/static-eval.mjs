// Static evaluation of JavaScript/TypeScript object literals with the
// TypeScript compiler API. Nothing from a source repo is ever executed: only
// literals, local constants and simple property accesses are followed; the
// rest is returned as "unresolved" with a reason, so it can be reported.

import ts from 'typescript';

export function scriptKindOf(file) {
  if (/\.tsx$/i.test(file)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(file)) return ts.ScriptKind.JSX;
  if (/\.[cm]?ts$/i.test(file)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JSX; // .js files often contain JSX
}

export function parseSource(file, text) {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
}

export function lineOf(sf, node) {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

export function unwrap(node) {
  while (
    node &&
    (ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      (ts.isSatisfiesExpression && ts.isSatisfiesExpression(node)))
  ) {
    node = node.expression;
  }
  return node;
}

export function propName(name, sf) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier?.(name)) return name.text;
  if (ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    const e = unwrap(name.expression);
    if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return e.text;
  }
  return null;
}

/**
 * Collects the top-level `const`/`let`/`var` declarations, imports and
 * requires of a file, so identifiers can be looked up.
 */
export function collectScope(sf) {
  const consts = new Map();
  const imports = new Map();
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) {
          const init = unwrap(d.initializer);
          if (ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'require') {
            const arg = init.arguments[0];
            imports.set(d.name.text, arg && ts.isStringLiteralLike(arg) ? arg.text : '?');
          } else consts.set(d.name.text, d.initializer);
        } else if (ts.isObjectBindingPattern(d.name) && d.initializer) {
          for (const el of d.name.elements) if (ts.isIdentifier(el.name)) imports.set(el.name.text, '(destructured)');
        }
      }
    } else if (ts.isImportDeclaration(stmt) && stmt.importClause) {
      const mod = ts.isStringLiteralLike(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : '?';
      const c = stmt.importClause;
      if (c.name) imports.set(c.name.text, mod);
      if (c.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) imports.set(c.namedBindings.name.text, mod);
        else for (const el of c.namedBindings.elements) imports.set(el.name.text, mod);
      }
    }
  }
  return { consts, imports };
}

const U = (reason, node, sf) => ({ kind: 'unresolved', reason, text: node ? node.getText(sf).slice(0, 80) : '', node });

/**
 * Evaluates an expression. Returns one of:
 *   { kind: 'string'|'number'|'boolean'|'null', value }
 *   { kind: 'object', entries: [{ key, value, node }] }
 *   { kind: 'array', items: [value] }
 *   { kind: 'themeRef', key }          (Tailwind theme('…') calls)
 *   { kind: 'unresolved', reason, text }
 */
export function createEvaluator(sf, { scope = collectScope(sf), themeFns = new Set() } = {}) {
  const stack = new Set();

  function evaluate(node, fns = themeFns) {
    node = unwrap(node);
    if (!node) return U('missing value', null, sf);
    if (ts.isStringLiteralLike(node)) return { kind: 'string', value: node.text, node };
    if (ts.isNumericLiteral(node)) return { kind: 'number', value: Number(node.text), node };
    if (node.kind === ts.SyntaxKind.TrueKeyword) return { kind: 'boolean', value: true, node };
    if (node.kind === ts.SyntaxKind.FalseKeyword) return { kind: 'boolean', value: false, node };
    if (node.kind === ts.SyntaxKind.NullKeyword) return { kind: 'null', value: null, node };
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
      const v = evaluate(node.operand, fns);
      return v.kind === 'number' ? { kind: 'number', value: -v.value, node } : U('not a literal', node, sf);
    }
    if (ts.isTemplateExpression(node)) {
      let s = node.head.text;
      for (const span of node.templateSpans) {
        const v = evaluate(span.expression, fns);
        if (v.kind !== 'string' && v.kind !== 'number') return U('template with a computed part', node, sf);
        s += String(v.value) + span.literal.text;
      }
      return { kind: 'string', value: s, node };
    }
    if (ts.isObjectLiteralExpression(node)) {
      const entries = [];
      for (const p of node.properties) {
        if (ts.isPropertyAssignment(p)) {
          const key = propName(p.name, sf);
          if (key === null) entries.push({ key: null, value: U('computed key', p, sf), node: p });
          else entries.push({ key, value: evaluate(p.initializer, fns), node: p });
        } else if (ts.isShorthandPropertyAssignment(p)) {
          entries.push({ key: p.name.text, value: evaluate(p.name, fns), node: p });
        } else if (ts.isSpreadAssignment(p)) {
          const v = evaluate(p.expression, fns);
          if (v.kind === 'object') entries.push(...v.entries);
          else entries.push({ key: null, value: U(`spread of ${p.expression.getText(sf).slice(0, 60)}`, p, sf), node: p });
        }
        // methods and accessors are not token values
      }
      return { kind: 'object', entries, node };
    }
    if (ts.isArrayLiteralExpression(node)) {
      const items = [];
      for (const el of node.elements) {
        if (ts.isSpreadElement(el)) {
          const v = evaluate(el.expression, fns);
          if (v.kind === 'array') items.push(...v.items);
          else return U('array spread', node, sf);
        } else items.push(evaluate(el, fns));
      }
      return { kind: 'array', items, node };
    }
    if (ts.isIdentifier(node)) {
      const name = node.text;
      if (name === 'undefined') return { kind: 'null', value: null, node };
      if (scope.consts.has(name)) {
        if (stack.has(name)) return U('circular constant', node, sf);
        stack.add(name);
        try {
          const v = evaluate(scope.consts.get(name), fns);
          return v.kind === 'unresolved' ? v : { ...v, node, via: name };
        } finally {
          stack.delete(name);
        }
      }
      if (scope.imports.has(name)) return U(`imported from ${scope.imports.get(name)}`, node, sf);
      return U(`unknown identifier ${name}`, node, sf);
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const obj = evaluate(node.expression, fns);
      let key;
      if (ts.isPropertyAccessExpression(node)) key = node.name.text;
      else {
        const k = evaluate(node.argumentExpression, fns);
        if (k.kind !== 'string' && k.kind !== 'number') return U('computed property', node, sf);
        key = String(k.value);
      }
      if (obj.kind === 'object') {
        for (let i = obj.entries.length - 1; i >= 0; i--) if (obj.entries[i].key === key) return obj.entries[i].value;
        return U(`no property ${key}`, node, sf);
      }
      if (obj.kind === 'array' && /^\d+$/.test(key)) return obj.items[Number(key)] ?? U('index out of range', node, sf);
      return U(obj.kind === 'unresolved' ? obj.reason : 'not an object', node, sf);
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      if (ts.isIdentifier(callee) && fns.has(callee.text) && node.arguments.length >= 1) {
        const a = evaluate(node.arguments[0], fns);
        if (a.kind === 'string') return { kind: 'themeRef', key: a.value, node };
      }
      return U(`call to ${callee.getText(sf).slice(0, 40)}`, node, sf);
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      // Tailwind lets theme values be functions of ({ theme }). Follow the
      // returned object, turning theme('…') calls into references.
      const inner = new Set(fns);
      const p = node.parameters[0];
      if (p) {
        if (ts.isObjectBindingPattern(p.name)) {
          for (const el of p.name.elements) {
            const prop = el.propertyName ? propName(el.propertyName, sf) : ts.isIdentifier(el.name) ? el.name.text : null;
            if (prop === 'theme' && ts.isIdentifier(el.name)) inner.add(el.name.text);
          }
        } else if (ts.isIdentifier(p.name)) inner.add(p.name.text);
      }
      let body = node.body;
      if (ts.isBlock(body)) {
        const ret = body.statements.find((s) => ts.isReturnStatement(s));
        if (!ret || !ret.expression) return U('function without a returned object', node, sf);
        body = ret.expression;
      }
      return evaluate(body, inner);
    }
    return U('not a literal', node, sf);
  }

  return evaluate;
}

/** Finds `module.exports = …` or `export default …` and returns its expression. */
export function findDefaultExport(sf) {
  for (const stmt of sf.statements) {
    if (ts.isExportAssignment(stmt)) return stmt.expression;
    if (ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression) && stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = stmt.expression.left;
      if (left.getText(sf) === 'module.exports' || left.getText(sf) === 'exports.default') return stmt.expression.right;
    }
  }
  return null;
}

export function getEntry(obj, key) {
  if (!obj || obj.kind !== 'object') return null;
  for (let i = obj.entries.length - 1; i >= 0; i--) if (obj.entries[i].key === key) return obj.entries[i];
  return null;
}
