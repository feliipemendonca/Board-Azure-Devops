const test = require('node:test');
const assert = require('node:assert/strict');
const { buildWorkItemDetail } = require('../src/domain/workItemDetail');

const item = {
  id: 10,
  title: 'Pai',
  type: 'Issue',
  state: 'Doing',
  azureStateCategory: 'InProgress',
  project: 'Alpha',
  assignee: 'Ana Lima',
  priority: 2,
  storyPoints: null,
  blocked: false,
  parentId: 4,
  rev: 7,
  sprint: 'Sprint 1',
  createdDate: '2026-08-01T12:00:00.000Z',
  dueDate: null,
  targetDate: null,
  boardColumn: 'Coluna antiga',
  boardFields: {
    WEF_X_Kanban_Column: 'Em Execução',
    'Microsoft.VSTS.Scheduling.Effort': '5',
    Custom_Campo: 'Interno',
    Custom_Vazio: '',
  },
};

test('monta relações, coluna e campos preenchidos sem inventar ausência', () => {
  const view = buildWorkItemDetail(item, {
    items: [
      { id: 4, title: 'Épico', type: 'Epic', state: 'To Do' },
      { id: 11, title: 'Filha', type: 'Task', state: 'To Do', parentId: 10, azureStateCategory: 'Proposed' },
      { id: 12, title: 'Outra', type: 'Task', state: 'Done', parentId: 99 },
    ],
    boards: [{ name: 'Issues', columnField: 'WEF_X_Kanban_Column' }],
  });
  assert.equal(view.relations.parent.title, 'Épico');
  assert.deepEqual(view.relations.children.map((entry) => entry.id), [11]);
  assert.equal(view.kanban.column, 'Em Execução');
  assert.equal(view.properties.planning.find((entry) => entry.label === 'Esforço').value, '5');
  assert.equal(view.properties.planning.find((entry) => entry.label === 'Sprint').value, 'Sprint 1');
  assert.equal(view.properties.classification.find((entry) => entry.label === 'Revisão').value, 7);
  assert.equal(view.properties.planning.some((entry) => entry.label === 'Story points'), false);
  assert.equal(view.properties.dates.some((entry) => entry.label === 'Prazo'), false);
  assert.equal(view.properties.classification.some((entry) => entry.label === 'Bloqueio'), false);
  assert.equal(view.properties.classification.find((entry) => entry.label === 'Estado').category, 'InProgress');
  assert.equal(view.relations.children[0].azureStateCategory, 'Proposed');
  assert.equal(view.relations.parent.azureStateCategory, null);
  const guessed = buildWorkItemDetail({ id: 3, state: 'Estranho', azureStateCategory: 'Inventada' });
  assert.equal(guessed.properties.classification.find((entry) => entry.label === 'Estado').category, null);
  assert.deepEqual(view.extraFields, [{ name: 'Custom_Campo', label: 'Custom_Campo', value: 'Interno' }]);
});

test('esforço zero permanece e a ausência não vira zero', () => {
  const present = buildWorkItemDetail({
    id: 1,
    dueDate: '2026-12-20T12:00:00.000Z',
    targetDate: '2026-12-25T12:00:00.000Z',
    blocked: true,
    boardFields: { 'Microsoft.VSTS.Scheduling.Effort': 0 },
  });
  const absent = buildWorkItemDetail({ id: 2, boardFields: {} });
  assert.equal(present.properties.planning.find((entry) => entry.label === 'Esforço').value, '0');
  assert.equal(absent.properties.planning.some((entry) => entry.label === 'Esforço'), false);
  assert.equal(present.properties.dates.filter((entry) => entry.label === 'Prazo' || entry.label === 'Data alvo').length, 2);
  assert.equal(present.properties.classification.find((entry) => entry.label === 'Bloqueio').value, 'Sim');
});

test('pai fora do snapshot fica identificado sem título inventado', () => {
  const view = buildWorkItemDetail(item, { items: [], boards: [] });
  assert.equal(view.relations.parent.id, 4);
  assert.equal(view.relations.parent.inSnapshot, false);
  assert.equal(view.relations.parent.title, null);
  assert.equal(view.kanban, null);
});
