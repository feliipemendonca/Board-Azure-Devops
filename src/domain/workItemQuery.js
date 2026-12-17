const { HttpError } = require('../errors/httpError');
const { text } = require('../i18n');
const { toDateKey, isIsoDate } = require('./dates');
const { toWorkItemDto } = require('./workItemMapper');
const { OFFICIAL_CATEGORIES } = require('./workItemClassification');
const { isStandardBoard, standardColumn, standardColumnKey } = require('./boardColumns');
const { INDICATOR_NAMES, matchesIndicator, signalsFor } = require('./managementRules');
const { DATE_FIELDS, KANBAN_COLUMN_LIMIT } = require('../services/azure/constants');

const SORT_FIELDS = new Set([
  'id',
  'title',
  'type',
  'state',
  'project',
  'assignee',
  'priority',
  'sprint',
  'createdDate',
  'changedDate',
]);

const DATE_FIELD_MAP = {
  'System.ChangedDate': 'changedDate',
  'System.CreatedDate': 'createdDate',
  'Microsoft.VSTS.Common.ClosedDate': 'closedDate',
};

function parsePositiveInt(value, fallback, { min, max, name }) {
  if (value === undefined || value === null || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) {
    throw new HttpError(400, `${name} deve ser um número inteiro positivo.`);
  }

  const number = Number(value);
  if (number < min || number > max) {
    throw new HttpError(400, `${name} deve estar entre ${min} e ${max}.`);
  }

  return number;
}

function optionalText(value, name, maxLength) {
  if (value === undefined || value === null || value === '') return '';
  const text = String(value).trim();
  if (text.length > maxLength) {
    throw new HttpError(400, `${name} deve ter no máximo ${maxLength} caracteres.`);
  }
  return text;
}

function parseWorkItemQuery(query) {
  const format = query.format || 'table';
  if (!['table', 'kanban'].includes(format)) {
    throw new HttpError(400, text('invalidFormat'));
  }

  const dateField = query.dateField || 'System.ChangedDate';
  if (!DATE_FIELD_MAP[dateField]) {
    throw new HttpError(400, text('invalidDateField'));
  }

  const from = optionalText(query.from, 'A data inicial', 10);
  const to = optionalText(query.to, 'A data final', 10);
  if (from && !isIsoDate(from)) {
    throw new HttpError(400, 'A data inicial deve estar no formato AAAA-MM-DD.');
  }
  if (to && !isIsoDate(to)) {
    throw new HttpError(400, 'A data final deve estar no formato AAAA-MM-DD.');
  }
  if (from && to && from > to) {
    throw new HttpError(400, 'A data inicial não pode ser posterior à data final.');
  }

  const indicatorName = optionalText(query.indicator, 'O recorte', 40);
  if (indicatorName && !INDICATOR_NAMES.includes(indicatorName)) {
    throw new HttpError(400, 'O recorte gerencial informado não é permitido.');
  }

  const azureCategory = optionalText(query.azureCategory, 'A categoria', 40);
  if (azureCategory && !OFFICIAL_CATEGORIES.includes(azureCategory)) {
    throw new HttpError(400, 'A categoria oficial informada não é permitida.');
  }

  let priority = '';
  if (query.priority !== undefined && query.priority !== null && query.priority !== '') {
    if (query.priority === 'none') priority = 'none';
    else if (!/^\d+$/.test(String(query.priority))) {
      throw new HttpError(400, 'A prioridade deve ser um número inteiro ou none.');
    } else priority = Number(query.priority);
  }

  const sort = query.sort || 'changedDate';
  if (!SORT_FIELDS.has(sort)) {
    throw new HttpError(400, 'O campo de ordenação informado não é permitido.');
  }

  const order = query.order || 'desc';
  if (!['asc', 'desc'].includes(order)) {
    throw new HttpError(400, 'A direção da ordenação deve ser asc ou desc.');
  }

  return {
    format,
    project: optionalText(query.project, 'O projeto', 200),
    assignee: optionalText(query.assignee, 'O responsável', 300),
    state: optionalText(query.state, 'O status', 200),
    type: optionalText(query.type, 'O tipo', 200),
    dateField,
    dateProperty: DATE_FIELD_MAP[dateField],
    from,
    to,
    q: optionalText(query.q, 'A pesquisa', 200),
    indicator: indicatorName,
    azureCategory,
    priority,
    sort,
    order,
    page: parsePositiveInt(query.page, 1, { min: 1, max: 1000000, name: 'page' }),
    pageSize: parsePositiveInt(query.pageSize, 25, { min: 1, max: 200, name: 'pageSize' }),
  };
}

function matchesText(item, q) {
  if (!q) return true;
  const haystack = [
    item.id,
    item.title,
    item.type,
    item.state,
    item.project,
    item.assignee,
    item.assigneeEmail,
    item.iterationPath,
    item.areaPath,
    ...(item.tags || []),
  ].join(' ').toLocaleLowerCase('pt-BR');

  return haystack.includes(q.toLocaleLowerCase('pt-BR'));
}

function matchesDate(item, parsed) {
  if (!parsed.from && !parsed.to) return true;
  const key = toDateKey(item[parsed.dateProperty]);
  if (!key) return false;
  if (parsed.from && key < parsed.from) return false;
  if (parsed.to && key > parsed.to) return false;
  return true;
}

function matchesPriority(item, priority) {
  if (priority === '' || priority === undefined) return true;
  if (priority === 'none') return item.priority == null;
  return item.priority === priority;
}

function filterWorkItems(items, parsed, context = {}) {
  const today = toDateKey(context.now || new Date());
  return items.filter((item) => {
    if (parsed.project && item.project !== parsed.project && item.projectId !== parsed.project) return false;
    if (parsed.assignee && item.assigneeKey !== parsed.assignee) return false;
    if (parsed.state && item.state !== parsed.state) return false;
    if (item.type === 'Task' && parsed.type !== 'Task' && !parsed.includeTasks) return false;
    if (parsed.type && item.type !== parsed.type) return false;
    if (parsed.azureCategory && item.azureStateCategory !== parsed.azureCategory) return false;
    if (!matchesPriority(item, parsed.priority)) return false;
    if (!matchesDate(item, parsed)) return false;
    if (!matchesText(item, parsed.q)) return false;
    if (parsed.indicator) {
      const signal = signalsFor(item, {
        fieldCoverage: context.fieldCoverage || {},
        today,
        placement: context.placementOf ? context.placementOf(item) : null,
        teamBoard: context.teamBoardOf ? context.teamBoardOf(item) : false,
      });
      if (!matchesIndicator(signal, parsed.indicator)) return false;
    }
    return true;
  });
}

function compareValues(left, right, sort, direction) {
  const leftValue = left[sort];
  const rightValue = right[sort];

  if (leftValue == null && rightValue == null) return 0;
  if (leftValue == null) return 1;
  if (rightValue == null) return -1;

  if (typeof leftValue === 'number' && typeof rightValue === 'number') {
    return (leftValue - rightValue) * direction;
  }

  return String(leftValue).localeCompare(String(rightValue), 'pt-BR', {
    numeric: true,
    sensitivity: 'base',
  }) * direction;
}

function sortWorkItems(items, parsed) {
  const direction = parsed.order === 'asc' ? 1 : -1;
  return [...items].sort((left, right) => {
    const result = compareValues(left, right, parsed.sort, direction);
    if (result !== 0) return result;
    return left.id - right.id;
  });
}

function withBoard(dto, item, placementOf) {
  const placement = placementOf ? placementOf(item) : null;
  return {
    ...dto,
    boardName: placement?.boardName || null,
    boardColumnName: placement?.column || null,
  };
}

function paginateWorkItems(items, parsed, placementOf) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / parsed.pageSize));
  const page = Math.min(parsed.page, totalPages);
  const start = (page - 1) * parsed.pageSize;

  return {
    data: items.slice(start, start + parsed.pageSize).map((item) => withBoard(toWorkItemDto(item), item, placementOf)),
    pagination: {
      page,
      pageSize: parsed.pageSize,
      total,
      totalPages,
    },
  };
}

function queryWorkItems(items, parsed, context = {}) {
  const filtered = sortWorkItems(filterWorkItems(items, parsed, context), parsed);
  const page = paginateWorkItems(filtered, parsed, context.placementOf);

  return {
    ...page,
    totalUnfiltered: items.length,
  };
}

const OUTSIDE_COLUMN = text('outsideHeading');
const TEAM_LEVEL = 'team';

function toKanbanCard(item, placement) {
  return {
    id: item.id,
    title: item.title,
    type: item.type,
    state: item.state,
    azureStateCategory: item.azureStateCategory || null,
    stateCategory: item.stateCategory,
    project: item.project,
    assignee: item.assignee,
    priority: item.priority,
    url: item.url,
    boardName: placement?.boardName || null,
    boardColumn: placement?.column || null,
    outsideReason: placement?.column ? null : (placement?.reason || (placement ? null : text('noBoardForType'))),
  };
}

// Nível do quadro: o quadro do time (padrão Backlog … Concluído) ou o quadro
// de portfólio pelo nome (Epics, Features…), como o Azure DevOps separa.
function levelOf(board) {
  if (isStandardBoard(board?.columns)) return { key: TEAM_LEVEL, label: 'Quadro do time' };
  const name = String(board?.name || '').trim() || 'Quadro';
  return { key: `board:${name}`, label: name };
}

// Identidade da coluna dentro do nível: no quadro do time, a chave do padrão
// (grafias diferentes viram uma coluna); fora dele, o nome real.
function columnIdentity(name) {
  const standard = standardColumnKey(name);
  if (standard) {
    const spec = standardColumn(standard);
    return { id: `standard:${standard}`, name: spec.label, standard, order: spec.order };
  }
  return { id: `name:${name}`, name, standard: null, order: null };
}

// Colunas do nível na ordem do Azure: as do padrão pela ordem do padrão; as
// demais pela posição relativa no quadro (a mais cedo entre os quadros).
function levelColumns(boards) {
  const entries = new Map();
  let seen = 0;
  boards.forEach((board) => {
    const columns = (board?.columns || []).filter((column) => column?.name);
    columns.forEach((column, index) => {
      const identity = columnIdentity(column.name);
      const position = columns.length > 1 ? index / (columns.length - 1) : 0;
      const current = entries.get(identity.id);
      if (!current) {
        seen += 1;
        entries.set(identity.id, {
          ...identity,
          columnType: column.columnType || '',
          position,
          seen,
          names: [column.name],
        });
        return;
      }
      current.position = Math.min(current.position, position);
      if (!current.columnType && column.columnType) current.columnType = column.columnType;
      if (!current.names.includes(column.name)) current.names.push(column.name);
    });
  });
  const rank = (entry) => (entry.order != null ? entry.order : entry.position * 100);
  const allStandard = [...entries.values()].every((entry) => entry.order != null);
  return [...entries.values()].sort((left, right) => (allStandard
    ? left.order - right.order
    : rank(left) - rank(right) || left.seen - right.seen));
}

function orderCards(entries) {
  return [...entries].sort((left, right) => {
    const priority = compareValues(left.item, right.item, 'priority', 1);
    if (priority !== 0) return priority;
    return compareValues(right.item, left.item, 'changedDate', 1);
  });
}

function kanbanColumn(column, entries, limit, outside = false) {
  const ordered = orderCards(entries);
  return {
    id: column.id,
    name: column.name,
    names: column.names || [column.name],
    standard: column.standard || null,
    columnType: column.columnType || '',
    outside,
    total: ordered.length,
    truncated: ordered.length > limit,
    items: ordered.slice(0, limit).map((entry) => toKanbanCard(entry.item, entry.placement)),
  };
}

// Agrupa pelos quadros reais. placementOf(item) devolve a coluna (boardPlacement);
// boards são os quadros dos projetos do recorte. Cada nível (quadro do time,
// Epics, Features…) vira uma aba com as próprias colunas; itens sem coluna
// ficam em "Fora dos quadros", no fim do nível.
function groupKanban(items, { placementOf = () => null, boards = [], limit = KANBAN_COLUMN_LIMIT } = {}) {
  const levels = new Map();
  const levelOfKey = (level) => {
    if (!levels.has(level.key)) levels.set(level.key, { ...level, boards: [], placed: [], outside: [] });
    return levels.get(level.key);
  };
  const levelFor = (board) => levelOfKey(levelOf(board));
  const teamLevel = () => levelOfKey({ key: TEAM_LEVEL, label: 'Quadro do time' });
  boards.forEach((board) => levelFor(board).boards.push(board));
  const boardsById = new Map(boards.map((board) => [board.id, board]));

  items.forEach((item) => {
    const placement = placementOf(item);
    const board = placement ? boardsById.get(placement.boardId) : null;
    // Item sem quadro para o tipo fica fora dos quadros, no quadro do time.
    const level = board ? levelFor(board) : teamLevel();
    if (placement?.column) level.placed.push({ item, placement });
    else level.outside.push({ item, placement });
  });

  const result = [...levels.values()].map((level) => {
    const order = levelColumns(level.boards);
    const groups = new Map(order.map((column) => [column.id, []]));
    level.placed.forEach((entry) => {
      const identity = columnIdentity(entry.placement.column);
      if (!groups.has(identity.id)) {
        order.push({ ...identity, columnType: entry.placement.columnType || '', names: [entry.placement.column] });
        groups.set(identity.id, []);
      }
      groups.get(identity.id).push(entry);
    });
    const columns = order.map((column) => kanbanColumn(column, groups.get(column.id), limit));
    if (level.outside.length) {
      columns.push(kanbanColumn({ id: 'outside', name: OUTSIDE_COLUMN }, level.outside, limit, true));
    }
    return {
      key: level.key,
      label: level.label,
      total: level.placed.length + level.outside.length,
      columns,
    };
  }).sort((left, right) => (left.key === TEAM_LEVEL ? -1 : 0) - (right.key === TEAM_LEVEL ? -1 : 0)
    || left.label.localeCompare(right.label, 'pt-BR', { sensitivity: 'base' }));

  return {
    levels: result,
    total: items.length,
    columnLimit: limit,
  };
}

module.exports = {
  parseWorkItemQuery,
  queryWorkItems,
  filterWorkItems,
  groupKanban,
  DATE_FIELDS,
  SORT_FIELDS,
};
