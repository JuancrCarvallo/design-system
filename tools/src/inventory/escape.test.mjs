import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodePath, escapeHtml, escapeHtmlInTable, fold, mdText, safeExternalUrl } from './escape.mjs';

test('escapeHtml escapes markup and quotes', () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtmlInTable('a | b\nc'), 'a &#124; b c');
});

test('mdText neutralises Markdown and HTML', () => {
  assert.equal(mdText('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(mdText('a | b'), 'a \\| b');
  assert.equal(mdText('[x](javascript:alert(1))'), '\\[x\\](javascript:alert(1))');
  assert.equal(mdText('`code` *em* _em_ ~~s~~ $x$'), '\\`code\\` \\*em\\* \\_em\\_ \\~\\~s\\~\\~ \\$x\\$');
  assert.equal(mdText('back\\slash'), 'back\\\\slash');
  assert.equal(mdText('# not a heading'), '\\# not a heading');
  assert.equal(mdText('Release #'), 'Release \\#');
  assert.equal(mdText('Issue #12 ##'), 'Issue #12 \\##');
  assert.equal(mdText('#'), '\\#');
  assert.equal(mdText('- not a list'), '\\- not a list');
  assert.equal(mdText('2027. not a list'), '2027\\. not a list');
  assert.equal(mdText('Tom &amp; Jerry & co'), 'Tom &amp;amp; Jerry & co');
  assert.equal(mdText('line\nbreak\r\nand\ttab'), 'line break and tab');
  assert.equal(mdText('Acme — checkout-flow'), 'Acme — checkout-flow');
});

test('safeExternalUrl keeps http(s) only and encodes Markdown syntax', () => {
  assert.equal(safeExternalUrl('https://canvas.example.com/acme#artboard-A'), 'https://canvas.example.com/acme#artboard-A');
  assert.equal(safeExternalUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalUrl(' JavaScript:alert(1)'), null);
  assert.equal(safeExternalUrl('data:text/html,<b>x</b>'), null);
  assert.equal(safeExternalUrl('/relative'), null);
  assert.equal(safeExternalUrl(null), null);
  assert.equal(safeExternalUrl('https://x.example.com/a(b)|c[d]#e f'), 'https://x.example.com/a%28b%29%7Cc%5Bd%5D#e%20f');
});

test('encodePath encodes each segment', () => {
  assert.equal(encodePath('site/checkout/Order summary (v2).html'), 'site/checkout/Order%20summary%20%28v2%29.html');
  assert.equal(encodePath('../guidelines/components/a|b.md'), '../guidelines/components/a%7Cb.md');
});

test('fold lower-cases and strips accents', () => {
  assert.equal(fold('Configuración  Él'), 'configuracion el');
});
