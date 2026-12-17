const assert = require('node:assert/strict');
const { after, describe, test } = require('node:test');
const { buildManagement } = require('../src/domain/managementReport');
const { getManagement } = require('../src/services/catalog/catalogService');
const store = require('../src/store/memoryStore');

const NOW = '2026-12-10T15:00:00Z';

function item(overrides) {
  return {
    id: overrides.id,
    title: overrides.title || `Item ${overrides.id}`,
    type: overrides.type || 'Issue',
    state: overrides.state || 'New',
    azureStateCategory: Object.hasOwn(overrides, 'azureStateCategory')
      ? overrides.azureStateCategory
      : 'Proposed',
    project: overrides.project || 'Alpha',
    assignee: overrides.assignee || 'Ana Lima',
    assigneeKey: overrides.assigneeKey || 'ana@example.com',
    createdDate: overrides.createdDate || '2026-11-01T15:00:00Z',
    changedDate: overrides.changedDate || '2026-12-09T15:00:00Z',
    dueDate: overrides.dueDate ?? null,
    targetDate: overrides.targetDate ?? null,
    closedDate: overrides.closedDate ?? null,
    blocked: overrides.blocked ?? false,
    boardColumn: overrides.boardColumn ?? null,
    parentId: overrides.parentId ?? null,
    url: `https://dev.azure.com/AzureDevOps/${overrides.project || 'Alpha'}/_workitems/edit/${overrides.id}`,
  };
}

function coverage(flags = {}) {
  return {
    dueDate: flags.dueDate !== false,
    targetDate: flags.targetDate !== false,
    closedDate: flags.closedDate !== false,
    blocked: flags.blocked !== false,
  };
}

function report(workItems, options = {}) {
  const projects = options.projects || [{ name: 'Alpha' }, { name: 'Beta' }];
  const presence = options.presence || Object.fromEntries(projects.map((project) => [project.name, 1]));
  return buildManagement({
    projects,
    workItems,
    presence,
    fieldCoverage: options.fieldCoverage || {
      Alpha: coverage(),
      Beta: coverage(),
      Gamma: coverage(),
    },
    now: options.now || NOW,
    organizationPending: options.organizationPending,
    boards: options.boards || {},
    configurations: options.configurations || {},
    period: options.period || {},
    taskItems: options.taskItems || [],
    completionItems: options.completionItems,
    personItems: options.personItems,
    personCompletions: options.personCompletions,
    rosterMembers: options.rosterMembers,
  });
}

after(() => {
  store.resetMemoryStore();
});

describe('regras do painel gerencial', () => {
  test('task não entra em não iniciadas nem em pendentes e as colunas dos quadros somam o recorte', () => {
    const columns = [
      { name: 'Backlog', columnType: 'incoming', stateMappings: { Issue: 'To Do' } },
      { name: 'Em Execução', columnType: 'inProgress', stateMappings: { Issue: 'Doing' } },
      { name: 'Concluído', columnType: 'outgoing', stateMappings: { Issue: 'Done' } },
    ];
    const board = (id) => ({
      id,
      name: 'Issues',
      team: 'Time',
      columnField: 'System.BoardColumn',
      columns,
    });
    const result = report([
      item({ id: 1, type: 'Issue', state: 'To Do', boardColumn: 'Backlog', azureStateCategory: 'Proposed' }),
      item({ id: 2, type: 'Issue', state: 'Doing', boardColumn: 'Em Execução', azureStateCategory: 'InProgress' }),
      item({ id: 3, type: 'Task', state: 'To Do', azureStateCategory: 'Proposed', parentId: 1 }),
      item({ id: 4, type: 'Issue', project: 'Beta', state: 'To Do', boardColumn: 'Backlog', azureStateCategory: 'Proposed' }),
    ], {
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      presence: { Alpha: 3, Beta: 1 },
      fieldCoverage: {
        Alpha: { ...coverage(), boardColumn: true },
        Beta: { ...coverage(), boardColumn: true },
      },
      boards: { Alpha: [board('issues-a')], Beta: [board('issues-b')] },
    });

    assert.equal(result.categories.Proposed.value, 2);
    assert.equal(result.indicators.pending.value, 3);
    assert.equal(result.projects.find((project) => project.name === 'Alpha').pending.value, 2);
    assert.equal(result.boardColumns.find((column) => column.name === 'Backlog').count, 2);
    assert.equal(result.boardColumns.find((column) => column.name === 'Em Execução').count, 1);
    assert.equal(result.boardColumns.find((column) => column.name === 'Concluído').count, 0);
    const backlog = result.projects.find((project) => project.name === 'Alpha').boards.boards[0].columns
      .find((column) => column.name === 'Backlog');
    assert.equal(backlog.items.find((entry) => entry.id === 1).taskCount, 1);
  });

  test('separa as cinco categorias oficiais e soma pendentes só com Proposed, InProgress e Resolved', () => {
    const result = report([
      item({ id: 1, state: 'Done', azureStateCategory: 'Proposed' }),
      item({ id: 2, state: 'Doing', azureStateCategory: 'InProgress' }),
      item({ id: 3, state: 'Resolved', azureStateCategory: 'Resolved' }),
      item({ id: 4, state: 'Done', azureStateCategory: 'Completed', closedDate: '2026-12-08T15:00:00Z' }),
      item({ id: 5, state: 'Removed', azureStateCategory: 'Removed' }),
      item({ id: 6, state: 'Closed', azureStateCategory: null }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 6 } });

    assert.equal(result.categories.Proposed.value, 1);
    assert.equal(result.categories.InProgress.value, 1);
    assert.equal(result.categories.Resolved.value, 1);
    assert.equal(result.categories.Completed.value, 1);
    assert.equal(result.categories.Removed.value, 1);
    assert.equal(result.categories.unknown.value, 1);
    assert.equal(result.indicators.pending.value, 3);
    assert.equal(result.indicators.pending.availability, 'available');
    assert.match(result.indicators.pending.explanation, /não iniciadas/);
    assert.match(result.indicators.pending.explanation, /em andamento/);
    assert.match(result.indicators.pending.explanation, /aguardando conclusão/);
    assert.equal(result.indicators.completed.value, 1);
    assert.equal(result.indicators.removed.value, 1);
    assert.equal(result.projects[0].categories.Proposed, 1);
  });

  test('um único item sem responsável ou sem movimentação não marca Atenção', () => {
    const result = report([
      item({ id: 1, assigneeKey: '__unassigned__', assignee: 'Não atribuído', changedDate: '2026-10-01T15:00:00Z' }),
      item({ id: 2 }),
      item({ id: 3 }),
      item({ id: 4 }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 4 }, organizationPending: 4 });

    assert.equal(result.indicators.unassigned.value, 1);
    assert.equal(result.indicators.unassigned.percent, 25);
    assert.equal(result.indicators.stale.value, 1);
    assert.equal(result.projects[0].situation, 'normal');
    assert.equal(result.projects[0].concentration, false);
  });

  test('Atenção exige quantidade e proporção nos itens sem responsável', () => {
    const items = [
      item({ id: 1, assigneeKey: '__unassigned__', assignee: 'Não atribuído' }),
      item({ id: 2, assigneeKey: '__unassigned__', assignee: 'Não atribuído' }),
      item({ id: 3, assigneeKey: '__unassigned__', assignee: 'Não atribuído' }),
      item({ id: 4 }),
      item({ id: 5 }),
      item({ id: 6 }),
      item({ id: 7 }),
      item({ id: 8 }),
    ];
    const enough = report(items, {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 8 },
      organizationPending: 8,
    });
    assert.equal(enough.projects[0].situation, 'attention');
    assert.match(enough.projects[0].situationReasons.join(' '), /responsável/i);

    const diluted = report([
      ...items.slice(0, 3),
      ...Array.from({ length: 17 }, (_, index) => item({ id: index + 10 })),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 20 }, organizationPending: 20 });
    assert.equal(diluted.indicators.unassigned.value, 3);
    assert.equal(diluted.projects[0].situation, 'normal');
  });

  test('prazo vencido marca Crítico e a concentração de pendências não marca', () => {
    const overdue = report([
      item({ id: 1, dueDate: '2026-12-01T15:00:00Z' }),
      item({ id: 2 }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 2 }, organizationPending: 2 });
    assert.equal(overdue.indicators.overdue.value, 1);
    assert.equal(overdue.indicators.overdue.availability, 'available');
    assert.equal(overdue.projects[0].situation, 'critical');

    const balanced = [];
    for (let id = 1; id <= 9; id += 1) balanced.push(item({ id, project: 'Alpha' }));
    for (let id = 10; id <= 20; id += 1) balanced.push(item({ id, project: 'Beta' }));
    const belowCount = report(balanced, {
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      presence: { Alpha: 9, Beta: 11 },
      organizationPending: 20,
    });
    assert.equal(belowCount.projects.find((project) => project.name === 'Alpha').concentration, false);

    const heavy = [];
    for (let id = 1; id <= 10; id += 1) heavy.push(item({ id, project: 'Alpha' }));
    for (let id = 11; id <= 20; id += 1) heavy.push(item({ id, project: 'Beta' }));
    const concentrated = report(heavy, {
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      presence: { Alpha: 10, Beta: 10 },
      organizationPending: 20,
    });
    const alpha = concentrated.projects.find((project) => project.name === 'Alpha');
    assert.equal(alpha.pending.value, 10);
    assert.equal(alpha.concentration, true);
    assert.equal(alpha.situation, 'normal');
  });

  test('ausência de prazo não vira zero, nem quando o campo existe mas nenhum pendente tem data', () => {
    const missing = report([
      item({ id: 1, dueDate: null, targetDate: null }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
      fieldCoverage: { Alpha: coverage({ dueDate: false, targetDate: false }) },
    });
    assert.equal(missing.indicators.overdue.availability, 'missing_field');
    assert.equal(missing.indicators.overdue.value, null);
    assert.equal(missing.indicators.upcoming.availability, 'missing_field');
    assert.match(missing.indicators.overdue.explanation, /prazo|data alvo/);
    assert.equal(missing.projects[0].situation, 'normal');

    const emptyDates = report([
      item({ id: 1, dueDate: null, targetDate: null }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 1 } });
    assert.equal(emptyDates.indicators.overdue.availability, 'insufficient');
    assert.equal(emptyDates.indicators.overdue.value, null);
    assert.equal(emptyDates.indicators.upcoming.availability, 'insufficient');
    assert.match(emptyDates.indicators.overdue.explanation, /Nenhuma atividade pendente tem data de prazo/);
    assert.equal(emptyDates.projects[0].overdue.availability, 'insufficient');
    assert.equal(emptyDates.assignees[0].overdue.availability, 'insufficient');
    assert.ok(emptyDates.narratives.some((entry) => /Nenhuma atividade pendente tem data de prazo/.test(entry.text)));

    const someDates = report([
      item({ id: 1, dueDate: null, targetDate: null }),
      item({ id: 2, dueDate: '2026-12-25T15:00:00Z' }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 2 } });
    assert.equal(someDates.indicators.overdue.availability, 'available');
    assert.equal(someDates.indicators.overdue.value, 0);
  });

  test('usa TargetDate só quando DueDate veio vazio e distingue atraso de entrega próxima', () => {
    const result = report([
      item({ id: 1, dueDate: null, targetDate: '2026-12-09T15:00:00Z' }),
      item({ id: 2, dueDate: '2026-12-20T15:00:00Z', targetDate: '2026-12-01T15:00:00Z' }),
      item({ id: 3, dueDate: '2026-12-25T15:00:00Z' }),
      item({ id: 4, dueDate: '2026-12-10T15:00:00Z' }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 4 } });

    assert.equal(result.indicators.overdue.value, 1);
    assert.equal(result.indicators.upcoming.value, 2);
    assert.equal(result.attention.overdue.items.map((entry) => entry.id).join(','), '1');
    assert.deepEqual(result.attention.upcoming.items.map((entry) => entry.id).sort(), [2, 4]);
  });

  test('recorte sem itens não transforma campo ausente em zero', () => {
    const result = report([], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 4 },
      fieldCoverage: {
        Alpha: coverage({ dueDate: false, targetDate: false, blocked: false, closedDate: false }),
      },
    });

    assert.equal(result.indicators.pending.availability, 'available');
    assert.equal(result.indicators.pending.value, 0);
    assert.equal(result.indicators.overdue.availability, 'missing_field');
    assert.equal(result.indicators.overdue.value, null);
    assert.equal(result.indicators.blocked.availability, 'missing_field');
    assert.equal(result.projects[0].situation, 'normal');
  });

  test('projeto sem itens fica separado de zero pendências', () => {
    const result = report([], {
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      presence: { Alpha: 0, Beta: 3 },
      fieldCoverage: { Beta: coverage() },
    });
    const alpha = result.projects.find((project) => project.name === 'Alpha');
    const beta = result.projects.find((project) => project.name === 'Beta');
    assert.equal(alpha.situation, 'empty');
    assert.equal(alpha.overdue.availability, 'no_items');
    assert.equal(alpha.pending.availability, 'no_items');
    assert.equal(beta.situation, 'normal');
    assert.equal(beta.pending.availability, 'available');
    assert.equal(beta.pending.value, 0);
  });

  test('bloqueio vem da coluna Bloqueado do quadro; bug, do tipo; nenhum da falta de movimentação', () => {
    const teamBoard = (names) => ({
      id: 'issues',
      name: 'Issues',
      team: 'Time',
      columns: names.map((name) => ({ name, columnType: 'inProgress', stateMappings: { Issue: 'New', Bug: 'New' } })),
    });
    const noBlockedColumn = report([
      item({ id: 1, type: 'Issue', changedDate: '2026-10-01T15:00:00Z', blocked: true, boardColumn: 'Em Execução' }),
      item({ id: 2, type: 'Bug', boardColumn: 'Backlog' }),
      item({ id: 3, boardColumn: 'Backlog' }),
      item({ id: 4, boardColumn: 'Backlog' }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 4 },
      fieldCoverage: { Alpha: { ...coverage(), boardColumn: true } },
      boards: { Alpha: [teamBoard(['Backlog', 'Em Execução', 'Concluído'])] },
      organizationPending: 4,
    });
    assert.equal(noBlockedColumn.indicators.blocked.availability, 'missing_field');
    assert.equal(noBlockedColumn.indicators.blocked.value, null);
    assert.equal(noBlockedColumn.indicators.bugs.value, 1);
    assert.equal(noBlockedColumn.projects[0].situation, 'normal');
    assert.equal(noBlockedColumn.attention.blocked.items.length, 0);

    const onBoard = report([
      item({ id: 1, type: 'Bug', boardColumn: 'Bloqueado' }),
      item({ id: 2, type: 'Bug', blocked: true, boardColumn: 'Backlog' }),
      item({ id: 3, type: 'Issue', boardColumn: 'Bloqueado' }),
      item({ id: 4, type: 'Issue', state: 'Bloqueado', boardColumn: 'Em Execução' }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 4 },
      organizationPending: 4,
      fieldCoverage: { Alpha: { ...coverage(), boardColumn: true } },
      boards: { Alpha: [teamBoard(['Backlog', 'Em Execução', 'Bloqueado', 'Concluído'])] },
    });
    assert.equal(onBoard.indicators.bugs.value, 2);
    assert.equal(onBoard.indicators.blocked.availability, 'available');
    assert.equal(onBoard.indicators.blocked.value, 2);
    assert.deepEqual(onBoard.attention.blocked.items.map((entry) => entry.id).sort(), [1, 3]);
    assert.equal(onBoard.projects[0].blocked.value, 2);
    assert.equal(onBoard.projects[0].situation, 'attention');
    assert.equal(onBoard.overviewCharts.impediments.impeded, 1);
    assert.equal(onBoard.attention.bugs.items.every((entry) => entry.type === 'Bug'), true);
  });

  test('pendentes, sem responsável e sem movimentação seguem o quadro do time; Epic e Feature ficam fora', () => {
    const columns = ['Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Revisão de código', 'Testes Funcionais', 'Concluído'];
    const boards = {
      Alpha: [
        { id: 'issues', name: 'Issues', team: 'Time', columns: columns.map((name) => ({ name, columnType: 'inProgress', stateMappings: { Issue: 'To Do' } })) },
        { id: 'epics', name: 'Epics', team: 'Time', columns: ['To Do', 'Doing', 'Done'].map((name) => ({ name, columnType: 'inProgress', stateMappings: { Epic: name } })) },
      ],
    };
    const old = '2026-10-01T15:00:00Z';
    const result = report([
      item({ id: 1, boardColumn: 'Backlog', assignee: '', assigneeKey: '__unassigned__', changedDate: old }),
      item({ id: 2, boardColumn: 'Testes Funcionais', assignee: '', assigneeKey: '__unassigned__' }),
      item({ id: 3, boardColumn: 'Revisão de código', changedDate: old }),
      item({ id: 4, boardColumn: 'Concluído', state: 'Done', azureStateCategory: 'Completed' }),
      item({ id: 5, type: 'Epic', boardColumn: 'To Do', assignee: '', assigneeKey: '__unassigned__', changedDate: old }),
      item({ id: 6, type: 'Feature', assignee: '', assigneeKey: '__unassigned__', changedDate: old }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 6 },
      fieldCoverage: { Alpha: { ...coverage(), boardColumn: true } },
      boards,
    });
    assert.equal(result.indicators.pending.value, 3);
    assert.equal(result.indicators.completed.value, 1);
    assert.equal(result.indicators.unassigned.value, 2);
    assert.equal(result.indicators.stale.value, 2);
    assert.deepEqual(result.attention.unassigned.items.map((entry) => entry.id).sort(), [1, 2]);
    assert.equal(result.projects[0].pending.value, 3);
    const person = result.assignees.find((entry) => entry.unassigned);
    assert.equal(person.pending, 2);
  });

  test('série de concluídos e média não usam a data de alteração quando falta ClosedDate', () => {
    const missing = report([
      item({
        id: 1,
        azureStateCategory: 'Completed',
        state: 'Done',
        changedDate: '2026-12-08T15:00:00Z',
        closedDate: null,
      }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
      fieldCoverage: { Alpha: coverage({ closedDate: false }) },
    });
    assert.equal(missing.evolution.completedByMonth.availability, 'missing_field');
    assert.equal(missing.evolution.completedByMonth.value, null);
    assert.deepEqual(missing.evolution.completedByMonth.points, []);
    assert.equal(missing.evolution.averageCompletionDays.availability, 'missing_field');
    assert.equal(missing.evolution.backlogOverTime.availability, 'insufficient');
    assert.equal(missing.evolution.timeInState.availability, 'insufficient');
    assert.match(missing.evolution.backlogOverTime.explanation, /snapshot|hist[oó]rico/i);

    const average = report([
      item({
        id: 1,
        azureStateCategory: 'Completed',
        createdDate: '2026-12-01T15:00:00Z',
        closedDate: '2026-12-10T15:00:00Z',
        changedDate: '2026-12-02T15:00:00Z',
      }),
      item({
        id: 2,
        azureStateCategory: 'Completed',
        createdDate: '2026-12-01T15:00:00Z',
        closedDate: null,
        changedDate: '2026-12-05T15:00:00Z',
      }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 2 } });
    assert.equal(average.evolution.averageCompletionDays.availability, 'available');
    assert.equal(average.evolution.averageCompletionDays.value, 9);
    assert.match(average.evolution.averageCompletionDays.explanation, /1/);
    assert.equal(average.evolution.completedByMonth.points.find((point) => point.label === '2026-12').count, 1);
  });

  test('responsáveis não recebem nota de produtividade e Issue não entra como bug', () => {
    const result = report([
      item({ id: 1, assignee: 'Ana Lima', assigneeKey: 'ana@example.com', project: 'Alpha' }),
      item({ id: 2, assignee: 'Ana Lima', assigneeKey: 'ana@example.com', project: 'Beta', dueDate: '2026-12-01T15:00:00Z' }),
      item({ id: 3, type: 'Issue', assigneeKey: '__unassigned__', assignee: 'Não atribuído' }),
      item({
        id: 4,
        assignee: 'Ana Lima',
        assigneeKey: 'ana@example.com',
        azureStateCategory: 'Completed',
        closedDate: '2026-12-09T15:00:00Z',
      }),
    ], {
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      presence: { Alpha: 3, Beta: 1 },
      organizationPending: 3,
    });

    const ana = result.assignees.find((person) => person.key === 'ana@example.com');
    const anaOnAlpha = result.projects.find((project) => project.name === 'Alpha').assignees
      .find((person) => person.key === 'ana@example.com');
    const unassigned = result.projects.find((project) => project.name === 'Alpha').assignees
      .find((person) => person.key === '__unassigned__');
    assert.equal(ana.pending, 2);
    assert.equal(anaOnAlpha.categories.Proposed, 1);
    assert.equal(anaOnAlpha.categories.Completed, 1);
    assert.equal(unassigned.categories.Proposed, 1);
    assert.equal(unassigned.unassigned, true);
    assert.equal(ana.projects, 2);
    assert.equal(ana.projectShares.find((share) => share.label === 'Alpha').count, 2);
    assert.equal(ana.categories.Proposed, 2);
    assert.equal(ana.categories.Completed, 1);
    assert.equal(ana.byType.points.some((point) => point.label === 'Issue'), true);
    assert.equal(ana.overdue.value, 1);
    assert.equal(ana.completed.value, 1);
    assert.equal(ana.completedInPeriod.value, 1);
    assert.match(ana.completed.explanation, /recorte/);
    assert.equal(Object.hasOwn(ana, 'score'), false);
    assert.equal(Object.hasOwn(result.assignees[0], 'score'), false);
    const unassignedPerson = result.assignees.find((person) => person.key === '__unassigned__');
    assert.equal(unassignedPerson.unassigned, true);
    assert.equal(unassignedPerson.pending, 1);
    assert.equal(result.indicators.bugs.value, 0);
    assert.equal(result.indicators.bugs.availability, 'available');
    assert.equal(result.narratives.some((entry) => entry.id === 'unassigned'), false);
  });

  test('a frase de atenção só aparece quando o limiar existente é atingido', () => {
    const items = [
      item({ id: 1, assigneeKey: '__unassigned__', assignee: 'Não atribuído', changedDate: '2026-10-01T15:00:00Z' }),
      item({ id: 2, assigneeKey: '__unassigned__', assignee: 'Não atribuído', changedDate: '2026-10-02T15:00:00Z' }),
      item({ id: 3, assigneeKey: '__unassigned__', assignee: 'Não atribuído', changedDate: '2026-10-03T15:00:00Z' }),
      item({ id: 4, changedDate: '2026-10-04T15:00:00Z' }),
    ];
    const result = report(items, {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 4 },
      organizationPending: 4,
    });
    const unassigned = result.narratives.find((entry) => entry.id === 'unassigned');
    const stale = result.narratives.find((entry) => entry.id === 'stale');
    assert.equal(unassigned.attention, true);
    assert.match(unassigned.text, /3 atividades pendentes estão sem responsável/);
    assert.match(unassigned.text, /distribuição das responsabilidades/);
    assert.equal(stale.attention, true);
    assert.match(stale.text, /14 dias/);
    assert.equal(result.projects[0].interpretation.some((line) => /14 dias/.test(line)), true);
    assert.equal(result.narratives.some((entry) => /sobrecarregad|produtividad|nota/.test(entry.text)), false);
    assert.equal(Object.hasOwn(result.assignees[0], 'score'), false);
  });

  test('prazo ausente não vira frase de zero e concluídas no período exigem ClosedDate', () => {
    const missing = report([
      item({ id: 1, dueDate: null, targetDate: null, closedDate: null, azureStateCategory: 'Completed', state: 'Done' }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
      fieldCoverage: { Alpha: coverage({ dueDate: false, targetDate: false, closedDate: false }) },
      period: { from: '2026-12-01', to: '2026-12-31' },
    });
    assert.equal(missing.indicators.overdue.value, null);
    assert.match(missing.narratives.find((entry) => entry.id === 'schedule-missing').text, /não é zero/);
    assert.equal(missing.indicators.completedInPeriod.availability, 'missing_field');
    assert.equal(missing.indicators.completedInPeriod.value, null);
    assert.match(missing.narratives.find((entry) => entry.id === 'snapshot').text, /estoque passado/);

    const dated = report([
      item({
        id: 1,
        azureStateCategory: 'Completed',
        state: 'Done',
        closedDate: '2026-12-08T15:00:00Z',
      }),
      item({
        id: 2,
        azureStateCategory: 'Completed',
        state: 'Done',
        closedDate: '2026-11-01T15:00:00Z',
      }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 2 },
      period: { from: '2026-12-01', to: '2026-12-31' },
    });
    assert.equal(dated.periodApplied, true);
    assert.equal(dated.indicators.completedInPeriod.value, 1);
    assert.match(dated.indicators.completedInPeriod.explanation, /data de conclusão/);
  });

  test('item fora do board gera a frase de processo, sem tratar a coluna Bloqueado como bloqueio', () => {
    const result = report([
      item({ id: 1, type: 'Task', state: 'To Do' }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
      boards: {
        Alpha: [{
          id: 'issues',
          name: 'Issues',
          team: 'Time',
          columns: [
            { name: 'Bloqueado', columnType: 'inProgress', stateMappings: { Issue: 'Doing' } },
            { name: 'Concluído', columnType: 'outgoing', stateMappings: { Issue: 'Done' } },
          ],
        }],
      },
    });
    assert.equal(result.outside.value, 1);
    assert.match(result.narratives.find((entry) => entry.id === 'outside').text, /fora das colunas dos quadros/);
    assert.equal(result.indicators.blocked.value, 0);
    assert.equal(result.projects[0].types.points[0].label, 'Task');
    assert.equal(result.projects[0].assigneeCount, 1);
  });

  test('percentual usa Completed sobre itens válidos e o WIP só alerta limite positivo excedido', () => {
    const columns = [
      { name: 'Doing', columnType: 'inProgress', itemLimit: 1, stateMappings: { Issue: 'Doing' } },
      { name: 'Done', columnType: 'outgoing', itemLimit: 0, stateMappings: { Issue: 'Done' } },
    ];
    const result = report([
      item({ id: 1, type: 'Issue', state: 'Doing', azureStateCategory: 'InProgress', boardColumn: 'Doing' }),
      item({ id: 2, type: 'Issue', state: 'Doing', azureStateCategory: 'InProgress', boardColumn: 'Doing' }),
      item({ id: 3, type: 'Issue', state: 'Done', azureStateCategory: 'Completed', boardColumn: 'Done' }),
      item({ id: 4, type: 'Issue', state: 'Removed', azureStateCategory: 'Removed' }),
      item({ id: 5, type: 'Issue', state: 'Resolved', azureStateCategory: 'Resolved' }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 5 },
      boards: { Alpha: [{ id: 'board-1', name: 'Issues', team: 'Alpha Team', columns }] },
      configurations: { Alpha: { teams: [{ name: 'Alpha Team' }, { name: 'Outra' }] } },
    });
    const project = result.projects[0];
    assert.equal(project.completionRatio.availability, 'available');
    assert.equal(project.completionRatio.value, 25);
    assert.match(project.completionRatio.explanation, /Não é o progresso/);
    assert.equal(project.teamCount, 2);
    assert.equal(project.boardCount, 1);
    assert.equal(project.wipAlerts.length, 1);
    assert.equal(project.wipAlerts[0].column, 'Doing');
    assert.equal(project.wipAlerts[0].overflow, 1);
    assert.equal(project.categories.Resolved, 1);
  });

  test('o mesmo work item em duas consultas entra uma vez no KPI', () => {
    const repeated = item({ id: 9, azureStateCategory: 'Completed' });
    const result = report([repeated, { ...repeated }], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
    });
    assert.equal(result.projects[0].total.value, 1);
    assert.equal(result.projects[0].categories.Completed, 1);
    assert.equal(result.indicators.completed.value, 1);
  });

  test('as categorias do card seguem os estados que o processo do Azure declara', () => {
    const configured = report([
      item({ id: 1, azureStateCategory: 'Completed', state: 'Done' }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
      configurations: {
        Alpha: {
          workItemTypes: {
            status: 'available',
            values: [{
              name: 'Issue',
              states: [
                { name: 'To Do', category: 'Proposed' },
                { name: 'Doing', category: 'InProgress' },
                { name: 'Done', category: 'Completed' },
              ],
            }],
          },
        },
      },
    });
    assert.deepEqual(configured.projects[0].processCategories, ['Proposed', 'InProgress', 'Completed']);

    const observed = report([
      item({ id: 2, azureStateCategory: 'Resolved', state: 'Resolved' }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 1 } });
    assert.deepEqual(observed.projects[0].processCategories, ['Resolved']);
  });

  test('atraso da pessoa usa o prazo e deixa concluídos e datas substitutas de fora', () => {
    const result = report([
      item({ id: 1, dueDate: '2026-12-01T15:00:00Z', azureStateCategory: 'InProgress', state: 'Doing' }),
      item({ id: 2, dueDate: null, targetDate: '2026-12-01T15:00:00Z', changedDate: '2026-01-01T15:00:00Z', createdDate: '2026-01-01T15:00:00Z' }),
      item({ id: 3, dueDate: '2026-12-01T15:00:00Z', azureStateCategory: 'Completed', state: 'Done', closedDate: '2026-12-02T15:00:00Z' }),
      item({ id: 4, dueDate: null, changedDate: '2026-01-01T15:00:00Z' }),
      item({ id: 5, dueDate: 'sem-prazo', azureStateCategory: 'Proposed' }),
      item({ id: 6, dueDate: '2026-12-10T15:00:00Z', azureStateCategory: 'Resolved', state: 'Resolved' }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 6 } });

    const ana = result.assignees.find((person) => person.key === 'ana@example.com');
    assert.equal(ana.overdue.value, 1);
    assert.equal(ana.categories.InProgress, 1);
    assert.equal(ana.pending, 5);
  });

  test('pessoa sem campo de prazo não trata a data alvo como atraso', () => {
    const result = report([
      item({ id: 1, dueDate: null, targetDate: '2026-12-01T15:00:00Z' }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
      fieldCoverage: { Alpha: coverage({ dueDate: false, targetDate: true }) },
    });

    const ana = result.assignees.find((person) => person.key === 'ana@example.com');
    assert.equal(ana.overdue.availability, 'missing_field');
    assert.equal(ana.overdue.value, null);
    assert.equal(result.indicators.overdue.value, 1);
  });

  test('pessoa separa issues e conta andamento pela categoria de cada processo', () => {
    const result = report([
      item({ id: 1, type: 'Issue', state: 'Active', azureStateCategory: 'InProgress', project: 'Alpha' }),
      item({ id: 2, type: 'Bug', state: 'Active', azureStateCategory: 'Proposed', project: 'Alpha' }),
      item({ id: 3, type: 'User Story', state: 'Active', azureStateCategory: 'Proposed', project: 'Beta' }),
      item({
        id: 4,
        type: 'Issue',
        state: 'Done',
        azureStateCategory: 'Completed',
        project: 'Beta',
        closedDate: '2026-12-08T15:00:00Z',
      }),
      item({
        id: 5,
        type: 'Task',
        state: 'Active',
        azureStateCategory: 'InProgress',
        project: 'Alpha',
        parentId: 1,
      }),
    ], {
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      presence: { Alpha: 3, Beta: 2 },
    });

    const ana = result.assignees.find((person) => person.key === 'ana@example.com');
    assert.equal(ana.categories.InProgress, 2);
    assert.equal(ana.pending, 4);
    assert.equal(ana.pending, ana.categories.Proposed + ana.categories.InProgress + ana.categories.Resolved);
    assert.equal(ana.issues, 2);
    assert.equal(ana.projectShares.find((share) => share.label === 'Alpha').count, 3);
    assert.equal(ana.projectShares.find((share) => share.label === 'Beta').count, 2);
    assert.equal(ana.byType.points.find((point) => point.label === 'Issue').count, 2);
    assert.equal(ana.projects, 2);
  });

  test('conclusão da pessoa no período usa ClosedDate e ignora a data de alteração', () => {
    const inside = item({
      id: 1,
      azureStateCategory: 'Completed',
      state: 'Done',
      closedDate: '2026-12-08T15:00:00Z',
      changedDate: '2026-11-01T15:00:00Z',
    });
    const changedOnly = item({
      id: 2,
      azureStateCategory: 'Completed',
      state: 'Done',
      closedDate: '2026-11-02T15:00:00Z',
      changedDate: '2026-12-08T15:00:00Z',
    });
    const noClosed = item({
      id: 3,
      azureStateCategory: 'Completed',
      state: 'Done',
      closedDate: null,
      changedDate: '2026-12-08T15:00:00Z',
    });
    const open = item({
      id: 4,
      azureStateCategory: 'InProgress',
      state: 'Doing',
      closedDate: null,
      changedDate: '2026-12-08T15:00:00Z',
    });
    const result = report([changedOnly, noClosed, open], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 4 },
      period: { from: '2026-12-01', to: '2026-12-31' },
      completionItems: [inside, changedOnly, noClosed, open],
    });

    const ana = result.assignees.find((person) => person.key === 'ana@example.com');
    assert.equal(ana.completedInPeriod.value, 1);
    assert.equal(ana.pending, 1);
    assert.equal(ana.categories.InProgress, 1);
    assert.equal(result.indicators.completedInPeriod.value, 0);
  });

  test('task entra no relatório da pessoa e continua fora dos indicadores da organização', () => {
    const result = report([
      item({
        id: 1,
        type: 'Task',
        assignee: 'Carla Nunes',
        assigneeKey: 'carla@example.com',
        azureStateCategory: 'InProgress',
        dueDate: '2026-12-01T15:00:00Z',
        changedDate: '2026-01-01T15:00:00Z',
      }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 1 } });

    const carla = result.assignees.find((person) => person.key === 'carla@example.com');
    assert.equal(carla.pending, 1);
    assert.equal(carla.categories.InProgress, 1);
    assert.equal(carla.overdue.value, 1);
    assert.equal(carla.issues, 0);
    assert.equal(result.indicators.pending.value, 0);
    assert.equal(result.indicators.overdue.value, 0);
  });

  test('membro sem atividade entra com zero e o item sem responsável fica separado', () => {
    const result = report([
      item({
        id: 1,
        assignee: 'Não atribuído',
        assigneeKey: '__unassigned__',
        azureStateCategory: 'Proposed',
      }),
    ], {
      projects: [{ name: 'Alpha' }],
      presence: { Alpha: 1 },
      rosterMembers: [
        { key: 'ana@example.com', name: 'Ana Lima' },
        { key: 'bruno@example.com', name: 'Bruno Dias' },
      ],
    });

    const ana = result.assignees.find((person) => person.key === 'ana@example.com');
    const bruno = result.assignees.find((person) => person.key === 'bruno@example.com');
    const unassigned = result.assignees.find((person) => person.key === '__unassigned__');
    assert.equal(ana.pending, 0);
    assert.equal(ana.categories.InProgress, 0);
    assert.equal(ana.issues, 0);
    assert.equal(ana.overdue.availability, 'no_items');
    assert.equal(ana.projectShares.length, 0);
    assert.equal(bruno.pending, 0);
    assert.equal(unassigned.pending, 1);
    assert.equal(unassigned.unassigned, true);
    assert.equal(Object.hasOwn(ana, 'score'), false);
  });

  test('pessoa só com conclusão no período aparece sem pendência inventada', () => {
    const inside = item({
      id: 1,
      assignee: 'Bruno Dias',
      assigneeKey: 'bruno@example.com',
      azureStateCategory: 'Completed',
      state: 'Done',
      closedDate: '2026-12-08T15:00:00Z',
      changedDate: '2026-11-01T15:00:00Z',
      project: 'Beta',
    });
    const open = item({ id: 2, azureStateCategory: 'InProgress', state: 'Doing' });
    const result = report([open], {
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      presence: { Alpha: 1, Beta: 1 },
      period: { from: '2026-12-01', to: '2026-12-31' },
      completionItems: [inside, open],
    });

    const bruno = result.assignees.find((person) => person.key === 'bruno@example.com');
    assert.equal(bruno.pending, 0);
    assert.equal(bruno.categories.InProgress, 0);
    assert.equal(bruno.completedInPeriod.value, 1);
    assert.equal(bruno.issues, 1);
    assert.equal(bruno.overdue.availability, 'no_items');
  });

  test('o filtro de alteração não esconde a conclusão da pessoa no período', () => {
    store.replaceSnapshot({
      projects: [{ id: 'p1', name: 'Alpha' }],
      workItems: [
        item({
          id: 9,
          azureStateCategory: 'Completed',
          state: 'Done',
          closedDate: '2026-12-08T15:00:00Z',
          changedDate: '2026-11-01T15:00:00Z',
          project: 'Alpha',
        }),
      ],
      fieldCoverage: { Alpha: coverage() },
      syncedAt: '2026-12-10T15:00:00Z',
    });

    const data = getManagement({
      project: '',
      assignee: '',
      state: '',
      type: '',
      dateProperty: 'changedDate',
      from: '2026-12-01',
      to: '2026-12-31',
      q: '',
      indicator: '',
      azureCategory: '',
      priority: '',
    });
    const ana = data.assignees.find((person) => person.key === 'ana@example.com');
    assert.equal(ana.completedInPeriod.value, 1);
    assert.equal(ana.pending, 0);
    assert.equal(data.periodApplied, true);
    store.resetMemoryStore();

    store.replaceSnapshot({
      projects: [{ id: 'p1', name: 'Alpha' }],
      workItems: [
        item({
          id: 1,
          type: 'Task',
          azureStateCategory: 'InProgress',
          state: 'Doing',
          project: 'Alpha',
        }),
        item({
          id: 2,
          type: 'Issue',
          azureStateCategory: 'Proposed',
          state: 'New',
          project: 'Alpha',
        }),
      ],
      fieldCoverage: { Alpha: coverage() },
      configurations: {
        Alpha: {
          teams: [{
            members: [
              { key: 'ana@example.com', name: 'Ana Lima' },
              { key: 'sem.item@example.com', name: 'Sem Item' },
            ],
          }],
        },
      },
      syncedAt: '2026-12-10T15:00:00Z',
    });
    const people = getManagement({
      project: '',
      assignee: '',
      state: '',
      type: '',
      dateProperty: 'changedDate',
      from: '',
      to: '',
      q: '',
      indicator: '',
      azureCategory: '',
      priority: '',
    });
    const person = people.assignees.find((entry) => entry.key === 'ana@example.com');
    const idle = people.assignees.find((entry) => entry.key === 'sem.item@example.com');
    assert.equal(person.pending, 2);
    assert.equal(person.categories.InProgress, 1);
    assert.equal(person.issues, 1);
    assert.equal(person.projectShares.find((share) => share.label === 'Alpha').count, 2);
    assert.equal(idle.pending, 0);
    assert.equal(people.indicators.pending.value, 1);
  });

  test('não calcula percentual quando falta categoria oficial', () => {
    const result = report([
      item({ id: 1, azureStateCategory: null }),
      item({ id: 2, azureStateCategory: 'Completed' }),
    ], { projects: [{ name: 'Alpha' }], presence: { Alpha: 2 } });
    assert.equal(result.projects[0].completionRatio.availability, 'insufficient');
    assert.equal(result.projects[0].completionRatio.value, null);
    assert.equal(result.projects[0].teamCount, null);
    assert.equal(result.projects[0].wipAlerts.length, 0);
  });
});
