const { buildManagement } = require('./managementReport');

function countBy(items, getLabel) {
  const counts = new Map();
  items.forEach((item) => {
    const label = getLabel(item) || 'Não informado';
    counts.set(label, (counts.get(label) || 0) + 1);
  });

  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'pt-BR'));
}

function numeric(metric) {
  return metric?.availability === 'available' ? metric.value : 0;
}

function buildDashboard(projects, workItems, options = {}) {
  const presence = {};
  projects.forEach((project) => {
    presence[project.name] = workItems.filter((item) => item.project === project.name).length;
  });
  const management = buildManagement({
    projects,
    workItems,
    presence,
    fieldCoverage: options.fieldCoverage || {},
    now: options.now,
  });

  return {
    totals: {
      projects: projects.length,
      workItems: workItems.length,
      open: numeric(management.indicators.pending),
      completed: numeric(management.indicators.completed),
      removed: numeric(management.indicators.removed),
      unknown: numeric(management.categories.unknown),
    },
    categories: management.categories,
    pending: management.indicators.pending,
    pendingDefinition: management.rules.pendingDefinition,
    byState: countBy(workItems, (item) => item.state),
    byType: countBy(workItems, (item) => item.type),
    byProject: countBy(workItems, (item) => item.project),
  };
}

module.exports = { buildDashboard };
