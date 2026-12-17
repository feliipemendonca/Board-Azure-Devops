const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { standardColumnKey, isStandardBoard } = require('../src/domain/boardColumns');
const { buildManagement } = require('../src/domain/managementReport');

const STANDARD = ['Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Revisão de Código', 'Testes Funcionais', 'Concluído'];

describe('padrão das colunas dos quadros', () => {
  test('reconhece as grafias reais dos projetos da organização', () => {
    assert.equal(standardColumnKey('Revisão de código'), 'review');
    assert.equal(standardColumnKey('Revisão de Código'), 'review');
    assert.equal(standardColumnKey('Concluido'), 'done');
    assert.equal(standardColumnKey('Concluídos'), 'done');
    assert.equal(standardColumnKey('Bloquado'), 'blocked');
    assert.equal(standardColumnKey('A Fazer'), 'todo');
    assert.equal(standardColumnKey('Testes Funcionais'), 'testing');
    assert.equal(standardColumnKey('To Do'), null);
    assert.equal(standardColumnKey('Doing'), null);
    assert.equal(standardColumnKey(''), null);
  });

  test('quadro de Epics e Features não é o quadro do time', () => {
    assert.equal(isStandardBoard(STANDARD.map((name) => ({ name }))), true);
    assert.equal(isStandardBoard(['To Do', 'Doing', 'Done'].map((name) => ({ name }))), false);
    assert.equal(isStandardBoard(['New', 'Active', 'Resolved', 'Closed'].map((name) => ({ name }))), false);
  });

  test('os totais somam a mesma coluna com grafias diferentes e mantêm os nomes reais', () => {
    const board = (id, names, type = 'Issue') => ({
      id,
      name: type === 'Epic' ? 'Epics' : 'Issues',
      team: 'Time',
      columns: names.map((name, index) => ({
        name,
        columnType: index === 0 ? 'incoming' : (index === names.length - 1 ? 'outgoing' : 'inProgress'),
        stateMappings: { [type]: name },
      })),
    });
    const item = (id, project, type, state) => ({
      id, project, type, state, title: `Item ${id}`, assignee: 'Ana', assigneeKey: 'ana',
      azureStateCategory: 'InProgress', changedDate: '2026-12-01T00:00:00Z', createdDate: '2026-12-01T00:00:00Z',
    });
    const result = buildManagement({
      projects: [{ name: 'Alpha' }, { name: 'Beta' }],
      workItems: [
        item(1, 'Alpha', 'Issue', 'Revisão de código'),
        item(2, 'Beta', 'Issue', 'Revisão de Código'),
        item(3, 'Beta', 'Issue', 'Bloquado'),
        item(4, 'Beta', 'Epic', 'Doing'),
      ],
      presence: { Alpha: 1, Beta: 3 },
      boards: {
        Alpha: [board('a', ['Backlog', 'A Fazer', 'Em Execução', 'Bloqueado', 'Revisão de código', 'Testes Funcionais', 'Concluido'])],
        Beta: [
          board('b', ['Backlog', 'A Fazer', 'Em Execução', 'Bloquado', 'Revisão de Código', 'Testes Funcionais', 'Concluídos']),
          board('e', ['To Do', 'Doing', 'Done'], 'Epic'),
        ],
      },
    });
    const review = result.boardColumns.find((column) => column.standard === 'review');
    assert.equal(review.name, 'Revisão de Código');
    assert.equal(review.count, 2);
    assert.deepEqual(review.names.sort(), ['Revisão de Código', 'Revisão de código']);
    assert.equal(result.boardColumns.find((column) => column.standard === 'blocked').count, 1);
    assert.deepEqual(result.boardColumns.slice(0, 7).map((column) => column.standard), ['backlog', 'todo', 'doing', 'blocked', 'review', 'testing', 'done']);
    assert.equal(result.boardColumns.find((column) => column.name === 'Doing').standard, null);
    const beta = result.projects.find((project) => project.name === 'Beta').boards.boards;
    assert.deepEqual(beta.map((entry) => entry.standard), [true, false]);
  });
});
