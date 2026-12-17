const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { buildBoardReport } = require('../src/domain/boardReport');

const issues = {
  id: 'issues',
  name: 'Issues',
  team: 'Migração módulo intranet Team',
  columns: [
    { name: 'Backlog', columnType: 'incoming', stateMappings: { Issue: 'To Do' } },
    { name: 'A Fazer', columnType: 'inProgress', stateMappings: { Issue: 'To Do' } },
    { name: 'Em Execução', columnType: 'inProgress', stateMappings: { Issue: 'Doing' } },
    { name: 'Bloqueado', columnType: 'inProgress', stateMappings: { Issue: 'Doing' } },
    { name: 'Revisão de Código', columnType: 'inProgress', stateMappings: { Issue: 'Doing' } },
    { name: 'Testes Funcionais', columnType: 'inProgress', stateMappings: { Issue: 'Doing' } },
    { name: 'Concluído', columnType: 'outgoing', stateMappings: { Issue: 'Done' } },
  ],
};

function item(overrides) {
  return {
    id: overrides.id,
    title: overrides.title || `Item ${overrides.id}`,
    type: overrides.type || 'Issue',
    state: overrides.state,
    assignee: overrides.assignee || 'Ana Lima',
    assigneeKey: overrides.assigneeKey || 'ana@example.com',
    priority: overrides.priority ?? null,
    tags: overrides.tags || [],
    changedDate: overrides.changedDate || null,
    parentId: overrides.parentId ?? null,
    azureStateCategory: overrides.azureStateCategory || null,
    boardColumn: overrides.boardColumn ?? null,
    boardFields: overrides.boardFields,
    url: 'https://dev.azure.com/AzureDevOps/x/_workitems/edit/1',
  };
}

describe('boards do projeto', () => {
  test('não reparte um estado compartilhado sem a coluna do board', () => {
    const report = buildBoardReport({
      boards: [issues],
      columnFieldLoaded: false,
      items: [
        item({ id: 1, state: 'Doing' }),
        item({ id: 2, state: 'To Do' }),
        item({ id: 3, state: 'Done' }),
      ],
    });

    const board = report.boards[0];
    assert.equal(report.availability, 'available');
    assert.equal(board.columns.find((column) => column.name === 'Em Execução').count, 0);
    assert.equal(board.columns.find((column) => column.name === 'Revisão de Código').count, 0);
    assert.equal(board.columns.find((column) => column.name === 'Concluído').count, 1);
    assert.equal(board.unplaced.length, 2);
    assert.match(board.unplaced[0].reason, /4 colunas/);
    assert.equal(board.sharedStates.some((entry) => entry.state === 'Doing' && entry.columns.length === 4), true);
  });

  test('a issue no quadro conta as tasks que apontam para ela', () => {
    const report = buildBoardReport({
      boards: [issues],
      columnFieldLoaded: true,
      items: [
        item({ id: 1, state: 'Doing', boardColumn: 'Em Execução' }),
        item({ id: 2, type: 'Task', state: 'To Do', parentId: 1 }),
        item({ id: 3, type: 'Task', state: 'Doing', parentId: 1 }),
        item({ id: 4, type: 'Task', state: 'To Do', parentId: 99 }),
      ],
    });
    const card = report.boards[0].columns.find((column) => column.name === 'Em Execução').items[0];
    assert.equal(card.taskCount, 2);
    assert.equal(report.outside.length, 3);
  });

  test('usa a coluna oficial quando o mesmo estado cabe em várias', () => {
    const report = buildBoardReport({
      boards: [issues],
      columnFieldLoaded: true,
      items: [
        item({ id: 1, state: 'Doing', boardColumn: 'Revisão de Código' }),
        item({ id: 2, state: 'Doing', boardColumn: 'Testes Funcionais' }),
        item({ id: 3, state: 'Doing', boardColumn: 'Em Execução' }),
        item({ id: 4, state: 'To Do', boardColumn: 'Backlog' }),
        item({ id: 5, state: 'Done', boardColumn: 'Concluído' }),
        item({ id: 6, type: 'Task', state: 'To Do', boardColumn: null }),
      ],
    });

    const board = report.boards[0];
    assert.equal(board.columns.find((column) => column.name === 'Revisão de Código').count, 1);
    assert.equal(board.columns.find((column) => column.name === 'Testes Funcionais').count, 1);
    assert.equal(board.columns.find((column) => column.name === 'Em Execução').count, 1);
    assert.equal(board.columns.find((column) => column.name === 'Bloqueado').count, 0);
    assert.equal(board.columns.find((column) => column.name === 'A Fazer').count, 0);
    assert.equal(board.columns.find((column) => column.name === 'Backlog').count, 1);
    assert.equal(board.columns.find((column) => column.name === 'Concluído').count, 1);
    assert.equal(board.unplaced.length, 0);
    assert.equal(report.outside.length, 1);
    assert.equal(report.outside[0].type, 'Task');
  });

  test('preserva a ordem, o limite e não reparte o item em duas colunas', () => {
    const report = buildBoardReport({
      boards: [issues],
      columnFieldLoaded: true,
      now: '2026-12-11T15:00:00Z',
      items: [
        item({
          id: 1,
          state: 'Doing',
          boardColumn: 'Revisão de Código',
          assigneeKey: '__unassigned__',
          assignee: 'Não atribuído',
          azureStateCategory: 'InProgress',
          changedDate: '2026-10-01T15:00:00Z',
          priority: 2,
          tags: ['ldap'],
        }),
        item({ id: 2, type: 'Task', state: 'To Do', boardColumn: null, azureStateCategory: 'Proposed' }),
      ],
    });
    const board = report.boards[0];
    assert.deepEqual(board.columns.map((column) => column.name), [
      'Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Revisão de Código', 'Testes Funcionais', 'Concluído',
    ]);
    assert.equal(board.columns.find((column) => column.name === 'Revisão de Código').count, 1);
    assert.equal(board.columns.filter((column) => column.items.some((entry) => entry.id === 1)).length, 1);
    assert.equal(board.total, 1);
    assert.equal(report.outside.length, 1);
    assert.equal(board.kpis.review.value, 1);
    assert.equal(board.kpis.blocked.value, 0);
    assert.equal(board.kpis.blocked.availability, 'available');
    assert.equal(board.kpis.inProgress.value, 1);
    assert.equal(board.kpis.stale.value, 1);
    assert.equal(board.kpis.unassigned.value, 1);
    assert.match(board.kpis.notes.join(' '), /Revisão de Código/);
    assert.equal(board.columns.find((column) => column.name === 'A Fazer').itemLimit, null);
  });

  test('board sem coluna de revisão não recebe essa conta como zero', () => {
    const report = buildBoardReport({
      boards: [{
        id: 'epics',
        name: 'Epics',
        team: 'Outro time',
        columns: [
          { name: 'To Do', columnType: 'incoming', itemLimit: 0, stateMappings: { Epic: 'To Do' } },
          { name: 'Doing', columnType: 'inProgress', itemLimit: 5, stateMappings: { Epic: 'Doing' } },
          { name: 'Done', columnType: 'outgoing', itemLimit: 0, stateMappings: { Epic: 'Done' } },
        ],
        rows: [{ id: 'lane', name: '' }],
        cardFields: [],
      }],
      columnFieldLoaded: true,
      items: [item({ id: 1, type: 'Epic', state: 'Doing', boardColumn: 'Doing' })],
    });
    const board = report.boards[0];
    assert.equal(board.kpis.review.availability, 'missing_field');
    assert.equal(board.kpis.review.value, null);
    assert.equal(board.kpis.testing.availability, 'missing_field');
    assert.equal(board.columns.find((column) => column.name === 'Doing').itemLimit, 5);
    assert.equal(board.notes.some((note) => /raia/i.test(note)), false);
  });

  test('usa o campo de coluna do board quando ele vem no item', () => {
    const report = buildBoardReport({
      items: [item({
        id: 9,
        state: 'Doing',
        boardColumn: 'Em Execução',
        boardFields: { 'WEF_TEST_Kanban.Column': 'Bloqueado' },
      })],
      boards: [{
        id: 'issues',
        name: 'Issues',
        team: 'Time',
        columnField: 'WEF_TEST_Kanban.Column',
        columns: issues.columns,
      }],
      columnFieldLoaded: true,
    });
    const board = report.boards[0];
    assert.deepEqual(board.columns.find((column) => column.name === 'Bloqueado').items.map((entry) => entry.id), [9]);
    assert.equal(board.columns.find((column) => column.name === 'Em Execução').count, 0);
    assert.match(report.explanation, /campo declarado/);
  });

  test('campo de coluna vazio não escolhe a primeira coluna do estado', () => {
    const report = buildBoardReport({
      items: [item({
        id: 10,
        state: 'Doing',
        boardFields: { 'WEF_TEST_Kanban.Column': null },
      })],
      boards: [{
        id: 'issues',
        name: 'Issues',
        team: 'Time',
        columnField: 'WEF_TEST_Kanban.Column',
        columns: issues.columns,
      }],
      columnFieldLoaded: true,
    });
    assert.equal(report.boards[0].unplaced[0].id, 10);
    assert.equal(report.boards[0].columns.every((column) => column.count === 0), true);
  });

  test('guarda raia, divisão e o backlog quando o nome coincide com o da equipe', () => {
    const report = buildBoardReport({
      items: [item({
        id: 11,
        state: 'Doing',
        boardFields: {
          'WEF_TEST_Kanban.Column': 'Em Execução',
          'WEF_TEST_Kanban.Lane': 'Urgente',
          'WEF_TEST_Kanban.Column.Done': true,
        },
      })],
      boards: [{
        id: 'issues',
        name: 'Issues',
        team: 'Equipe',
        columnField: 'WEF_TEST_Kanban.Column',
        rowField: 'WEF_TEST_Kanban.Lane',
        doneField: 'WEF_TEST_Kanban.Column.Done',
        rows: [{ id: 'lane', name: 'Urgente' }],
        columns: [{
          name: 'Em Execução',
          columnType: 'inProgress',
          itemLimit: 5,
          isSplit: true,
          stateMappings: { Issue: 'Doing' },
        }],
      }],
      configuration: {
        teams: [{
          name: 'Equipe',
          backlogs: { values: [{ name: 'Issues', type: 'requirement', workItemTypes: ['Issue'] }] },
        }],
      },
    });
    const board = report.boards[0];
    const column = board.columns[0];
    assert.equal(column.isSplit, true);
    assert.equal(column.items[0].lane, 'Urgente');
    assert.equal(column.items[0].columnDone, true);
    assert.equal(board.backlog.name, 'Issues');
    assert.deepEqual(board.backlog.workItemTypes, ['Issue']);
  });

  test('não associa backlog quando o nome do board é outro', () => {
    const report = buildBoardReport({
      items: [],
      boards: [{
        id: 'epics',
        name: 'Epics',
        team: 'Equipe',
        columns: [{ name: 'To Do', columnType: 'incoming', stateMappings: { Epic: 'To Do' } }],
      }],
      configuration: {
        teams: [{ name: 'Equipe', backlogs: { values: [{ name: 'Issues', type: 'requirement', workItemTypes: ['Issue'] }] } }],
      },
    });
    assert.equal(report.boards[0].backlog, null);
  });

  test('board ausente não vira lista zerada', () => {
    const missing = buildBoardReport({ items: [item({ id: 1, state: 'Doing' })], boards: null });
    assert.equal(missing.availability, 'missing_field');
    assert.equal(missing.boards.length, 0);
  });
});
