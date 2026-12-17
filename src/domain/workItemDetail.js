const { text } = require('../i18n');

const OFFICIAL_CATEGORIES = new Set(['Proposed', 'InProgress', 'Resolved', 'Completed', 'Removed']);

const KNOWN_EXTRA_LABELS = {
  'Microsoft.VSTS.Scheduling.Effort': 'Esforço',
  'Microsoft.VSTS.Scheduling.StoryPoints': 'Story points',
  'Microsoft.VSTS.Common.Priority': 'Prioridade',
  'Microsoft.VSTS.Common.Severity': 'Severidade',
};

function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

function field(label, value, extras = {}) {
  return hasValue(value) ? { label, value, ...extras } : null;
}

function officialCategory(value) {
  return OFFICIAL_CATEGORIES.has(value) ? value : null;
}

function compact(entries) {
  return entries.filter(Boolean);
}

function scalar(value) {
  if (!hasValue(value)) return null;
  if (typeof value === 'object') {
    const name = value.displayName || value.uniqueName;
    return hasValue(name) ? String(name) : null;
  }
  return String(value);
}

function relationOf(item, inSnapshot) {
  return {
    id: item.id,
    type: item.type || null,
    title: item.title || null,
    state: item.state || null,
    azureStateCategory: officialCategory(item.azureStateCategory),
    inSnapshot,
  };
}

function buildRelations(item, items) {
  const list = Array.isArray(items) ? items : [];
  const parent = item.parentId == null
    ? null
    : list.find((entry) => entry.id === item.parentId) || null;
  const children = list.filter((entry) => entry.parentId === item.id && entry.id !== item.id);
  const links = item.links;
  const linked = (ids) => (Array.isArray(ids) ? ids : []).map((id) => {
    const found = list.find((entry) => entry.id === id);
    return found ? relationOf(found, true) : relationOf({ id }, false);
  });
  return {
    parent: item.parentId == null
      ? null
      : (parent ? relationOf(parent, true) : relationOf({ id: item.parentId }, false)),
    children: children.map((entry) => relationOf(entry, true)),
    related: links ? linked(links.related) : null,
    predecessors: links ? linked(links.predecessors) : null,
    successors: links ? linked(links.successors) : null,
    attachments: Array.isArray(links?.attachments) ? links.attachments : null,
    other: Array.isArray(links?.other) ? links.other : null,
    linksStatus: links?.status || 'not_collected',
    linksMessage: links?.message || null,
  };
}

function kanbanColumn(item, boards) {
  const list = Array.isArray(boards) ? boards : [];
  for (const board of list) {
    const name = board?.columnField;
    if (!name || !item.boardFields || !Object.hasOwn(item.boardFields, name)) continue;
    const value = scalar(item.boardFields[name]);
    if (!value) continue;
    return { board: board.name || '', column: value, field: name };
  }
  return null;
}

function extraFields(item, boards) {
  const hidden = new Set();
  (Array.isArray(boards) ? boards : []).forEach((board) => {
    ['columnField', 'rowField', 'doneField'].forEach((key) => {
      if (board?.[key]) hidden.add(board[key]);
    });
  });
  Object.keys(KNOWN_EXTRA_LABELS).forEach((name) => hidden.add(name));
  const rows = [];
  Object.entries(item.boardFields || {}).forEach(([name, raw]) => {
    if (hidden.has(name)) return;
    const value = scalar(raw);
    if (!value) return;
    rows.push({ name, label: name, value });
  });
  return rows;
}

function buildWorkItemDetail(item, { items = [], boards = [] } = {}) {
  const effort = scalar(item.effort ?? item.boardFields?.['Microsoft.VSTS.Scheduling.Effort']);
  return {
    kanban: kanbanColumn(item, boards),
    relations: buildRelations(item, items),
    extraFields: extraFields(item, boards),
    properties: {
      responsibility: compact([
        field('Responsável', item.assignee),
        field('Criado por', item.createdBy),
        field('Alterado por', item.changedBy),
      ]),
      planning: compact([
        field('Prioridade', item.priority),
        field('Esforço', effort),
        field(text('storyPoints'), item.storyPoints),
        field('Severidade', item.severity),
        field('Área', item.areaPath),
        field('Iteração', item.iterationPath),
        field('Sprint', item.sprint),
      ]),
      dates: compact([
        field('Criado em', item.createdDate),
        field('Última alteração', item.changedDate),
        field('Prazo', item.dueDate),
        field('Data alvo', item.targetDate),
        field('Conclusão', item.closedDate),
      ]),
      classification: compact([
        field('Tipo', item.type),
        field('Estado', item.state, { category: officialCategory(item.azureStateCategory) }),
        field('Motivo', item.reason),
        field('Categoria do processo', item.azureStateCategory),
        field('Revisão', item.rev),
        item.blocked === true ? field('Bloqueio', 'Sim') : null,
      ]),
    },
  };
}

module.exports = { buildWorkItemDetail, buildRelations, kanbanColumn };
