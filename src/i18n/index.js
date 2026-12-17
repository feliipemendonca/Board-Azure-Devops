const catalog = require('../../public/i18n/pt-BR.json');

function categoryLabel(category) {
  if (!category) return '';
  return catalog.categories[category] || category;
}

function text(key, vars = {}) {
  const template = catalog.messages[key];
  if (!template) return key;
  return template.replace(/\{(\w+)\}/g, (_, name) => (vars[name] == null ? '' : String(vars[name])));
}

module.exports = { catalog, categoryLabel, text };
