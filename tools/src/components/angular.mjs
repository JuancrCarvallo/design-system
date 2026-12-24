// Angular components: @Component metadata, @Input() properties and setters,
// and signal inputs (input(), input.required(), model()).

import ts from 'typescript';
import { angularComponents } from '../tokens/sources/frameworks.mjs';
import { unwrap, propName } from '../tokens/static-eval.mjs';
import { localTypes, typeText, literalValue, typeOfLiteral, hasDeprecatedTag } from './ts-util.mjs';

function decoratorCall(member, name) {
  const decs = ts.canHaveDecorators(member) ? ts.getDecorators(member) ?? [] : [];
  for (const d of decs) {
    const e = d.expression;
    if (ts.isCallExpression(e)) {
      const callee = unwrap(e.expression);
      const n = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
      if (n === name) return e;
    }
  }
  return null;
}

function inputOptions(arg, sf) {
  const out = {};
  const a = unwrap(arg);
  if (!a) return out;
  if (ts.isStringLiteralLike(a)) out.alias = a.text;
  else if (ts.isObjectLiteralExpression(a)) {
    for (const p of a.properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      const k = propName(p.name, sf);
      const v = unwrap(p.initializer);
      if (k === 'alias' && ts.isStringLiteralLike(v)) out.alias = v.text;
      if (k === 'required') out.required = v.kind === ts.SyntaxKind.TrueKeyword;
    }
  }
  return out;
}

/** Signal input call: input<T>(x), input.required<T>(), model<T>(x). */
function signalInput(init) {
  const call = unwrap(init);
  if (!call || !ts.isCallExpression(call)) return null;
  const callee = call.expression;
  let fn = null;
  let required = false;
  if (ts.isIdentifier(callee) && (callee.text === 'input' || callee.text === 'model')) fn = callee.text;
  else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && (callee.expression.text === 'input' || callee.expression.text === 'model') && callee.name.text === 'required') {
    fn = callee.expression.text;
    required = true;
  }
  if (!fn) return null;
  return { fn, required, call };
}

/**
 * @returns {{ name: string, className: string, selector: string|null, line: number, deprecated: boolean, props: object[], meta: object }[]}
 */
export function analyzeAngular(sf) {
  const types = localTypes(sf);
  return angularComponents(sf).map((c) => {
    const props = [];
    for (const m of c.node.members) {
      const memberName = m.name ? propName(m.name, sf) : null;
      if (!memberName) continue;
      const dec = decoratorCall(m, 'Input');
      if (dec && (ts.isPropertyDeclaration(m) || ts.isSetAccessor(m))) {
        const opts = inputOptions(dec.arguments[0], sf);
        let typeNode = null;
        let def;
        if (ts.isPropertyDeclaration(m)) {
          typeNode = m.type ?? null;
          if (m.initializer) def = literalValue(m.initializer, sf);
        } else typeNode = m.parameters[0]?.type ?? null;
        const type = typeNode ? typeText(typeNode, sf, types) : def !== undefined ? typeOfLiteral(def) : 'unknown';
        props.push({ name: opts.alias ?? memberName, type, default: def, required: !!opts.required || (ts.isPropertyDeclaration(m) && !!m.exclamationToken && !m.initializer), typeNode, deprecated: hasDeprecatedTag(m) });
        continue;
      }
      if (ts.isPropertyDeclaration(m) && m.initializer) {
        const sig = signalInput(m.initializer);
        if (!sig) continue;
        const typeNode = sig.call.typeArguments?.[0] ?? null;
        const def = !sig.required && sig.call.arguments[0] ? literalValue(sig.call.arguments[0], sf) : undefined;
        const optsArg = sig.required ? sig.call.arguments[0] : sig.call.arguments[1];
        const opts = inputOptions(optsArg, sf);
        const type = typeNode ? typeText(typeNode, sf, types) : def !== undefined ? typeOfLiteral(def) : 'unknown';
        props.push({ name: opts.alias ?? memberName, type, default: def, required: sig.required, typeNode, deprecated: hasDeprecatedTag(m), model: sig.fn === 'model' });
      }
    }
    const className = c.name ?? 'Anonymous';
    const name = className.replace(/Component$/, '') || className;
    return { name, className, selector: c.meta.selector, line: c.line, deprecated: hasDeprecatedTag(c.node), props, meta: c.meta, types };
  });
}
