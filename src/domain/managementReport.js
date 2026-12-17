const { STANDARD_COLUMNS, standardColumn, standardColumnKey } = require('./boardColumns');
const { text } = require('../i18n');
const { toDateKey } = require('./dates');
const { UNASSIGNED_KEY } = require('./workItemMapper');
const { boardPlacement, buildBoardReport, hasTeamBoard } = require('./boardReport');
const { buildOverviewCharts } = require('./overviewCharts');
const { buildNarratives, interpretProject } = require('./managementNarrative');
const {
  CATEGORY_ORDER,
  PENDING_CATEGORIES,
  RULES,
  coverageFor,
  crossesThreshold,
  daySpan,
  indicator,
  percentOf,
  signalsFor,
} = require('./managementRules');

function counted(scopeState, value, total, explanation) {
  if (scopeState === 'no_items') {
    return indicator('no_items', null, { explanation: explanation || 'Sem itens no recorte.' });
  }
  return indicator('available', value, {
    percent: percentOf(value, total),
    explanation: explanation || null,
  });
}

function attentionRow(entry, label, date) {
  return {
    id: entry.item.id,
    project: entry.item.project,
    title: entry.item.title,
    type: entry.item.type,
    assignee: entry.item.assignee,
    state: entry.item.state,
    azureStateCategory: entry.signal.category,
    relevantDate: date,
    relevantDateLabel: label,
    daysSinceUpdate: entry.signal.age,
    url: entry.item.url,
  };
}

function coverageAvailability(projects, presence, fieldCoverage, loaded) {
  const named = projects.filter((project) => (presence[project.name] || 0) > 0);
  if (!named.length) return { availability: 'no_items', missing: [] };
  const missing = named
    .filter((project) => !loaded(coverageFor(fieldCoverage, project.name)))
    .map((project) => project.name);
  if (missing.length === named.length) return { availability: 'missing_field', missing };
  return { availability: 'available', missing };
}

function scheduleStatus(entries, fieldCoverage) {
  const projects = [...new Set(entries.map((entry) => entry.item.project))];
  if (!projects.length) return { availability: 'no_items', missing: [] };
  const missing = projects.filter((name) => {
    const coverage = coverageFor(fieldCoverage, name);
    return !coverage.dueDate && !coverage.targetDate;
  });
  if (missing.length === projects.length) return { availability: 'missing_field', missing };
  // O campo existe no processo, mas nenhum pendente tem data: atraso não é zero.
  const pending = entries.filter((entry) => entry.signal?.pending);
  if (pending.length && !pending.some((entry) => entry.signal.scheduleDate)) {
    return { availability: 'insufficient', missing };
  }
  return { availability: 'available', missing };
}

// O projeto lê bloqueio quando algum quadro dele tem a coluna Bloqueado.
function hasBlockedColumn(boards) {
  return Array.isArray(boards) && boards.some((board) => (board.columns || [])
    .some((column) => standardColumnKey(column?.name) === 'blocked'));
}

function blockedStatus(projectNames, boards) {
  const projects = [...new Set(projectNames)];
  if (!projects.length) return { availability: 'no_items', missing: [] };
  const missing = projects.filter((name) => !hasBlockedColumn(boards?.[name]));
  if (missing.length === projects.length) return { availability: 'missing_field', missing };
  return { availability: 'available', missing };
}

function closedStatus(entries, fieldCoverage) {
  const projects = [...new Set(entries.map((entry) => entry.item.project))];
  if (!projects.length) return { availability: 'no_items', missing: [] };
  const missing = projects.filter((name) => !coverageFor(fieldCoverage, name).closedDate);
  if (missing.length === projects.length) return { availability: 'missing_field', missing };
  return { availability: 'available', missing };
}

function listFor(entries, predicate, label, dateOf) {
  return entries.filter(predicate).map((entry) => attentionRow(entry, label, dateOf(entry)));
}

function projectSituation(metrics) {
  if (metrics.empty) {
    return { situation: 'empty', situationReasons: ['Sem itens no projeto.'] };
  }

  const reasons = [];
  const { attention } = RULES;
  if (crossesThreshold(metrics.unassignedCount, metrics.pendingCount, attention.unassigned)) {
    reasons.push(`${metrics.unassignedCount} pendentes sem responsável.`);
  }
  if (crossesThreshold(metrics.staleCount, metrics.pendingCount, attention.stale)) {
    reasons.push(`${metrics.staleCount} pendentes sem movimentação há ${RULES.staleDays} dias ou mais.`);
  }
  if (crossesThreshold(metrics.bugCount, metrics.pendingCount, attention.bugs)) {
    reasons.push(`${metrics.bugCount} bugs pendentes.`);
  }
  if (metrics.blockedAvailability === 'available'
    && crossesThreshold(metrics.blockedCount, metrics.pendingCount, attention.blocked)) {
    reasons.push(`${metrics.blockedCount} pendente(s) com bloqueio informado.`);
  }

  if (metrics.overdueAvailability === 'available' && metrics.overdueCount >= RULES.critical.overdueMin) {
    return {
      situation: 'critical',
      situationReasons: [`${metrics.overdueCount} pendente(s) com prazo vencido.`, ...reasons],
    };
  }
  if (reasons.length) return { situation: 'attention', situationReasons: reasons };
  return { situation: 'normal', situationReasons: [] };
}

function monthPoints(entries, dateOf) {
  const counts = new Map();
  entries.forEach((entry) => {
    const key = dateOf(entry);
    if (!key) return;
    const label = key.slice(0, 7);
    counts.set(label, (counts.get(label) || 0) + 1);
  });
  return [...counts.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([label, count]) => ({ label, count }));
}

function series(availability, points, explanation) {
  const value = availability === 'available'
    ? points.reduce((sum, point) => sum + point.count, 0)
    : null;
  return { availability, value, explanation, points: availability === 'available' ? points : [] };
}

function buildEvolution(entries, fieldCoverage, scopeState) {
  const createdPoints = monthPoints(entries, (entry) => toDateKey(entry.item.createdDate));
  const closed = closedStatus(entries, fieldCoverage);
  const completed = entries.filter((entry) => entry.signal.category === 'Completed');
  const withClosedDate = completed.filter((entry) => toDateKey(entry.item.closedDate));
  const excluded = completed.length - withClosedDate.length;

  let completedSeries;
  if (scopeState === 'no_items') {
    completedSeries = series('no_items', [], 'Sem itens no recorte.');
  } else if (closed.availability === 'missing_field') {
    completedSeries = series(
      'missing_field',
      [],
      text('closedDateMissingSeries'),
    );
  } else {
    completedSeries = series(
      'available',
      monthPoints(withClosedDate, (entry) => toDateKey(entry.item.closedDate)),
      excluded
        ? text('closedDateLeftOutSeries', { count: excluded })
        : null,
    );
  }

  let average;
  if (scopeState === 'no_items' || closed.availability === 'missing_field') {
    average = indicator(scopeState === 'no_items' ? 'no_items' : 'missing_field', null, {
      explanation: scopeState === 'no_items'
        ? 'Sem itens no recorte.'
        : text('closedDateMissingAverage'),
    });
  } else if (!withClosedDate.length) {
    average = indicator('insufficient', null, {
      explanation: text('noItemWithClosedDate'),
    });
  } else {
    const totalDays = withClosedDate.reduce((sum, entry) => {
      const created = toDateKey(entry.item.createdDate);
      const closedDate = toDateKey(entry.item.closedDate);
      if (!created || !closedDate) return sum;
      return sum + daySpan(created, closedDate);
    }, 0);
    const usable = withClosedDate.filter((entry) => toDateKey(entry.item.createdDate) && toDateKey(entry.item.closedDate));
    average = indicator('available', usable.length ? Math.round(totalDays / usable.length) : 0, {
      explanation: excluded ? text('closedDateLeftOutAverage', { count: excluded }) : null,
    });
  }

  return {
    createdByMonth: scopeState === 'no_items'
      ? series('no_items', [], 'Sem itens no recorte.')
      : series('available', createdPoints, null),
    completedByMonth: completedSeries,
    backlogOverTime: indicator('insufficient', null, {
      explanation: 'A sincronização não guarda o histórico do estoque de pendências.',
    }),
    bugsCreatedByMonth: scopeState === 'no_items'
      ? series('no_items', [], 'Sem itens no recorte.')
      : series(
        'available',
        monthPoints(entries.filter((entry) => entry.item.type === 'Bug'), (entry) => toDateKey(entry.item.createdDate)),
        'Bugs criados no recorte. O estoque de bugs ao longo do tempo não é calculado.',
      ),
    byState: scopeState === 'no_items' ? series('no_items', [], 'Sem itens no recorte.') : distribution(entries, (entry) => entry.item.state),
    byType: scopeState === 'no_items' ? series('no_items', [], 'Sem itens no recorte.') : distribution(entries, (entry) => entry.item.type),
    byProject: scopeState === 'no_items' ? series('no_items', [], 'Sem itens no recorte.') : distribution(entries, (entry) => entry.item.project),
    averageCompletionDays: average,
    timeInState: indicator('insufficient', null, {
      explanation: 'Não há histórico de revisões. O número da revisão atual não mede tempo em cada estado.',
    }),
  };
}

function closedInRange(rows, fieldCoverage, period, scopeState) {
  if (scopeState === 'no_items') {
    return indicator('no_items', null, { explanation: 'Sem itens no recorte.' });
  }
  const projects = [...new Set(rows.map((entry) => entry.item.project))];
  const missing = projects.filter((name) => !coverageFor(fieldCoverage, name).closedDate);
  const completedRows = rows.filter((entry) => entry.signal.category === 'Completed');
  const hasPeriod = Boolean(period?.from || period?.to);
  if (!hasPeriod) {
    return indicator('available', completedRows.length, {
      explanation: 'Concluídas no recorte. Não é conclusão dentro de um período.',
    });
  }
  if (!projects.length) return indicator('no_items', null, { explanation: 'Sem itens no recorte.' });
  if (missing.length === projects.length) {
    return indicator('missing_field', null, {
      explanation: text('closedDateMissingPeriod'),
    });
  }
  const count = completedRows.filter((entry) => {
    if (missing.includes(entry.item.project)) return false;
    const key = toDateKey(entry.item.closedDate);
    if (!key) return false;
    if (period.from && key < period.from) return false;
    if (period.to && key > period.to) return false;
    return true;
  }).length;
  const partial = missing.length ? text('closedDatePartial', { projects: missing.join(', ') }) : '';
  return indicator('available', count, {
    explanation: text('completedInPeriod', { partial }),
  });
}

// Totais das colunas dos quadros. Colunas do padrão (Backlog … Concluído) somam
// pela chave, mesmo com grafias diferentes entre projetos; as demais, pelo nome.
function boardColumnTotals(projects) {
  const totals = new Map();
  projects.forEach((project) => {
    (project.boards?.boards || []).forEach((board) => {
      (board.columns || []).forEach((column) => {
        if (!column?.name) return;
        const key = column.standard ? `standard:${column.standard}` : `name:${column.name}`;
        const spec = column.standard ? standardColumn(column.standard) : null;
        const current = totals.get(key) || {
          name: spec ? spec.label : column.name,
          standard: column.standard || null,
          count: 0,
          columnType: column.columnType || '',
          names: [],
        };
        current.count += Number(column.count) || 0;
        if (!current.columnType && column.columnType) current.columnType = column.columnType;
        if (!current.names.includes(column.name)) current.names.push(column.name);
        totals.set(key, current);
      });
    });
  });
  const rank = (entry) => (entry.standard ? standardColumn(entry.standard).order : STANDARD_COLUMNS.length);
  return [...totals.values()].sort((left, right) => rank(left) - rank(right)
    || left.name.localeCompare(right.name, 'pt-BR', { sensitivity: 'base' }));
}

function outsideIndicator(projectRows) {
  const active = projectRows.filter((project) => !project.empty);
  if (!active.length) return indicator('no_items', null, { explanation: 'Sem itens no recorte.' });
  if (active.every((project) => project.boards?.availability === 'missing_field')) {
    return indicator('missing_field', null, {
      explanation: text('boardsUnreadShort'),
    });
  }
  const value = active.reduce((sum, project) => sum + (project.boards?.outside?.length || 0), 0);
  return indicator('available', value, {
    explanation: value
      ? text('outsideActivities')
      : text('noneOutside'),
  });
}

function distribution(entries, labelOf) {
  const counts = new Map();
  entries.forEach((entry) => {
    const label = labelOf(entry) || 'Não informado';
    counts.set(label, (counts.get(label) || 0) + 1);
  });
  const points = [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'pt-BR'));
  return series('available', points, null);
}

function personOverdue(rows, fieldCoverage, today) {
  if (!rows.length) return indicator('no_items', null, { explanation: 'Sem itens no recorte.' });
  const projects = [...new Set(rows.map((entry) => entry.item.project))];
  const missing = projects.filter((name) => !coverageFor(fieldCoverage, name).dueDate);
  if (missing.length === projects.length) {
    return indicator('missing_field', null, {
      explanation: 'A data de prazo não veio para os projetos desta pessoa.',
    });
  }
  const pendingRows = rows.filter((entry) => entry.signal.pending);
  if (pendingRows.length && !pendingRows.some((entry) => entry.item.dueDate || entry.item.targetDate)) {
    return indicator('insufficient', null, { explanation: text('scheduleEmpty') });
  }
  const count = rows.filter((entry) => {
    if (!entry.signal.pending) return false;
    if (missing.includes(entry.item.project)) return false;
    const key = toDateKey(entry.item.dueDate);
    return Boolean(key) && key < today;
  }).length;
  return indicator('available', count, {
    percent: percentOf(count, pendingRows.length),
    explanation: missing.length ? `Sem campo de prazo em: ${missing.join(', ')}.` : null,
  });
}

function countIssues(rows, completionRows) {
  const seen = new Set();
  let count = 0;
  rows.concat(completionRows).forEach((entry) => {
    if (entry.item.type !== 'Issue') return;
    const id = entry.item.id;
    if (id != null) {
      if (seen.has(id)) return;
      seen.add(id);
    }
    count += 1;
  });
  return count;
}

function summarizePerson(group, fieldCoverage, period, completionRows, today) {
  const pendingRows = group.rows.filter((entry) => entry.signal.pending);
  const completedCount = group.rows.filter((entry) => entry.signal.category === 'Completed').length;
  const projectShares = distribution(group.rows, (entry) => entry.item.project).points;
  const source = completionRows.length ? completionRows : group.rows;
  return {
    key: group.key,
    name: group.name,
    unassigned: group.key === UNASSIGNED_KEY,
    total: group.rows.length,
    pending: pendingRows.length,
    stale: group.rows.filter((entry) => entry.signal.stale).length,
    categories: categoryCounts(group.rows),
    overdue: personOverdue(group.rows, fieldCoverage, today),
    completed: indicator('available', completedCount, {
      explanation: 'Concluídas no recorte. Não é o progresso de uma pessoa.',
    }),
    completedInPeriod: closedInRange(
      source,
      fieldCoverage,
      period,
      source.length ? 'ready' : 'no_items',
    ),
    issues: countIssues(group.rows, completionRows),
    projects: projectShares.length,
    projectShares,
    byType: distribution(group.rows, (entry) => entry.item.type),
    byState: distribution(group.rows, (entry) => entry.item.state),
  };
}

// Task conta pela categoria do estado. Os demais itens seguem o quadro do time
// (signalsFor); fora dele (Epics, Features) não entram na pessoa.
function personEntry(item, today, signalOf) {
  if (item.type !== 'Task') {
    const signal = signalOf(item).signal;
    return signal.counted
      ? { item, signal: { category: signal.category, pending: signal.pending, stale: signal.stale } }
      : null;
  }
  const category = CATEGORY_ORDER.includes(item.azureStateCategory) ? item.azureStateCategory : null;
  const pending = PENDING_CATEGORIES.includes(category);
  const changedKey = toDateKey(item.changedDate);
  const age = changedKey ? daySpan(changedKey, today) : null;
  return {
    item,
    signal: {
      category,
      pending,
      stale: pending && age !== null && age >= RULES.staleDays,
    },
  };
}

function assigneeKeyOf(entry) {
  return entry.item.assigneeKey || UNASSIGNED_KEY;
}

function completedOnPeriod(entry, period) {
  if (!(period?.from || period?.to)) return false;
  if (entry.signal.category !== 'Completed') return false;
  const key = toDateKey(entry.item.closedDate);
  if (!key) return false;
  if (period.from && key < period.from) return false;
  if (period.to && key > period.to) return false;
  return true;
}

function buildAssignees(entries, fieldCoverage, period, completionEntries, today, rosterMembers = []) {
  const groups = new Map();
  const completions = new Map();

  entries.forEach((entry) => {
    const key = assigneeKeyOf(entry);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        name: entry.item.assignee || 'Não atribuído',
        rows: [],
      });
    }
    groups.get(key).rows.push(entry);
  });

  completionEntries.forEach((entry) => {
    const key = assigneeKeyOf(entry);
    if (!completions.has(key)) completions.set(key, []);
    completions.get(key).push(entry);
  });

  completions.forEach((rows, key) => {
    if (groups.has(key)) return;
    if (!rows.some((entry) => completedOnPeriod(entry, period))) return;
    const sample = rows.find((entry) => completedOnPeriod(entry, period));
    groups.set(key, {
      key,
      name: sample.item.assignee || 'Não atribuído',
      rows: [],
    });
  });

  const known = new Set([...groups.keys()].map((key) => key.toLocaleLowerCase('pt-BR')));
  rosterMembers.forEach((member) => {
    const key = String(member?.key || '').trim();
    const id = key.toLocaleLowerCase('pt-BR');
    if (!id || id === UNASSIGNED_KEY || known.has(id)) return;
    known.add(id);
    groups.set(key, {
      key,
      name: member.name || key,
      rows: [],
    });
  });

  return [...groups.values()]
    .map((group) => summarizePerson(
      group,
      fieldCoverage,
      period,
      completions.get(group.key) || [],
      today,
    ))
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR', { sensitivity: 'base' }));
}

function metricPair(scopeState, count, pendingCount, availability, missingExplanation, zeroExplanation) {
  if (scopeState === 'no_items') return indicator('no_items', null, { explanation: 'Sem itens no recorte.' });
  if (availability === 'missing_field') return indicator('missing_field', null, { explanation: missingExplanation });
  if (availability === 'insufficient') return indicator('insufficient', null, { explanation: text('scheduleEmpty') });
  return indicator('available', count, {
    percent: percentOf(count, pendingCount),
    explanation: zeroExplanation || null,
  });
}

function categoryCounts(entries) {
  return Object.fromEntries(CATEGORY_ORDER.map((category) => [
    category,
    entries.filter((entry) => entry.signal.category === category).length,
  ]));
}

function projectAssignees(entries) {
  const groups = new Map();
  entries.forEach((entry) => {
    const key = entry.item.assigneeKey || UNASSIGNED_KEY;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        name: entry.item.assignee || 'Não atribuído',
        rows: [],
      });
    }
    groups.get(key).rows.push(entry);
  });

  return [...groups.values()]
    .map((group) => {
      const categories = categoryCounts(group.rows);
      return {
        key: group.key,
        name: group.name,
        unassigned: group.key === UNASSIGNED_KEY,
        total: group.rows.length,
        pending: categories.Proposed + categories.InProgress + categories.Resolved,
        categories,
      };
    })
    .sort((left, right) => right.pending - left.pending
      || left.name.localeCompare(right.name, 'pt-BR', { sensitivity: 'base' }));
}

function projectBoards(project, items, fieldCoverage, boardConfig, configuration, taskItems) {
  return buildBoardReport({
    items,
    taskItems,
    boards: boardConfig,
    columnFieldLoaded: Boolean(fieldCoverage?.[project.name]?.boardColumn),
    configuration,
  });
}

function wipAlerts(boardReport) {
  if (!boardReport || boardReport.availability !== 'available') return [];
  const alerts = [];
  (boardReport.boards || []).forEach((board) => {
    (board.columns || []).forEach((column) => {
      if (Number.isInteger(column.itemLimit) && column.itemLimit > 0 && column.count > column.itemLimit) {
        alerts.push({
          boardId: board.id,
          boardName: board.name,
          column: column.name,
          count: column.count,
          limit: column.itemLimit,
          overflow: column.count - column.itemLimit,
        });
      }
    });
  });
  return alerts;
}

function completionOf(entries) {
  if (!entries.length) return indicator('no_items', null, { explanation: 'Sem itens no projeto.' });
  const unknown = entries.filter((entry) => !entry.item.azureStateCategory).length;
  if (unknown) {
    return indicator('insufficient', null, {
      explanation: unknown === 1
        ? '1 item não tem categoria oficial. O percentual não foi calculado.'
        : `${unknown} itens não têm categoria oficial. O percentual não foi calculado.`,
    });
  }
  const removed = entries.filter((entry) => entry.item.azureStateCategory === 'Removed').length;
  const completed = entries.filter((entry) => entry.item.azureStateCategory === 'Completed').length;
  const valid = entries.length - removed;
  if (!valid) {
    return indicator('insufficient', null, { explanation: 'Só há itens removidos. O percentual não se aplica.' });
  }
  return indicator('available', Math.round((completed / valid) * 1000) / 10, {
    explanation: RULES.completionRatioNote,
  });
}

function processCategories(configuration, counts) {
  const found = new Set(CATEGORY_ORDER.filter((category) => counts[category] > 0));
  const types = configuration?.workItemTypes;
  if (types?.status === 'available' && Array.isArray(types.values)) {
    types.values.forEach((type) => {
      (type.states || []).forEach((state) => {
        if (CATEGORY_ORDER.includes(state.category)) found.add(state.category);
      });
    });
  }
  return CATEGORY_ORDER.filter((category) => found.has(category));
}

function buildProject(project, entries, fieldCoverage, presence, organizationPending, boardConfig, configuration, taskItems) {
  const teamCount = Array.isArray(configuration?.teams) ? configuration.teams.length : null;
  const boardCount = Array.isArray(boardConfig) ? boardConfig.length : null;
  const snapshotCount = presence[project.name] || 0;
  const projectEntries = entries.filter((entry) => entry.item.project === project.name);
  const indicatorItemsProject = projectEntries.filter((entry) => entry.signal.counted);
  if (!snapshotCount) {
    const emptyMetric = indicator('no_items', null, { explanation: 'Sem itens no projeto.' });
    const emptyBoards = projectBoards(project, [], fieldCoverage, boardConfig, configuration, taskItems);
    return {
      name: project.name,
      empty: true,
      situation: 'empty',
      situationReasons: ['Sem itens no projeto.'],
      concentration: false,
      total: emptyMetric,
      pending: emptyMetric,
      completed: emptyMetric,
      removed: emptyMetric,
      overdue: emptyMetric,
      stale: emptyMetric,
      unassigned: emptyMetric,
      bugs: emptyMetric,
      blocked: emptyMetric,
      upcoming: emptyMetric,
      completionRatio: emptyMetric,
      teamCount,
      boardCount,
      wipAlerts: wipAlerts(emptyBoards),
      lastActivity: null,
      recent: false,
      categories: Object.fromEntries(CATEGORY_ORDER.map((category) => [category, 0])),
      processCategories: processCategories(configuration, Object.fromEntries(CATEGORY_ORDER.map((category) => [category, 0]))),
      assigneeCount: 0,
      types: series('no_items', [], 'Sem itens no projeto.'),
      interpretation: ['Sem itens no projeto.'],
      assignees: [],
      boards: emptyBoards,
    };
  }

  const pendingCount = projectEntries.filter((entry) => entry.signal.pending).length;
  const counts = {
    unassignedCount: projectEntries.filter((entry) => entry.signal.unassigned).length,
    staleCount: projectEntries.filter((entry) => entry.signal.stale).length,
    bugCount: projectEntries.filter((entry) => entry.signal.bug).length,
    blockedCount: projectEntries.filter((entry) => entry.signal.blocked).length,
    overdueCount: projectEntries.filter((entry) => entry.signal.overdue).length,
    pendingCount,
  };
  const schedule = scheduleStatus(projectEntries, fieldCoverage);
  const blockedAvailability = hasBlockedColumn(boardConfig) ? 'available' : 'missing_field';
  const scheduleAvailability = projectEntries.length ? schedule.availability : coverageFor(fieldCoverage, project.name).dueDate || coverageFor(fieldCoverage, project.name).targetDate ? 'available' : 'missing_field';
  const situation = projectSituation({
    empty: false,
    ...counts,
    overdueAvailability: scheduleAvailability,
    blockedAvailability,
  });
  const completedCount = indicatorItemsProject.filter((entry) => !entry.signal.pending && entry.signal.category === 'Completed').length;
  const last = projectEntries
    .map((entry) => entry.item.changedDate)
    .filter(Boolean)
    .sort()
    .at(-1) || null;
  const concentration = pendingCount >= RULES.concentration.minPending
    && organizationPending > 0
    && (pendingCount / organizationPending) * 100 >= RULES.concentration.minPercent;

  const categories = Object.fromEntries(CATEGORY_ORDER.map((category) => [
    category,
    indicatorItemsProject.filter((entry) => entry.signal.category === category).length,
  ]));
  const assignees = projectAssignees(projectEntries);
  const stale = counted('available', counts.staleCount, pendingCount, `Sem alteração há ${RULES.staleDays} dias ou mais, entre pendentes.`);
  const unassigned = counted('available', counts.unassignedCount, pendingCount, null);
  const overdue = metricPair('available', counts.overdueCount, pendingCount, scheduleAvailability, text('scheduleMissingProject'), null);
  const boardView = projectBoards(
    project,
    projectEntries.map((entry) => entry.item),
    fieldCoverage,
    boardConfig,
    configuration,
    taskItems,
  );
  const projectView = {
    empty: false,
    stale,
    unassigned,
    overdue,
    situationReasons: situation.situationReasons,
  };

  return {
    name: project.name,
    empty: false,
    ...situation,
    concentration,
    total: indicator('available', projectEntries.length, { explanation: null }),
    pending: counted('available', pendingCount, indicatorItemsProject.length, RULES.pendingDefinition),
    completed: counted('available', completedCount, projectEntries.length, null),
    removed: counted('available', categories.Removed, projectEntries.length, text('removedOutsideBoth')),
    overdue,
    stale,
    unassigned,
    bugs: counted('available', counts.bugCount, pendingCount, text('bugOnly')),
    blocked: metricPair('available', counts.blockedCount, pendingCount, blockedAvailability, text('blockedMissing'), null),
    upcoming: metricPair('available', projectEntries.filter((entry) => entry.signal.upcoming).length, pendingCount, scheduleAvailability, text('scheduleMissingProject'), null),
    completionRatio: completionOf(indicatorItemsProject),
    teamCount,
    boardCount,
    wipAlerts: wipAlerts(boardView),
    lastActivity: last,
    recent: Boolean(last && projectEntries.some((entry) => entry.signal.age !== null && entry.signal.age <= RULES.recentActivityDays)),
    categories,
    processCategories: processCategories(configuration, categories),
    assigneeCount: assignees.filter((person) => !person.unassigned).length,
    types: distribution(projectEntries, (entry) => entry.item.type),
    interpretation: interpretProject(projectView),
    assignees,
    boards: boardView,
  };
}

function uniqueItems(workItems) {
  const seen = new Set();
  return workItems.filter((item) => {
    if (item?.id == null) return true;
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function buildManagement({
  projects,
  workItems,
  presence = {},
  fieldCoverage = {},
  now = new Date(),
  organizationPending = null,
  boards = {},
  configurations = {},
  period = {},
  taskItems = [],
  completionItems,
  personItems,
  personCompletions,
  rosterMembers = [],
}) {
  const today = toDateKey(now);
  const placementOf = (item) => boardPlacement(
    item,
    Array.isArray(boards?.[item.project]) ? boards[item.project] : [],
    Boolean(fieldCoverage?.[item.project]?.boardColumn),
  );
  const signalOf = (item) => ({
    item,
    signal: signalsFor(item, {
      fieldCoverage,
      today,
      placement: placementOf(item),
      teamBoard: hasTeamBoard(boards?.[item.project]),
    }),
  });
  const entries = uniqueItems(workItems).map(signalOf);
  const hasSnapshotItems = projects.some((project) => (presence[project.name] || 0) > 0) || workItems.length > 0;
  const scopeState = hasSnapshotItems ? 'ready' : 'no_items';
  const indicatorItems = entries.filter((entry) => entry.signal.counted);
  const pendingEntries = indicatorItems.filter((entry) => entry.signal.pending);
  const pendingCount = pendingEntries.length;
  const orgPending = organizationPending == null ? pendingCount : organizationPending;
  const schedule = indicatorItems.length
    ? scheduleStatus(indicatorItems, fieldCoverage)
    : coverageAvailability(
      projects,
      presence,
      fieldCoverage,
      (coverage) => coverage.dueDate || coverage.targetDate,
    );
  const blocked = indicatorItems.length
    ? blockedStatus(indicatorItems.map((entry) => entry.item.project), boards)
    : blockedStatus(projects.map((project) => project.name), boards);

  const categories = {};
  CATEGORY_ORDER.forEach((category) => {
    const value = indicatorItems.filter((entry) => entry.signal.category === category).length;
    categories[category] = counted(scopeState, value, indicatorItems.length, null);
  });
  categories.unknown = counted(
    scopeState,
    indicatorItems.filter((entry) => !entry.signal.category).length,
    indicatorItems.length,
    'Sem uma das cinco categorias oficiais. Não entram em pendentes nem em concluídos.',
  );

  const projectRows = projects
    .map((project) => buildProject(
      project,
      entries,
      fieldCoverage,
      presence,
      orgPending,
      Object.hasOwn(boards, project.name) ? boards[project.name] : null,
      configurations[project.name],
      taskItems,
    ))
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR', { sensitivity: 'base' }));

  const scheduleExplanation = text('scheduleMissing');
  const partialSchedule = schedule.missing.length && schedule.availability === 'available'
    ? `Sem campo de prazo em: ${schedule.missing.join(', ')}.`
    : null;
  const closed = indicatorItems.length
    ? closedStatus(indicatorItems, fieldCoverage)
    : coverageAvailability(projects, presence, fieldCoverage, (coverage) => coverage.closedDate);
  const completedWithDate = closed.availability === 'available'
    ? indicatorItems.filter((entry) => entry.signal.category === 'Completed' && entry.item.closedDate).length
    : null;
  const outside = outsideIndicator(projectRows);
  const periodApplied = Boolean(period.from || period.to);

  const result = {
    referenceDate: today,
    rules: RULES,
    categories,
    indicators: {
      projects: projects.length
        ? indicator('available', projects.length, { explanation: null })
        : indicator('no_items', null, { explanation: 'Nenhum projeto no recorte.' }),
      recentProjects: scopeState === 'no_items'
        ? indicator('no_items', null, { explanation: 'Sem itens no recorte.' })
        : indicator('available', projectRows.filter((project) => project.recent).length, {
          explanation: `Projetos com alteração nos últimos ${RULES.recentActivityDays} dias.`,
        }),
      workItems: counted(scopeState, entries.length, entries.length, null),
      pending: counted(scopeState, pendingCount, indicatorItems.length, RULES.pendingDefinition),
      completed: counted(scopeState, indicatorItems.filter((entry) => entry.signal.category === 'Completed').length, indicatorItems.length, null),
      removed: counted(scopeState, indicatorItems.filter((entry) => entry.signal.category === 'Removed').length, indicatorItems.length, text('removedOutsidePending')),
      overdue: metricPair(scopeState, indicatorItems.filter((entry) => entry.signal.overdue).length, pendingCount, schedule.availability, scheduleExplanation, partialSchedule),
      stale: counted(scopeState, indicatorItems.filter((entry) => entry.signal.stale).length, pendingCount, `Pendentes sem alteração há ${RULES.staleDays} dias ou mais.`),
      bugs: counted(scopeState, indicatorItems.filter((entry) => entry.signal.bug).length, pendingCount, text('bugOnlyAccount')),
      unassigned: counted(scopeState, indicatorItems.filter((entry) => entry.signal.unassigned).length, pendingCount, null),
      upcoming: metricPair(scopeState, indicatorItems.filter((entry) => entry.signal.upcoming).length, pendingCount, schedule.availability, scheduleExplanation, `Prazo entre hoje e ${RULES.upcomingDays} dias.`),
      blocked: metricPair(
        scopeState,
        indicatorItems.filter((entry) => entry.signal.blocked).length,
        pendingCount,
        blocked.availability,
        text('blockedMissingItem'),
        null,
      ),
      completionRatio: scopeState === 'no_items'
        ? indicator('no_items', null, { explanation: 'Sem itens no recorte.' })
        : indicator('available', indicatorItems.length
          ? Math.round((indicatorItems.filter((entry) => entry.signal.category === 'Completed').length / indicatorItems.length) * 1000) / 10
          : 0, { explanation: RULES.completionRatioNote }),
      completedInPeriod: closedInRange(indicatorItems, fieldCoverage, period, scopeState),
    },
    projects: projectRows,
    boardColumns: boardColumnTotals(projectRows),
    attention: {
      overdue: {
        availability: scopeState === 'no_items' ? 'no_items' : schedule.availability,
        explanation: schedule.availability === 'missing_field' ? scheduleExplanation : partialSchedule,
        items: schedule.availability === 'available' ? listFor(indicatorItems, (entry) => entry.signal.overdue, 'Prazo', (entry) => entry.signal.scheduleDate) : [],
      },
      stale: {
        availability: scopeState === 'no_items' ? 'no_items' : 'available',
        explanation: `Pendentes sem alteração há ${RULES.staleDays} dias ou mais.`,
        items: listFor(indicatorItems, (entry) => entry.signal.stale, 'Última alteração', (entry) => entry.signal.changedKey),
      },
      upcoming: {
        availability: scopeState === 'no_items' ? 'no_items' : schedule.availability,
        explanation: schedule.availability === 'missing_field' ? scheduleExplanation : `Até ${RULES.upcomingDays} dias.`,
        items: schedule.availability === 'available' ? listFor(indicatorItems, (entry) => entry.signal.upcoming, 'Prazo', (entry) => entry.signal.scheduleDate) : [],
      },
      bugs: {
        availability: scopeState === 'no_items' ? 'no_items' : 'available',
        explanation: text('bugOnlyShort'),
        items: listFor(indicatorItems, (entry) => entry.signal.bug, 'Última alteração', (entry) => entry.signal.changedKey),
      },
      blocked: {
        availability: scopeState === 'no_items' ? 'no_items' : blocked.availability,
        explanation: blocked.availability === 'missing_field'
          ? text('blockedMissingShort')
          : null,
        items: blocked.availability === 'available'
          ? listFor(indicatorItems, (entry) => entry.signal.blocked, 'Última alteração', (entry) => entry.signal.changedKey)
          : [],
      },
      unassigned: {
        availability: scopeState === 'no_items' ? 'no_items' : 'available',
        explanation: null,
        items: listFor(indicatorItems, (entry) => entry.signal.unassigned, 'Última alteração', (entry) => entry.signal.changedKey),
      },
      concentration: {
        availability: scopeState === 'no_items' ? 'no_items' : 'available',
        explanation: `Pelo menos ${RULES.concentration.minPending} pendentes e ${RULES.concentration.minPercent}% dos pendentes do recorte. Não altera a situação para Crítico.`,
        items: projectRows
          .filter((project) => project.concentration)
          .map((project) => ({
            name: project.name,
            pending: project.pending.value,
            percent: orgPending ? Math.round((project.pending.value / orgPending) * 1000) / 10 : null,
          })),
      },
    },
    evolution: buildEvolution(indicatorItems, fieldCoverage, scopeState),
    overviewCharts: buildOverviewCharts({
      placementOf,
      boards,
      workItems: uniqueItems(workItems),
      projects: projectRows.map((project) => ({
        name: project.name,
        pending: project.pending,
      })),
      configurations,
      fieldCoverage,
    }),
    assignees: buildAssignees(
      uniqueItems(Array.isArray(personItems) ? personItems : workItems)
        .map((item) => personEntry(item, today, signalOf)).filter(Boolean),
      fieldCoverage,
      period,
      uniqueItems(Array.isArray(personCompletions)
        ? personCompletions
        : (Array.isArray(completionItems) ? completionItems : (Array.isArray(personItems) ? personItems : workItems)))
        .map((item) => personEntry(item, today, signalOf)).filter(Boolean),
      today,
      rosterMembers,
    ),
    outside,
    periodApplied,
    narratives: [],
  };

  result.narratives = buildNarratives({
    indicators: result.indicators,
    attention: result.attention,
    outside,
    closedAvailability: closed.availability,
    completedWithDate,
    hasItems: scopeState !== 'no_items',
  });
  return result;
}

module.exports = { buildManagement };
