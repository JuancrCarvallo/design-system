// Storybook stories (CSF 2 and 3): which component they show, the story
// names, and the args each story sets. Parsed statically.

import ts from 'typescript';
import { unwrap, propName, collectScope, createEvaluator, findDefaultExport, getEntry } from '../tokens/static-eval.mjs';

export function isStoryFile(name) {
  return /\.(stories|story)\.[cm]?[jt]sx?$/.test(name);
}

function plainValue(v) {
  if (!v) return undefined;
  if (v.kind === 'string' || v.kind === 'number' || v.kind === 'boolean' || v.kind === 'null') return v.value;
  if (v.kind === 'array') return v.items.map(plainValue);
  if (v.kind === 'object') return Object.fromEntries(v.entries.filter((e) => e.key).map((e) => [e.key, plainValue(e.value)]));
  return undefined;
}

/** Splits an export name into the display name Storybook shows: WithIcon -> With Icon. */
export function storyDisplayName(exportName) {
  return exportName
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim();
}

/**
 * @returns {{ title: string|null, component: string|null, componentImport: string|null, args: object, argOptions: Record<string,string[]>, stories: { exportName: string, name: string, args: object }[] } | null}
 */
export function analyzeStories(sf) {
  const scope = collectScope(sf);
  const evaluate = createEvaluator(sf, { scope });
  let metaNode = findDefaultExport(sf);
  if (!metaNode) return null;
  metaNode = unwrap(metaNode);
  if (ts.isIdentifier(metaNode) && scope.consts.has(metaNode.text)) metaNode = unwrap(scope.consts.get(metaNode.text));
  if (!metaNode || !ts.isObjectLiteralExpression(metaNode)) return null;

  let component = null;
  let title = null;
  const meta = evaluate(metaNode);
  for (const p of metaNode.properties) {
    if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) continue;
    const k = propName(p.name, sf);
    const init = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : p.name;
    if (k === 'component' && ts.isIdentifier(init)) component = init.text;
    if (k === 'title' && ts.isStringLiteralLike(init)) title = init.text;
  }
  const componentImport = component && scope.imports.has(component) ? scope.imports.get(component) : null;
  const metaArgs = plainValue(getEntry(meta, 'args')?.value) ?? {};
  const argOptions = {};
  const argTypes = getEntry(meta, 'argTypes')?.value;
  if (argTypes && argTypes.kind === 'object') {
    for (const e of argTypes.entries) {
      if (!e.key || e.value.kind !== 'object') continue;
      const opts = plainValue(getEntry(e.value, 'options')?.value);
      if (Array.isArray(opts) && opts.every((o) => typeof o === 'string')) argOptions[e.key] = opts;
    }
  }

  const stories = new Map();
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt) && (ts.getCombinedModifierFlags(stmt.declarationList.declarations[0]) & ts.ModifierFlags.Export)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || d.name.text.startsWith('__')) continue;
        const story = { exportName: d.name.text, name: storyDisplayName(d.name.text), args: {} };
        const init = d.initializer ? unwrap(d.initializer) : null;
        if (init && ts.isObjectLiteralExpression(init)) {
          const v = evaluate(init);
          story.args = plainValue(getEntry(v, 'args')?.value) ?? {};
          const n = getEntry(v, 'name') ?? getEntry(v, 'storyName');
          if (n && n.value.kind === 'string') story.name = n.value.value;
        }
        stories.set(story.exportName, story);
      }
    }
    // CSF2: Primary.args = {...}; Primary.storyName = '...'
    if (ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression) && stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const { left, right } = stmt.expression;
      if (ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression) && stories.has(left.expression.text)) {
        const s = stories.get(left.expression.text);
        if (left.name.text === 'args') s.args = plainValue(evaluate(right)) ?? {};
        if (left.name.text === 'storyName' && ts.isStringLiteralLike(unwrap(right))) s.name = unwrap(right).text;
      }
    }
  }
  return { title, component, componentImport, args: metaArgs, argOptions, stories: [...stories.values()] };
}
