const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { buildDashboard } = require('../src/domain/dashboard');

describe('dashboard', () => {
  test('conta projetos, abertos, concluídos e distribuições reais', () => {
    const dashboard = buildDashboard(
      [{ name: 'Alpha' }, { name: 'Beta' }],
      [
        { state: 'Active', azureStateCategory: 'InProgress', stateCategory: 'open', type: 'Bug', project: 'Alpha' },
        { state: 'Done', azureStateCategory: 'Proposed', stateCategory: 'open', type: 'Demanda Interna', project: 'Alpha' },
        { state: 'Closed', azureStateCategory: 'Completed', stateCategory: 'completed', type: 'User Story', project: 'Beta' },
        { state: 'Removed', azureStateCategory: 'Removed', stateCategory: 'removed', type: 'Task', project: 'Beta' },
        { state: 'Custom', azureStateCategory: null, stateCategory: 'unknown', type: 'Task', project: 'Beta' },
      ],
    );

    assert.equal(dashboard.totals.projects, 2);
    assert.equal(dashboard.totals.workItems, 5);
    assert.equal(dashboard.totals.open, 2);
    assert.equal(dashboard.totals.completed, 1);
    assert.equal(dashboard.totals.removed, 0);
    assert.equal(dashboard.totals.unknown, 0);
    assert.equal(dashboard.categories.Proposed.value, 1);
    assert.equal(dashboard.categories.InProgress.value, 1);
    assert.equal(dashboard.categories.Completed.value, 1);
    assert.match(dashboard.pendingDefinition, /não iniciadas/);
    assert.equal(dashboard.byType.find((entry) => entry.label === 'Demanda Interna').count, 1);
    assert.equal(dashboard.byProject.find((entry) => entry.label === 'Alpha').count, 2);
  });
});
