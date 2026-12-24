import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attrValue,
  childScope,
  evalExpr,
  eventType,
  interpolateText,
  kebabToCamel,
  makeScope,
  parseHoles,
  resolveDcHref,
  toList,
  toText,
} from './template.mjs';

const scope = makeScope({ user: { name: 'Ada', tags: ['a', 'b'] }, count: 3, on: false, fn: () => 1 }, { title: 'From props' }, { open: true });

test('holes split into literal parts and expressions', () => {
  assert.equal(parseHoles('plain'), null);
  assert.deepEqual(parseHoles('{{ user.name }}'), { parts: [{ e: 'user.name' }], whole: 'user.name' });
  assert.deepEqual(parseHoles(' {{x}} ').whole, 'x');
  const mixed = parseHoles('Hi {{user.name}}, {{count}} new');
  assert.equal(mixed.whole, null);
  assert.equal(mixed.parts.length, 5);
});

test('holes are dotted lookups or literals, never expressions', () => {
  assert.equal(evalExpr('user.name', scope), 'Ada');
  assert.equal(evalExpr('user.tags.1', scope), 'b');
  assert.equal(evalExpr('user.missing.deep', scope), undefined);
  assert.equal(evalExpr('true', scope), true);
  assert.equal(evalExpr('42', scope), 42);
  assert.equal(evalExpr("'x'", scope), 'x');
  assert.equal(evalExpr('count + 1', scope), undefined);
  assert.equal(evalExpr('!on', scope), undefined);
  assert.equal(evalExpr('fn()', scope), undefined);
  assert.equal(evalExpr('title', scope), 'From props', 'falls back to props');
  assert.equal(evalExpr('state.open', scope), true);
});

test('loop scopes shadow outer names and expose $index', () => {
  const inner = childScope(scope, { item: { id: 7 }, $index: 2 });
  assert.equal(evalExpr('item.id', inner), 7);
  assert.equal(evalExpr('$index', inner), 2);
  assert.equal(evalExpr('count', inner), 3);
  const deeper = childScope(inner, { item: 'shadow', $index: 0 });
  assert.equal(evalExpr('item', deeper), 'shadow');
  assert.equal(evalExpr('$index', deeper), 0);
});

test('attributes: a whole hole gives the raw value, mixed text gives a string', () => {
  assert.equal(attrValue('{{fn}}', scope), scope.vals.fn);
  assert.equal(attrValue('{{count}}', scope), 3);
  assert.equal(attrValue('n-{{count}}', scope), 'n-3');
  assert.equal(attrValue('literal', scope), 'literal');
  assert.equal(attrValue('x {{missing}} y', scope), 'x  y');
});

test('text holes show nothing for null, booleans and objects', () => {
  assert.equal(toText(null), '');
  assert.equal(toText(false), '');
  assert.equal(toText({}), '');
  assert.equal(toText(['a', 1]), 'a1');
  assert.equal(toText(0), '0');
  assert.equal(interpolateText(parseHoles('Hello {{user.name}}{{on}}!'), scope), 'Hello Ada!');
});

test('handler names map to DOM events as React does', () => {
  assert.equal(eventType('onClick', 'button'), 'click');
  assert.equal(eventType('onChange', 'input', 'text'), 'input');
  assert.equal(eventType('onChange', 'input', null), 'input');
  assert.equal(eventType('onChange', 'textarea'), 'input');
  assert.equal(eventType('onChange', 'select'), 'change');
  assert.equal(eventType('onChange', 'input', 'checkbox'), 'change');
  assert.equal(eventType('onDoubleClick', 'div'), 'dblclick');
  assert.equal(eventType('onFocus', 'div'), 'focusin');
  assert.equal(eventType('onBlur', 'div'), 'focusout');
  assert.equal(eventType('onKeyDown', 'input'), 'keydown');
  assert.equal(eventType('onClickCapture', 'div'), 'click');
});

test('misc helpers', () => {
  assert.equal(kebabToCamel('open-deal'), 'openDeal');
  assert.deepEqual(toList(3), [0, 1, 2]);
  assert.deepEqual(toList(null), []);
  assert.deepEqual(toList('abc'), []);
  assert.deepEqual(toList(new Set([1, 2])), [1, 2]);
});

test('artboard links rendered by the runtime map onto built pages', () => {
  const pages = { 'Home.dc.html': 'Home.html', 'orders/Detail.dc.html': 'orders-Detail.html' };
  assert.equal(resolveDcHref('orders/Detail.dc.html#x', 'Home.dc.html', pages), 'orders-Detail.html#x');
  assert.equal(resolveDcHref('/Home.dc.html', 'orders/Detail.dc.html', pages), 'Home.html');
  assert.equal(resolveDcHref('Unknown Page.dc.html', 'Home.dc.html', pages), 'Unknown%20Page.html');
  assert.equal(resolveDcHref('../../x.dc.html', 'Home.dc.html', pages), '#');
  assert.equal(resolveDcHref('https://example.com/a.dc.html', 'Home.dc.html', pages), 'https://example.com/a.dc.html');
  assert.equal(resolveDcHref('#top', 'Home.dc.html', pages), '#top');
});
