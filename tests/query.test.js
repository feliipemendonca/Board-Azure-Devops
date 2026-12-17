const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { HttpError } = require('../src/errors/httpError');
const { parseWorkItemQuery, queryWorkItems, groupKanban } = require('../src/domain/workItemQuery');
const { boardPlacement } = require('../src/domain/boardReport');

const issueBoard = {
  id: 'b1',
  name: 'Issues',
  columns: [
    { name: 'Backlog', columnType: 'incoming', stateMappings: { Bug: 'New', Task: 'New' } },
    { name: 'A Fazer', columnType: 'inProgress', stateMappings: { Bug: 'Approved', Task: 'Approved' } },
    { name: 'Em Execução', columnType: 'inProgress', stateMappings: { Bug: 'Active', Task: 'Active' } },
    { name: 'Bloqueado', columnType: 'inProgress', stateMappings: { Bug: 'Blocked', Task: 'Blocked' } },
    { name: 'Concluído', columnType: 'outgoing', stateMappings: { Bug: 'Closed', Task: 'Closed' } },
  ],
};

function placeOn(boards) {
  return (entry) => boardPlacement(entry, boards, false);
}

function item(overrides) {
  return {
    id: overrides.id,
    title: overrides.title,
    type: overrides.type,
    state: overrides.state,
    azureStateCategory: overrides.azureStateCategory || null,
    stateCategory: overrides.stateCategory,
    project: overrides.project,
    projectId: overrides.projectId || null,
    assignee: overrides.assignee,
    assigneeEmail: overrides.assigneeEmail || null,
    assigneeKey: overrides.assigneeKey,
    priority: overrides.priority ?? null,
    sprint: overrides.sprint ?? null,
    iterationPath: overrides.iterationPath || overrides.project,
    areaPath: overrides.project,
    tags: overrides.tags || [],
    createdDate: overrides.createdDate,
    changedDate: overrides.changedDate,
    dueDate: overrides.dueDate ?? null,
    targetDate: overrides.targetDate ?? null,
    closedDate: overrides.closedDate ?? null,
    blocked: overrides.blocked ?? false,
    url: `https://dev.azure.com/AzureDevOps/${overrides.project}/_workitems/edit/${overrides.id}`,
  };
}

const items = [
  item({
    id: 1,
    title: 'Ajustar login',
    type: 'Bug',
    state: 'Active',
    stateCategory: 'open',
    project: 'Alpha',
    assignee: 'Ana',
    assigneeKey: 'ana@example.com',
    priority: 2,
    createdDate: '2026-01-01T03:30:00Z',
    changedDate: '2026-03-01T15:00:00Z',
    tags: ['acesso'],
  }),
  item({
    id: 2,
    title: 'Backlog sem sprint',
    type: 'Product Backlog Item',
    state: 'New',
    stateCategory: 'open',
    project: 'Alpha',
    assignee: 'Não atribuído',
    assigneeKey: '__unassigned__',
    priority: null,
    sprint: null,
    createdDate: '2025-12-01T12:00:00Z',
    changedDate: '2025-12-15T12:00:00Z',
  }),
  item({
    id: 3,
    title: 'Fechar relatório',
    type: 'User Story',
    state: 'Closed',
    stateCategory: 'completed',
    project: 'Beta',
    assignee: 'Bruno',
    assigneeKey: 'bruno@example.com',
    priority: 1,
    createdDate: '2026-02-01T12:00:00Z',
    changedDate: '2026-04-01T12:00:00Z',
  }),
];

describe('consulta de work items', () => {
  test('combina projeto, responsável, status, tipo, período e texto', () => {
    const parsed = parseWorkItemQuery({
      project: 'Alpha',
      assignee: 'ana@example.com',
      state: 'Active',
      type: 'Bug',
      dateField: 'System.ChangedDate',
      from: '2026-03-01',
      to: '2026-03-31',
      q: 'login',
      page: '1',
      pageSize: '25',
    });
    const result = queryWorkItems(items, parsed);
    assert.equal(result.pagination.total, 1);
    assert.equal(result.data[0].id, 1);
    assert.equal(result.totalUnfiltered, 3);
  });

  test('filtra pela data de criação no fuso de Fortaleza', () => {
    const parsed = parseWorkItemQuery({
      dateField: 'System.CreatedDate',
      from: '2025-12-31',
      to: '2025-12-31',
    });
    const result = queryWorkItems([
      item({
        id: 9,
        title: 'Limite',
        type: 'Issue',
        state: 'New',
        stateCategory: 'open',
        project: 'Alpha',
        assignee: 'Ana',
        assigneeKey: 'ana@example.com',
        createdDate: '2026-01-01T02:30:00Z',
        changedDate: '2026-01-01T02:30:00Z',
      }),
    ], parsed);
    assert.equal(result.pagination.total, 1);
  });

  test('pagina e ordena pelo título', () => {
    const parsed = parseWorkItemQuery({ sort: 'title', order: 'asc', page: '2', pageSize: '1' });
    const result = queryWorkItems(items, parsed);
    assert.equal(result.pagination.page, 2);
    assert.equal(result.pagination.totalPages, 3);
    assert.equal(result.data.length, 1);
    assert.equal(result.data[0].title, 'Backlog sem sprint');
  });

  test('rejeita período e campo de data inválidos', () => {
    assert.throws(
      () => parseWorkItemQuery({ from: '2026-12-31', to: '2026-01-01' }),
      (error) => error instanceof HttpError && error.status === 400,
    );
    assert.throws(
      () => parseWorkItemQuery({ dateField: 'System.AuthorizedDate' }),
      (error) => error instanceof HttpError && error.status === 400,
    );
  });

  test('agrupa o kanban pelas colunas do quadro do time, na ordem configurada, sem alterar os itens', () => {
    const board = groupKanban(items, { placementOf: placeOn([issueBoard]), boards: [issueBoard], limit: 1 });
    const team = board.levels[0];
    assert.equal(team.label, 'Quadro do time');
    assert.deepEqual(team.columns.slice(0, 5).map((column) => column.name), ['Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Concluído']);
    const running = team.columns.find((column) => column.name === 'Em Execução');
    assert.equal(running.items[0].title, 'Ajustar login');
    assert.equal(running.items[0].boardName, 'Issues');
    assert.equal(team.columns.find((column) => column.name === 'Concluído').total, 0);
    assert.equal(board.total, 3);
    assert.equal(items[0].title, 'Ajustar login');
  });

  test('a lista informa o quadro e a coluna de cada item', () => {
    const result = queryWorkItems(items, parseWorkItemQuery({ sort: 'id', order: 'asc' }), { placementOf: placeOn([issueBoard]) });
    const login = result.data.find((entry) => entry.title === 'Ajustar login');
    assert.equal(login.boardName, 'Issues');
    assert.equal(login.boardColumnName, 'Em Execução');
    const plain = queryWorkItems(items, parseWorkItemQuery({}));
    assert.equal(plain.data[0].boardColumnName, null);
  });

  test('ordena o kanban por prioridade e omite o restante do limite', () => {
    const board = groupKanban([
      item({
        id: 1, title: 'Baixa', type: 'Task', state: 'Active', stateCategory: 'open',
        project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana', priority: 2,
        changedDate: '2026-01-01T00:00:00Z', createdDate: '2026-01-01T00:00:00Z',
      }),
      item({
        id: 2, title: 'Alta', type: 'Task', state: 'Active', stateCategory: 'open',
        project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana', priority: 1,
        changedDate: '2026-01-02T00:00:00Z', createdDate: '2026-01-01T00:00:00Z',
      }),
      item({
        id: 3, title: 'Sem prioridade', type: 'Task', state: 'Active', stateCategory: 'open',
        project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana', priority: null,
        changedDate: '2026-01-03T00:00:00Z', createdDate: '2026-01-01T00:00:00Z',
      }),
    ], { placementOf: () => ({ boardId: 't', boardName: 'Tarefas', column: 'Em Execução', columnType: 'inProgress' }), boards: [{ id: 't', name: 'Tarefas', columns: [{ name: 'Em Execução' }] }], limit: 2 });

    const column = board.levels[0].columns[0];
    assert.deepEqual(column.items.map((card) => card.title), ['Alta', 'Baixa']);
    assert.equal(column.total, 3);
    assert.equal(column.truncated, true);
  });

  test('recorte gerencial usa a categoria oficial e o prazo, não o nome do status', () => {
    const parsed = parseWorkItemQuery({
      indicator: 'overdue',
      azureCategory: 'Proposed',
      priority: '2',
    });
    assert.equal(parsed.indicator, 'overdue');
    assert.equal(parsed.azureCategory, 'Proposed');
    assert.equal(parsed.priority, 2);
    const shared = {
      type: 'Issue',
      state: 'Done',
      project: 'Alpha',
      assignee: 'Ana',
      assigneeKey: 'ana',
      priority: 2,
      createdDate: '2026-11-01T15:00:00Z',
      changedDate: '2026-12-09T15:00:00Z',
    };
    const result = queryWorkItems([
      item({
        ...shared,
        id: 8,
        title: 'Atrasado',
        stateCategory: 'open',
        azureStateCategory: 'Proposed',
        dueDate: '2026-12-01T15:00:00Z',
      }),
      item({
        ...shared,
        id: 9,
        title: 'Proposto no prazo',
        stateCategory: 'open',
        azureStateCategory: 'Proposed',
        dueDate: '2026-12-20T15:00:00Z',
      }),
      item({
        ...shared,
        id: 10,
        title: 'Em andamento atrasado',
        stateCategory: 'open',
        azureStateCategory: 'InProgress',
        dueDate: '2026-12-01T15:00:00Z',
      }),
    ], parsed, {
      fieldCoverage: {
        Alpha: { dueDate: true, targetDate: false, closedDate: false, blocked: false },
      },
      now: '2026-12-10T15:00:00Z',
    });

    assert.equal(result.pagination.total, 1);
    assert.equal(result.data[0].id, 8);
  });

  test('a lista de uma categoria deixa a task de fora, salvo quando o tipo pedido é Task', () => {
    const items = [
      item({ id: 1, title: 'Issue', type: 'Issue', state: 'To Do', azureStateCategory: 'Proposed', project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana' }),
      item({ id: 2, title: 'Task', type: 'Task', state: 'To Do', azureStateCategory: 'Proposed', project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana' }),
    ];
    const proposed = queryWorkItems(items, parseWorkItemQuery({ azureCategory: 'Proposed' }));
    const tasks = queryWorkItems(items, parseWorkItemQuery({ type: 'Task' }));
    assert.deepEqual(proposed.data.map((entry) => entry.id), [1]);
    assert.deepEqual(tasks.data.map((entry) => entry.id), [2]);
  });

  test('separa o quadro do time dos quadros de Epics e Features e junta grafias do padrão', () => {
    const team = (id, names, order) => ({
      id,
      name: 'Issues',
      columns: (order || names).map((name) => ({ name, columnType: 'inProgress', stateMappings: { Issue: `s-${name}` } })),
    });
    // Mesmos nomes do Azure: um projeto escreve "Revisão de código", outro "Revisão de Código";
    // a Câmara de Arbitragem tem a ordem trocada.
    const alpha = team('a', ['Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Revisão de código', 'Testes Funcionais', 'Concluido']);
    const beta = team('b', null, ['Backlog', 'Revisão de Código', 'Bloquado', 'Em Execução', 'A Fazer', 'Testes Funcionais', 'Concluídos']);
    const epics = { id: 'e', name: 'Epics', columns: ['To Do', 'Doing', 'Done'].map((name) => ({ name, stateMappings: { Epic: name } })) };
    const features = { id: 'f', name: 'Features', columns: ['New', 'Active', 'Resolved', 'Closed'].map((name) => ({ name, stateMappings: { Feature: name } })) };
    const boardsOf = { Alpha: [alpha, epics], Beta: [beta, features] };
    const placementOf = (entry) => boardPlacement(entry, boardsOf[entry.project], false);
    const result = groupKanban([
      item({ id: 1, title: 'Revisar A', type: 'Issue', state: 's-Revisão de código', project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana' }),
      item({ id: 2, title: 'Revisar B', type: 'Issue', state: 's-Revisão de Código', project: 'Beta', assignee: 'Ana', assigneeKey: 'ana' }),
      item({ id: 3, title: 'Parado', type: 'Issue', state: 's-Bloquado', project: 'Beta', assignee: 'Ana', assigneeKey: 'ana' }),
      item({ id: 4, title: 'Épico', type: 'Epic', state: 'Doing', project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana' }),
      item({ id: 5, title: 'Recurso', type: 'Feature', state: 'New', project: 'Beta', assignee: 'Ana', assigneeKey: 'ana' }),
      item({ id: 6, title: 'Sem quadro', type: 'Bug', state: 'New', project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana' }),
      item({ id: 7, title: 'Sem mapa', type: 'Issue', state: 'Removed', project: 'Alpha', assignee: 'Ana', assigneeKey: 'ana' }),
    ], { placementOf, boards: [alpha, epics, beta, features] });

    assert.deepEqual(result.levels.map((level) => level.label), ['Quadro do time', 'Epics', 'Features']);
    const teamLevel = result.levels[0];
    assert.deepEqual(teamLevel.columns.map((column) => column.name), [
      'Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Revisão de Código', 'Testes Funcionais', 'Concluído', 'Fora dos quadros',
    ]);
    const review = teamLevel.columns.find((column) => column.standard === 'review');
    assert.equal(review.total, 2);
    assert.deepEqual(review.names.sort(), ['Revisão de Código', 'Revisão de código']);
    assert.equal(teamLevel.columns.find((column) => column.standard === 'blocked').total, 1);
    const outside = teamLevel.columns.at(-1);
    assert.equal(outside.outside, true);
    assert.deepEqual(outside.items.map((card) => card.title).sort(), ['Sem mapa', 'Sem quadro']);
    assert.ok(outside.items.every((card) => card.outsideReason));
    assert.deepEqual(result.levels[1].columns.map((column) => column.name), ['To Do', 'Doing', 'Done']);
    assert.equal(result.levels[1].columns[1].total, 1);
    assert.deepEqual(result.levels[2].columns.map((column) => column.name), ['New', 'Active', 'Resolved', 'Closed']);
    assert.equal(result.total, 7);
  });

  test('o recorte de Issues impedidas usa a coluna Bloqueado do quadro', () => {
    const parsed = parseWorkItemQuery({ indicator: 'impeded' });
    const result = queryWorkItems([
      item({
        id: 1, title: 'Impedida', type: 'Issue', state: 'Bloqueado', project: 'Alpha',
        assignee: 'Ana', assigneeKey: 'ana', azureStateCategory: 'InProgress',
        blocked: true, blockedState: 'yes',
      }),
      item({
        id: 2, title: 'Estado sem campo', type: 'Issue', state: 'Bloqueado', project: 'Alpha',
        assignee: 'Ana', assigneeKey: 'ana', azureStateCategory: 'InProgress',
        blocked: false, blockedState: 'no',
      }),
      item({
        id: 3, title: 'Task impedida', type: 'Task', state: 'Bloqueado', project: 'Alpha',
        assignee: 'Ana', assigneeKey: 'ana', azureStateCategory: 'InProgress',
        blocked: true, blockedState: 'yes',
      }),
      item({
        id: 4, title: 'Sem informação', type: 'Issue', state: 'New', project: 'Alpha',
        assignee: 'Ana', assigneeKey: 'ana', azureStateCategory: 'Proposed',
        blocked: false, blockedState: 'unknown',
      }),
    ], parsed, {
      fieldCoverage: { Alpha: { dueDate: false, targetDate: false, closedDate: false } },
      now: '2026-12-10T15:00:00Z',
      // 1 e 3 estão na coluna Bloqueado; 2 tem estado "Bloqueado" mas está em outra coluna.
      placementOf: (entry) => ({
        column: [1, 3].includes(entry.id) ? 'Bloqueado' : 'Em Execução',
        standard: [1, 3].includes(entry.id) ? 'blocked' : 'doing',
        standardBoard: true,
      }),
    });

    assert.deepEqual(result.data.map((entry) => entry.id), [1]);
  });
});
