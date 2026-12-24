// TypeScript helpers for reading component props without running code.

import ts from 'typescript';
import { unwrap, propName } from '../tokens/static-eval.mjs';

/** Interfaces and type aliases declared at the top level of a file. */
export function localTypes(sf) {
  const map = new Map();
  ts.forEachChild(sf, (n) => {
    if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) map.set(n.name.text, n);
  });
  return map;
}

const squash = (s) => s.replace(/\s+/g, ' ').replace(/;\s*}/g, ' }').trim();

function literalText(t) {
  if (ts.isLiteralTypeNode(t)) {
    const l = t.literal;
    if (ts.isStringLiteral(l) || ts.isNoSubstitutionTemplateLiteral(l)) return l.text;
    if (ts.isNumericLiteral(l)) return l.text;
    if (l.kind === ts.SyntaxKind.TrueKeyword) return 'true';
    if (l.kind === ts.SyntaxKind.FalseKeyword) return 'false';
    if (l.kind === ts.SyntaxKind.NullKeyword) return 'null';
  }
  return null;
}

/** Expands a local type alias reference once (union aliases such as ButtonVariant). */
export function expandAlias(typeNode, types, depth = 0) {
  if (!typeNode || depth > 5) return typeNode;
  if (ts.isParenthesizedTypeNode(typeNode)) return expandAlias(typeNode.type, types, depth + 1);
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) && !typeNode.typeArguments) {
    const decl = types.get(typeNode.typeName.text);
    if (decl && ts.isTypeAliasDeclaration(decl) && !decl.typeParameters) {
      const inner = decl.type;
      if (ts.isUnionTypeNode(inner) || ts.isLiteralTypeNode(inner) || ts.isTypeReferenceNode(inner) || ts.isParenthesizedTypeNode(inner)) return expandAlias(inner, types, depth + 1);
    }
  }
  return typeNode;
}

/** Readable type text: string-literal unions lose their quotes ("a | b"). */
export function typeText(typeNode, sf, types) {
  if (!typeNode) return 'unknown';
  const t = expandAlias(typeNode, types);
  if (ts.isUnionTypeNode(t)) {
    return t.types
      .map((m) => {
        const e = expandAlias(m, types);
        if (ts.isUnionTypeNode(e)) return typeText(e, sf, types);
        return literalText(e) ?? squash(e.getText(sf));
      })
      .join(' | ');
  }
  const lit = literalText(t);
  if (lit !== null) return lit;
  return squash(t.getText(sf));
}

/** String values of a string-literal union type, or null. */
export function unionValues(typeNode, types) {
  if (!typeNode) return null;
  const t = expandAlias(typeNode, types);
  const members = ts.isUnionTypeNode(t) ? t.types.flatMap((m) => {
    const e = expandAlias(m, types);
    return ts.isUnionTypeNode(e) ? e.types : [e];
  }) : [t];
  const out = [];
  for (const m of members) {
    if (m.kind === ts.SyntaxKind.UndefinedKeyword || m.kind === ts.SyntaxKind.NullKeyword) continue;
    if (ts.isLiteralTypeNode(m) && m.literal.kind === ts.SyntaxKind.NullKeyword) continue;
    if (ts.isLiteralTypeNode(m) && (ts.isStringLiteral(m.literal) || ts.isNoSubstitutionTemplateLiteral(m.literal))) out.push(m.literal.text);
    else return null;
  }
  return out.length >= 1 ? out : null;
}

export function isBooleanType(typeNode, types) {
  if (!typeNode) return false;
  const t = expandAlias(typeNode, types);
  if (t.kind === ts.SyntaxKind.BooleanKeyword) return true;
  if (ts.isUnionTypeNode(t)) return t.types.every((m) => m.kind === ts.SyntaxKind.BooleanKeyword || m.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isLiteralTypeNode(m) && [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(m.literal.kind)));
  return false;
}

/** A default value written in code, as a JSON-friendly value, or undefined. */
export function literalValue(expr, sf) {
  const e = unwrap(expr);
  if (!e) return undefined;
  if (ts.isStringLiteralLike(e)) return e.text;
  if (ts.isNumericLiteral(e)) return Number(e.text);
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) return -Number(e.operand.text);
  if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (e.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isIdentifier(e) && e.text === 'undefined') return undefined;
  return squash(e.getText(sf)).slice(0, 60);
}

/** Type text guessed from a default literal when no annotation exists. */
export function typeOfLiteral(v) {
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'string') return 'string';
  return 'unknown';
}

/** Members of an interface, type literal or intersection of local types. */
export function membersOf(typeNode, sf, types, seen = new Set()) {
  const out = [];
  const external = [];
  const add = (members) => {
    for (const m of members) {
      if (!(ts.isPropertySignature(m) || ts.isMethodSignature(m))) continue;
      const name = propName(m.name, sf);
      if (!name) continue;
      const type = ts.isMethodSignature(m) ? 'function' : typeText(m.type, sf, types);
      out.push({ name, type, required: !m.questionToken, typeNode: ts.isPropertySignature(m) ? m.type : null, deprecated: hasDeprecatedTag(m) });
    }
  };
  const visit = (t) => {
    if (!t) return;
    t = ts.isParenthesizedTypeNode(t) ? t.type : t;
    if (ts.isTypeLiteralNode(t)) return add(t.members);
    if (ts.isIntersectionTypeNode(t)) return t.types.forEach(visit);
    if (ts.isTypeReferenceNode(t)) {
      const name = ts.isIdentifier(t.typeName) ? t.typeName.text : t.typeName.getText(sf);
      visitNamed(name, t.typeArguments ? squash(t.getText(sf)) : name);
    }
  };
  const visitNamed = (name, text) => {
    const decl = types.get(name);
    if (!decl || seen.has(name)) {
      external.push(text);
      return;
    }
    seen.add(name);
    if (ts.isInterfaceDeclaration(decl)) {
      for (const h of decl.heritageClauses ?? []) {
        for (const ty of h.types) {
          const n = ty.expression.getText(sf);
          if (ts.isIdentifier(ty.expression) && !ty.typeArguments) visitNamed(n, n);
          else external.push(squash(ty.getText(sf)));
        }
      }
      add(decl.members);
    } else visit(decl.type);
  };
  visit(typeNode);
  // later declarations win, keep the first position
  const byName = new Map();
  for (const m of out) byName.set(m.name, { ...(byName.get(m.name) ?? {}), ...m });
  return { members: [...byName.values()], external };
}

export function hasDeprecatedTag(node) {
  return ts.getJSDocTags(node).some((t) => t.tagName.text === 'deprecated');
}

export function isPascal(name) {
  return /^[A-Z][A-Za-z0-9]*$/.test(name ?? '');
}

export function containsJsx(node) {
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) {
      found = true;
      return;
    }
    if (ts.isCallExpression(n) && /(^|\.)createElement$/.test(n.expression.getText())) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}
