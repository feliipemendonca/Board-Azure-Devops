const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { sanitizeHtml } = require('../src/domain/sanitizeHtml');

describe('sanitização da descrição', () => {
  test('remove script e mantém o texto permitido', () => {
    const html = sanitizeHtml('<p>Detalhe</p><script>alert(1)</script><strong>ok</strong>');
    assert.match(html, /<p>Detalhe<\/p>/);
    assert.match(html, /<strong>ok<\/strong>/);
    assert.equal(html.includes('script'), false);
    assert.equal(html.includes('alert'), false);
  });

  test('bloqueia javascript e eventos em links', () => {
    const html = sanitizeHtml('<a href="javascript:alert(1)" onclick="evil()">link</a>');
    assert.equal(html.includes('javascript:'), false);
    assert.equal(html.includes('onclick'), false);
    assert.match(html, /link/);
  });

  test('preserva links http', () => {
    const html = sanitizeHtml('<a href="https://dev.azure.com/AzureDevOps">abrir</a>');
    assert.match(html, /href="https:\/\/dev\.azure\.com\/AzureDevOps"/);
    assert.match(html, /rel="noopener noreferrer"/);
  });
});
