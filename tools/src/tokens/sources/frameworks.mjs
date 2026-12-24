// Framework helpers shared by the tokens and components tools: Vue SFC
// blocks, Angular @Component metadata, JSX style attributes and inline style
// attributes in HTML templates. Everything is parsed; nothing is executed.

import ts from 'typescript';
import { parse as parseSfc } from '@vue/compiler-sfc';
import { unwrap, propName, lineOf } from '../static-eval.mjs';
import { lineIndex } from '../walk.mjs';

/** The blocks of a Vue single-file component, with 1-based start lines. */
export function vueBlocks(text, file) {
  let descriptor;
  try {
    ({ descriptor } = parseSfc(text, { filename: file, sourceMap: false, ignoreEmpty: true }));
  } catch {
    return null;
  }
  const block = (b) => (b ? { content: b.content, line: b.loc.start.line, lang: b.lang ?? null, attrs: b.attrs ?? {} } : null);
  return {
    template: block(descriptor.template),
    script: block(descriptor.script),
    scriptSetup: block(descriptor.scriptSetup),
    styles: descriptor.styles.map((s) => ({ ...block(s), scoped: !!s.scoped, module: !!s.module })),
  };
}

function stringsOf(node, sf) {
  node = unwrap(node);
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [{ content: node.text, line: lineOf(sf, node) }];
  if (ts.isTemplateExpression(node)) return [{ content: node.getText(sf).slice(1, -1), line: lineOf(sf, node) }];
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((e) => stringsOf(e, sf));
  return [];
}

/** Angular components of a file: their decorator metadata and class. */
export function angularComponents(sf) {
  const out = [];
  const visit = (node) => {
    if (ts.isClassDeclaration(node)) {
      const decorators = ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : [];
      for (const dec of decorators) {
        const call = dec.expression;
        if (!ts.isCallExpression(call)) continue;
        const callee = unwrap(call.expression);
        const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
        if (name !== 'Component') continue;
        const arg = unwrap(call.arguments[0]);
        const meta = { selector: null, template: null, templateUrl: null, styles: [], styleUrls: [], standalone: null };
        if (arg && ts.isObjectLiteralExpression(arg)) {
          for (const p of arg.properties) {
            if (!ts.isPropertyAssignment(p)) continue;
            const key = propName(p.name, sf);
            const init = unwrap(p.initializer);
            if (key === 'selector' && ts.isStringLiteralLike(init)) meta.selector = init.text;
            else if (key === 'template') meta.template = stringsOf(init, sf)[0] ?? null;
            else if (key === 'templateUrl' && ts.isStringLiteralLike(init)) meta.templateUrl = init.text;
            else if (key === 'styles') meta.styles = stringsOf(init, sf);
            else if ((key === 'styleUrls' || key === 'styleUrl') && init) meta.styleUrls = stringsOf(init, sf).map((s) => s.content);
            else if (key === 'standalone') meta.standalone = init.kind === ts.SyntaxKind.TrueKeyword;
          }
        }
        out.push({ node, name: node.name ? node.name.text : null, line: lineOf(sf, node), meta });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** JSX `style={…}` attributes of a parsed file. */
export function jsxStyleAttributes(sf) {
  const out = [];
  const visit = (node) => {
    if (ts.isJsxAttribute(node) && node.name && node.name.getText(sf) === 'style' && node.initializer) {
      out.push({ line: lineOf(sf, node), text: node.initializer.getText(sf).replace(/\s+/g, ' ').slice(0, 120) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const INLINE_STYLE = /(?<=[\s<])(\[style(?:\.[\w.%-]+)?\]|\[ngStyle\]|v-bind:style|:style|style)\s*=\s*("([^"]*)"|'([^']*)')/g;

/** Inline style attributes in an HTML template (Angular, Vue or plain HTML). */
export function htmlInlineStyles(text, lineOffset = 0) {
  const out = [];
  const at = lineIndex(text);
  INLINE_STYLE.lastIndex = 0;
  let m;
  while ((m = INLINE_STYLE.exec(text))) {
    const body = (m[3] ?? m[4] ?? '').replace(/\s+/g, ' ').trim();
    out.push({ line: at(m.index) + lineOffset, attr: m[1], text: body.slice(0, 120) });
  }
  return out;
}

