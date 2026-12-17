import catalog from '/i18n/pt-BR.json' with { type: 'json' };

export function categoryLabel(category) {
  if (!category) return '';
  return catalog.categories[category] || category;
}

export function t(key, vars = {}) {
  const template = catalog.messages[key];
  if (!template) return key;
  return template.replace(/\{(\w+)\}/g, (_, name) => (vars[name] == null ? '' : String(vars[name])));
}
