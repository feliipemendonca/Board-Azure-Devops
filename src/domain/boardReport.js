const { text } = require('../i18n');
const { toDateKey } = require('./dates');
const { daySpan, PENDING_CATEGORIES, RULES } = require('./managementRules');
const { UNASSIGNED_KEY } = require('./workItemMapper');
const { isStandardBoard, standardColumnKey } = require('./boardColumns');

const KNOWN_CARD_FIELDS = new Set([
  'System.Id',
  'System.Title',
  'System.AssignedTo',
  'System.State',
  'System.Tags',
  'System.WorkItemType',
  'Microsoft.VSTS.Common.Priority',
  'System.ChangedDate',
]);

function typeColumns(board, type) {
  return (board.columns || []).filter((column) => Object.hasOwn(column.stateMappings || {}, type));
}

function boardForType(boards, type) {
  return boards.find((board) => typeColumns(board, type).length > 0) || null;
}

function mappingsOf(column) {
  return Object.entries(column.stateMappings || {}).map(([type, state]) => ({ type, state }));
}

function sharedStates(columns) {
  const groups = new Map();
  columns.forEach((column) => {
    mappingsOf(column).forEach((mapping) => {
      const key = `${mapping.type}\0${mapping.state}`;
      if (!groups.has(key)) groups.set(key, { ...mapping, columns: [] });
      groups.get(key).columns.push(column.name);
    });
  });
  return [...groups.values()]
    .filter((group) => group.columns.length > 1)
    .map((group) => ({
      type: group.type,
      state: group.state,
      columns: group.columns,
    }));
}

function itemStale(item, today) {
  if (!item.azureStateCategory) return null;
  if (!PENDING_CATEGORIES.includes(item.azureStateCategory)) return false;
  const key = toDateKey(item.changedDate);
  if (!key) return null;
  return daySpan(key, today) >= RULES.staleDays;
}

function boardValue(item, fieldName) {
  if (!fieldName || !item.boardFields || !Object.hasOwn(item.boardFields, fieldName)) return undefined;
  const value = item.boardFields[fieldName];
  if (value && typeof value === 'object') return value.displayName || value.uniqueName || '';
  return value;
}

function taskCounts(items) {
  const counts = new Map();
  const seen = new Set();
  items.forEach((item) => {
    if (!item || item.type !== 'Task' || item.parentId == null || seen.has(item.id)) return;
    seen.add(item.id);
    counts.set(item.parentId, (counts.get(item.parentId) || 0) + 1);
  });
  return counts;
}

function summarize(item, today, board) {
  const tags = Array.isArray(item.tags) ? item.tags.filter(Boolean) : [];
  const effort = boardValue(item, 'Microsoft.VSTS.Scheduling.Effort');
  const storyPoints = item.storyPoints ?? boardValue(item, 'Microsoft.VSTS.Scheduling.StoryPoints');
  const summary = {
    id: item.id,
    title: item.title,
    type: item.type,
    state: item.state,
    assignee: item.assignee || 'Não atribuído',
    assigneeKey: item.assigneeKey || '',
    priority: item.priority ?? null,
    tags,
    changedDate: item.changedDate || null,
    boardColumn: item.boardColumn || null,
    storyPoints: storyPoints ?? null,
    effort: item.effort ?? (effort === undefined ? null : effort),
    stale: itemStale(item, today),
    url: item.url || '',
  };
  if (board) {
    const lane = boardValue(item, board.rowField);
    const done = boardValue(item, board.doneField);
    if (lane !== undefined) summary.lane = lane == null ? '' : String(lane);
    if (done !== undefined) summary.columnDone = done === true || String(done).toLowerCase() === 'true';
  }
  return summary;
}

function backlogOf(board, configuration) {
  const team = (configuration?.teams || []).find((entry) => entry.name === board.team);
  const match = (team?.backlogs?.values || []).find((backlog) => backlog.name && backlog.name === board.name);
  if (!match) return null;
  return {
    name: match.name,
    type: match.type || '',
    workItemTypes: Array.isArray(match.workItemTypes) ? match.workItemTypes : [],
  };
}

function declaredColumn(item, board) {
  const field = board.columnField;
  if (!field || !item.boardFields || !Object.hasOwn(item.boardFields, field)) return undefined;
  return item.boardFields[field] || '';
}

function placeItem(item, board, columnFieldLoaded) {
  const columns = typeColumns(board, item.type);
  const declared = declaredColumn(item, board);
  if (declared !== undefined) {
    if (declared) {
      const match = columns.find((column) => column.name === declared);
      if (match) return { column: match };
      return { reason: `A coluna "${declared}" não está neste board.` };
    }
    return { reason: text('columnFieldEmpty') };
  }
  if (columnFieldLoaded && item.boardColumn) {
    const match = columns.find((column) => column.name === item.boardColumn);
    if (match) return { column: match };
    return { reason: text('columnNotOnBoard', { column: item.boardColumn }) };
  }

  const byState = columns.filter((column) => column.stateMappings[item.type] === item.state);
  if (byState.length === 1) return { column: byState[0] };
  if (byState.length > 1) {
    return {
      reason: text('stateInManyColumns', { state: item.state, count: byState.length }),
    };
  }
  return { reason: text('stateUnmapped', { state: item.state }) };
}

function percentOf(count, total) {
  if (!total) return null;
  return Math.round((count / total) * 1000) / 10;
}

function metricFromColumns(columns, total, missingExplanation) {
  if (!columns.length) {
    return {
      availability: 'missing_field',
      value: null,
      percent: null,
      columnNames: [],
      explanation: missingExplanation,
    };
  }
  const value = columns.reduce((sum, column) => sum + column.count, 0);
  return {
    availability: 'available',
    value,
    percent: percentOf(value, total),
    columnNames: columns.map((column) => column.name),
    explanation: null,
  };
}

function countMetric(value, total, explanation) {
  return {
    availability: 'available',
    value,
    percent: percentOf(value, total),
    columnNames: [],
    explanation,
  };
}

function boardKpis(columns, items) {
  const total = items.length;
  const inProgress = metricFromColumns(
    columns.filter((column) => column.columnType === 'inProgress'),
    total,
    text('boardNoInProgress'),
  );
  const completed = metricFromColumns(
    columns.filter((column) => column.columnType === 'outgoing'),
    total,
    text('boardNoOutgoing'),
  );
  const blocked = metricFromColumns(
    columns.filter((column) => /bloque/i.test(column.name || '')),
    total,
    text('boardNoBlocked'),
  );
  const review = metricFromColumns(
    columns.filter((column) => /revis/i.test(column.name || '')),
    total,
    text('boardNoReview'),
  );
  const testing = metricFromColumns(
    columns.filter((column) => /teste/i.test(column.name || '')),
    total,
    text('boardNoTesting'),
  );
  const knownStale = items.filter((item) => item.stale !== null);
  const stale = !items.length
    ? countMetric(0, 0, null)
    : knownStale.length
      ? countMetric(knownStale.filter((item) => item.stale).length, total, knownStale.length < items.length
        ? 'Itens sem categoria oficial ou sem data de alteração ficaram de fora.'
        : `Pendentes sem alteração há ${RULES.staleDays} dias ou mais.`)
      : {
        availability: 'missing_field',
        value: null,
        percent: null,
        columnNames: [],
        explanation: 'Não há categoria oficial ou data de alteração para ler a falta de movimentação.',
      };
  const unassigned = countMetric(
    items.filter((item) => item.assigneeKey === UNASSIGNED_KEY).length,
    total,
    null,
  );
  const dates = items.map((item) => item.changedDate).filter(Boolean).sort();
  const busiest = columns.reduce((best, column) => (
    !best || column.count > best.count ? column : best
  ), null);
  const notes = [];
  if (total > 0 && busiest && busiest.count > 0) {
    notes.push(`A maior quantidade está em ${busiest.name}: ${busiest.count} de ${total}.`);
  }
  if (stale.availability === 'available' && stale.value > 0) {
    notes.push(text('boardStaleTasks', { count: stale.value, days: RULES.staleDays }));
  }
  if (blocked.availability === 'available' && blocked.value > 0) {
    notes.push(`${blocked.value} tarefas estão na coluna ${blocked.columnNames.join(', ')}.`);
  }
  if (review.availability === 'available' && review.value > 0) {
    notes.push(`${review.value} tarefas estão em ${review.columnNames.join(', ')}.`);
  }
  if (testing.availability === 'available' && testing.value > 0) {
    notes.push(`${testing.value} tarefas estão em ${testing.columnNames.join(', ')}.`);
  }
  if (completed.availability === 'available' && completed.value > 0) {
    notes.push(`${completed.value} tarefas estão em ${completed.columnNames.join(', ')}.`);
  }
  return {
    total: countMetric(total, total, null),
    inProgress,
    completed,
    blocked,
    review,
    testing,
    unassigned,
    stale,
    lastActivity: dates.at(-1) || null,
    notes,
  };
}

function laneNote(rows) {
  if (rows == null) return text('lanesUnread');
  const named = rows.filter((row) => row.name);
  if (named.length) {
    return text('lanesPresent', { names: named.map((row) => row.name).join(', ') });
  }
  return '';
}

function missingCardFields(cardFields) {
  if (cardFields == null) return text('cardsUnread');
  const missing = [...new Set(cardFields.flatMap((entry) => entry.fields))]
    .filter((field) => !KNOWN_CARD_FIELDS.has(field));
  if (!missing.length) return '';
  return text('cardAsksFields', { fields: missing.join(', ') });
}

function buildBoardReport({ items = [], taskItems = [], boards, columnFieldLoaded = false, now = new Date(), configuration = null } = {}) {
  if (boards == null) {
    return {
      availability: 'missing_field',
      explanation: text('boardsUnread'),
      boards: [],
      outside: [],
    };
  }

  if (!boards.length) {
    return {
      availability: 'no_items',
      explanation: text('noBoardsForTeams'),
      boards: [],
      outside: items.map((item) => summarize(item, toDateKey(now))),
    };
  }

  const today = toDateKey(now);
  const tasksByParent = taskCounts(items.concat(taskItems));
  const placed = new Map(boards.map((board) => [board.id, new Map()]));
  const unplaced = new Map(boards.map((board) => [board.id, []]));
  const outside = [];

  items.forEach((item) => {
    const board = boardForType(boards, item.type);
    if (!board) {
      outside.push(summarize(item, today, null));
      return;
    }
    const result = placeItem(item, board, columnFieldLoaded);
    if (!result.column) {
      unplaced.get(board.id).push({ ...summarize(item, today, board), reason: result.reason });
      return;
    }
    const bucket = placed.get(board.id);
    if (!bucket.has(result.column.name)) bucket.set(result.column.name, []);
    bucket.get(result.column.name).push(summarize(item, today, board));
  });

  return {
    availability: 'available',
    explanation: boards.some((board) => board.columnField)
      ? text('columnDeclaredByBoard')
      : (columnFieldLoaded
        ? text('columnIsBoardColumn')
        : text('boardColumnMissing')),
    boards: boards.map((board) => {
      const columns = (board.columns || []).map((column) => {
        const columnItems = placed.get(board.id).get(column.name) || [];
        columnItems.forEach((entry) => {
          entry.taskCount = tasksByParent.get(entry.id) || 0;
        });
        return {
          id: column.id || column.name,
          name: column.name,
          columnType: column.columnType || '',
          standard: standardColumnKey(column.name),
          mappings: mappingsOf(column),
          itemLimit: Number.isInteger(column.itemLimit) ? column.itemLimit : null,
          isSplit: column.isSplit ?? null,
          description: column.description || '',
          count: columnItems.length,
          percent: null,
          items: columnItems,
        };
      });
      const boardItems = columns.flatMap((column) => column.items);
      columns.forEach((column) => {
        column.percent = percentOf(column.count, boardItems.length);
      });
      const kpis = boardKpis(columns, boardItems);
      const notes = [laneNote(board.rows), missingCardFields(board.cardFields)].filter(Boolean);
      return {
        id: board.id,
        name: board.name,
        team: board.team,
        standard: isStandardBoard(board.columns),
        backlog: backlogOf(board, configuration),
        total: boardItems.length,
        unassigned: kpis.unassigned.value,
        sharedStates: sharedStates(board.columns || []),
        rows: board.rows === undefined ? null : board.rows,
        cardFields: board.cardFields === undefined ? null : board.cardFields,
        columnField: board.columnField || null,
        rowField: board.rowField || null,
        doneField: board.doneField || null,
        allowedMappings: board.allowedMappings || null,
        rules: board.rules === undefined ? null : board.rules,
        rulesStatus: board.rulesStatus ?? null,
        charts: board.charts === undefined ? null : board.charts,
        chartsStatus: board.chartsStatus ?? null,
        notes,
        kpis,
        columns,
        unplaced: unplaced.get(board.id),
      };
    }),
    outside,
  };
}

// Quadro e coluna em que o item aparece, pela mesma regra de buildBoardReport.
// null: nenhum quadro do projeto recebe o tipo do item.
function boardPlacement(item, boards, columnFieldLoaded = false) {
  if (!Array.isArray(boards) || !boards.length) return null;
  const board = boardForType(boards, item.type);
  if (!board) return null;
  const result = placeItem(item, board, columnFieldLoaded);
  return {
    boardId: board.id,
    boardName: board.name,
    column: result.column?.name || null,
    columnType: result.column?.columnType || '',
    standard: result.column ? standardColumnKey(result.column.name) : null,
    standardBoard: isStandardBoard(board.columns),
    reason: result.reason || null,
  };
}

// O projeto tem quadro do time (colunas padrão)? Define o escopo dos indicadores.
function hasTeamBoard(boards) {
  return Array.isArray(boards) && boards.some((board) => isStandardBoard(board.columns));
}

module.exports = { buildBoardReport, boardPlacement, hasTeamBoard };
