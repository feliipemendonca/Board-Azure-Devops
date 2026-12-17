let filters;

export function registerFilters(controller) {
  filters = controller;
}

export function readFilters() {
  if (!filters) return { error: true, values: {} };
  return filters.read();
}

export function setFilterValues(values) {
  filters?.setValues(values);
}

export function fillFilters(meta) {
  filters?.fill(meta);
}
