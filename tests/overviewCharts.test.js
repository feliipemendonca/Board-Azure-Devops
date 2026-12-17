const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { buildManagement } = require('../src/domain/managementReport');
const { buildOverviewCharts } = require('../src/domain/overviewCharts');
const { boardPlacement } = require('../src/domain/boardReport');

const TEAM_COLUMNS = ['Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Revisão de Código', 'Testes Funcionais', 'Concluído'];

// Quadro do time: o item cai na coluna pelo System.BoardColumn (item.boardColumn).
function teamBoard(id = 'issues', names = TEAM_COLUMNS) {
  return {
    id,
    name: 'Issues',
    team: 'Time',
    columns: names.map((name, index) => ({
      name,
      columnType: index === 0 ? 'incoming' : (index === names.length - 1 ? 'outgoing' : 'inProgress'),
      stateMappings: { Issue: index === names.length - 1 ? 'Done' : (index === 0 ? 'To Do' : 'Doing') },
    })),
  };
}

function placer(boards) {
  return (item) => boardPlacement(item, boards[item.project] || [], true);
}

function issue(overrides) {
  const item = {
    id: overrides.id,
    type: overrides.type || 'Issue',
    state: Object.hasOwn(overrides, 'state') ? overrides.state : 'New',
    azureStateCategory: overrides.azureStateCategory || 'Proposed',
    project: overrides.project || 'Alpha',
    assignee: overrides.assignee || 'Ana Lima',
    assigneeKey: overrides.assigneeKey || 'ana@example.com',
    blocked: overrides.blocked ?? false,
    boardColumn: Object.hasOwn(overrides, 'boardColumn') ? overrides.boardColumn : 'Backlog',
  };
  if (Object.hasOwn(overrides, 'blockedState')) item.blockedState = overrides.blockedState;
  return item;
}

function charts(workItems, options = {}) {
  const boards = options.boards || { Alpha: [teamBoard('a')], Beta: [teamBoard('b')] };
  return buildOverviewCharts({
    boards,
    placementOf: placer(boards),
    workItems,
    projects: options.projects || [{ name: 'Alpha', pending: { availability: 'available', value: 0 } }],
    configurations: options.configurations || {},
    fieldCoverage: options.fieldCoverage || {
      Alpha: { blocked: true },
      Beta: { blocked: true },
    },
  });
}

function point(series, key) {
  return series.points.find((entry) => entry.key === key || entry.label === key);
}

describe('gráficos da visão geral', () => {
  test('conta Issues pelo responsável', () => {
    const result = charts([
      issue({ id: 1 }),
      issue({ id: 2 }),
      issue({ id: 3, assignee: 'Bruno Dias', assigneeKey: 'bruno@example.com' }),
    ]);

    assert.equal(result.byAssignee.total, 3);
    assert.equal(point(result.byAssignee, 'ana@example.com').count, 2);
    assert.equal(point(result.byAssignee, 'ana@example.com').label, 'Ana Lima');
    assert.equal(point(result.byAssignee, 'bruno@example.com').count, 1);
  });

  test('inclui membro de equipe sem Issue, com zero', () => {
    const result = charts([
      issue({ id: 1 }),
    ], {
      configurations: {
        Alpha: {
          teams: [{
            name: 'Time A',
            members: [
              { key: 'ana@example.com', name: 'Ana Lima' },
              { key: 'carla@example.com', name: 'Carla Souza' },
            ],
          }],
        },
      },
    });

    const carla = point(result.byAssignee, 'carla@example.com');
    assert.equal(result.byAssignee.roster, 'available');
    assert.equal(carla.label, 'Carla Souza');
    assert.equal(carla.count, 0);
    assert.equal(carla.empty, true);
  });

  test('agrupa Issue sem responsável à parte dos membros', () => {
    const result = charts([
      issue({ id: 1 }),
      issue({
        id: 2,
        assignee: 'Não atribuído',
        assigneeKey: '__unassigned__',
      }),
    ], {
      configurations: {
        Alpha: {
          teams: [{
            members: [{ key: 'ana@example.com', name: 'Ana Lima' }],
          }],
        },
      },
    });

    const unassigned = point(result.byAssignee, '__unassigned__');
    assert.equal(unassigned.label, 'Não atribuído');
    assert.equal(unassigned.count, 1);
    assert.equal(unassigned.unassigned, true);
    assert.equal(point(result.byAssignee, 'ana@example.com').count, 1);
  });

  test('deixa Task, Epic, Feature e User Story fora da conta de Issues', () => {
    const result = charts([
      issue({ id: 1, state: 'Doing' }),
      issue({ id: 2, type: 'Task', state: 'To Do' }),
      issue({ id: 3, type: 'Epic', state: 'Active' }),
      issue({ id: 4, type: 'Feature', state: 'New' }),
      issue({ id: 5, type: 'User Story', state: 'Resolved' }),
    ]);

    assert.equal(result.byAssignee.total, 1);
    assert.equal(result.byState.total, 1);
    assert.deepEqual(result.byState.points.map((entry) => entry.label), ['Doing']);
  });

  test('distribui Issues pelos estados reais, sem fundir categorias', () => {
    const result = charts([
      issue({ id: 1, state: 'Doing', azureStateCategory: 'InProgress' }),
      issue({ id: 2, state: 'Doing', azureStateCategory: 'InProgress' }),
      issue({ id: 3, state: 'Active', azureStateCategory: 'InProgress' }),
    ], {
      configurations: {
        Alpha: {
          workItemTypes: {
            status: 'available',
            values: [{
              name: 'Issue',
              states: [{ name: 'Doing', category: 'InProgress', color: '007acc' }],
            }],
          },
        },
      },
    });

    assert.equal(result.byState.total, 3);
    assert.equal(point(result.byState, 'Doing').count, 2);
    assert.equal(point(result.byState, 'Doing').percent, 66.7);
    assert.equal(point(result.byState, 'Doing').color, '#007ACC');
    assert.equal(point(result.byState, 'Active').count, 1);
    assert.equal(point(result.byState, 'Active').percent, 33.3);
    assert.equal(result.byState.points.some((entry) => entry.label === 'InProgress'), false);
  });

  test('conta como impedida a Issue na coluna Bloqueado do quadro, não pelo nome do estado nem pelo campo', () => {
    const result = charts([
      issue({ id: 1, state: 'Doing', boardColumn: 'Bloqueado' }),
      issue({ id: 2, state: 'Bloqueado', boardColumn: 'Em Execução', blocked: true, blockedState: 'yes' }),
      issue({ id: 3, state: 'Doing', boardColumn: 'Revisão de Código' }),
      issue({ id: 4, type: 'Task', state: 'Doing', boardColumn: 'Bloqueado' }),
    ]);

    assert.equal(result.impediments.availability, 'available');
    assert.equal(result.impediments.total, 3);
    assert.equal(result.impediments.impeded, 1);
    assert.equal(result.impediments.clear, 2);
    assert.equal(result.impediments.unknown, 0);
    assert.equal(result.impediments.percent, 33.3);
    assert.equal(result.impediments.source, 'Coluna Bloqueado do quadro do time');
  });

  test('aceita a grafia real da coluna (Bloquado) de outro projeto', () => {
    const boards = { Alpha: [teamBoard('a', ['Backlog', 'A Fazer', 'Em Execução', 'Bloquado', 'Revisão de Código', 'Testes Funcionais', 'Concluído'])] };
    const result = charts([issue({ id: 1, boardColumn: 'Bloquado' }), issue({ id: 2 })], { boards });
    assert.equal(result.impediments.impeded, 1);
    assert.equal(result.impediments.clear, 1);
  });

  test('sem coluna Bloqueado nos quadros, o impedimento fica indisponível e não vira zero', () => {
    const boards = { Alpha: [teamBoard('a', ['To Do', 'Doing', 'Done'])] };
    const result = charts([
      issue({ id: 1, boardColumn: 'Doing' }),
      issue({ id: 2, boardColumn: 'To Do' }),
    ], { boards });

    assert.equal(result.impediments.availability, 'missing_field');
    assert.equal(result.impediments.total, 2);
    assert.equal(result.impediments.impeded, null);
    assert.equal(result.impediments.clear, null);
    assert.equal(result.impediments.unknown, 2);
    assert.equal(result.impediments.percent, null);
    assert.match(result.impediments.explanation, /coluna Bloqueado/);
  });

  test('Issue fora do quadro do time não entra no percentual', () => {
    const result = charts([
      issue({ id: 1, boardColumn: 'Bloqueado' }),
      issue({ id: 2, boardColumn: 'A Fazer' }),
      issue({ id: 3, boardColumn: 'Em Execução' }),
      issue({ id: 4, boardColumn: 'Concluído' }),
      issue({ id: 5, boardColumn: 'Coluna removida' }),
    ]);

    assert.equal(result.impediments.availability, 'partial');
    assert.equal(result.impediments.impeded, 1);
    assert.equal(result.impediments.clear, 3);
    assert.equal(result.impediments.unknown, 1);
    assert.equal(result.impediments.percent, 25);
    assert.match(result.impediments.explanation, /não entra no percentual/);
  });

  test('respeita o recorte de projetos já filtrado', () => {
    const result = charts([
      issue({ id: 1, project: 'Alpha' }),
      issue({ id: 2, project: 'Beta', assignee: 'Bruno Dias', assigneeKey: 'bruno@example.com' }),
    ], {
      projects: [{ name: 'Alpha', pending: { availability: 'available', value: 1 } }],
      configurations: {
        Alpha: {
          teams: [{
            members: [
              { key: 'ana@example.com', name: 'Ana Lima' },
              { key: 'carla@example.com', name: 'Carla Souza' },
            ],
          }],
        },
        Beta: {
          teams: [{
            members: [{ key: 'bruno@example.com', name: 'Bruno Dias' }],
          }],
        },
      },
    });

    assert.equal(result.byAssignee.total, 1);
    assert.equal(point(result.byAssignee, 'carla@example.com').count, 0);
    assert.equal(point(result.byAssignee, 'bruno@example.com'), undefined);
    assert.deepEqual(result.pendingByProject.points, [{ label: 'Alpha', count: 1 }]);
  });

  test('não duplica pessoa nem Issue entre equipes e projetos', () => {
    const result = charts([
      issue({ id: 7, project: 'Alpha' }),
      issue({ id: 7, project: 'Beta' }),
      issue({ id: 8, project: 'Beta' }),
    ], {
      projects: [
        { name: 'Alpha', pending: { availability: 'available', value: 1 } },
        { name: 'Beta', pending: { availability: 'available', value: 1 } },
      ],
      configurations: {
        Alpha: {
          teams: [
            { members: [{ key: 'ana@example.com', name: 'Ana Lima' }] },
            { members: [{ key: 'Ana@example.com', name: 'Ana Lima' }] },
          ],
        },
        Beta: {
          teams: [{ members: [{ key: 'ana@example.com', name: 'Ana Lima' }] }],
        },
      },
    });

    const ana = result.byAssignee.points.filter((entry) => entry.key.toLocaleLowerCase('pt-BR') === 'ana@example.com');
    assert.equal(ana.length, 1);
    assert.equal(ana[0].count, 2);
    assert.equal(result.byAssignee.total, 2);
  });

  test('pendentes por projeto preserva a conta existente e os oito maiores', () => {
    const projects = [
      { name: 'Zero', pending: { availability: 'available', value: 0 } },
      { name: 'Vazio', pending: { availability: 'no_items', value: null } },
      ...Array.from({ length: 9 }, (_, index) => ({
        name: `P${index + 1}`,
        pending: { availability: 'available', value: index + 1 },
      })),
    ];
    const result = charts([], { projects });

    assert.equal(result.pendingByProject.hint, 'Pendentes no recorte.');
    assert.equal(result.pendingByProject.points.length, 8);
    assert.equal(result.pendingByProject.points[0].label, 'P9');
    assert.equal(result.pendingByProject.points[0].count, 9);
    assert.equal(result.pendingByProject.points.some((entry) => entry.label === 'P1'), false);
    assert.equal(result.pendingByProject.points.some((entry) => entry.label === 'Zero'), false);
  });

  test('o painel gerencial calcula os gráficos com o recorte já filtrado', () => {
    const result = buildManagement({
      projects: [{ name: 'Alpha' }],
      workItems: [
        issue({ id: 1, state: 'Doing', azureStateCategory: 'InProgress', boardColumn: 'Em Execução' }),
        issue({ id: 2, type: 'Task', boardColumn: 'Bloqueado' }),
      ],
      presence: { Alpha: 2 },
      fieldCoverage: { Alpha: { dueDate: true, targetDate: true, closedDate: true, boardColumn: true } },
      boards: { Alpha: [teamBoard('a')] },
      now: '2026-12-10T15:00:00Z',
      configurations: {
        Alpha: {
          teams: [{
            members: [
              { key: 'ana@example.com', name: 'Ana Lima' },
              { key: 'bia@example.com', name: 'Bia Nunes' },
            ],
          }],
        },
      },
    });

    assert.equal(result.overviewCharts.byAssignee.total, 1);
    assert.equal(point(result.overviewCharts.byAssignee, 'bia@example.com').count, 0);
    assert.equal(result.overviewCharts.byState.points[0].label, 'Doing');
    assert.equal(result.overviewCharts.impediments.clear, 1);
    assert.equal(result.overviewCharts.impediments.impeded, 0);
    assert.equal(result.overviewCharts.pendingByProject.points[0].label, 'Alpha');
    assert.equal(result.overviewCharts.pendingByProject.points[0].count, 1);
  });
});
