const ALLOWED_TAGS = new Set([
  'p', 'br', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'u',
  'code', 'pre', 'blockquote', 'h1', 'h2', 'h3', 'h4',
  'a', 'span', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
]);

function sanitizeHtml(input) {
  if (!input) return '';

  const withoutDangerousBlocks = String(input)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*(script|style|iframe|object|embed|link|meta)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed|link|meta)[^>]*\/?\s*>/gi, '');

  return withoutDangerousBlocks.replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (match, tag, attrs) => {
    const name = tag.toLowerCase();
    if (!ALLOWED_TAGS.has(name)) return '';
    if (match.startsWith('</')) return `</${name}>`;
    if (name === 'br') return '<br>';
    if (name !== 'a') return `<${name}>`;

    const hrefMatch = String(attrs || '').match(/\shref\s*=\s*("([^"]*)"|'([^']*)')/i);
    const href = hrefMatch ? (hrefMatch[2] ?? hrefMatch[3] ?? '') : '';
    if (!/^https?:\/\//i.test(href.trim())) return '<a>';

    const safeHref = href.trim().replace(/"/g, '%22');
    return `<a href="${safeHref}" rel="noopener noreferrer" target="_blank">`;
  });
}

module.exports = { sanitizeHtml };
