const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { listProjectConfiguration } = require('../src/services/azure/configurationService');

function mockClient(routes) {
  return {
    async get(path, config) {
      const version = config?.params?.['api-version'];
      const route = routes.find((entry) => path.includes(entry.path) && (!entry.version || entry.version === version));
      if (!route) {
        const error = new Error(`rota ausente ${path}`);
        error.status = 404;
        throw error;
      }
      if (route.status) {
        const error = new Error(route.message || 'falha');
        error.status = route.status;
        throw error;
      }
      return { status: 200, data: route.data, headers: {} };
    },
  };
}

function baseRoutes(processName, processId) {
  return [
    { path: '/members', data: { value: [
      { identity: { displayName: 'Ana Lima', uniqueName: 'ana@example.com' } },
      { identity: { displayName: 'Bruno Dias', uniqueName: 'bruno@example.com' } },
    ] } },
    { path: '/workItems', data: { workItems: [{ target: { id: 3 } }] } },
    { path: '/workitems', data: { workItemRelations: [{ rel: null, target: { id: 4 } }, { rel: 'System.LinkTypes.Hierarchy-Forward', source: { id: 4 }, target: { id: 8 } }] } },
    { path: '/teamfieldvalues', data: { field: { referenceName: 'System.AreaPath' }, defaultValue: 'Projeto', values: [{ value: 'Projeto', includeChildren: false }] } },
    { path: '/iterations', data: { value: [{ id: 'i1', name: 'Sprint atual', path: 'Projeto\\Sprint atual', attributes: { timeFrame: 'current' } }] } },
    { path: '/backlogs', data: { value: [{ id: 'Microsoft.RequirementCategory', name: 'Issues', rank: 2, type: 'requirement', isHidden: false, workItemTypes: [{ name: 'Issue' }], workItemCountLimit: 1000, columnFields: [], addPanelFields: [] }] } },
    { path: '/teamsettings', data: { bugsBehavior: 'off', backlogVisibilities: { 'Microsoft.RequirementCategory': true }, workingDays: ['monday'], defaultIterationMacro: '@currentIteration' } },
    { path: '/taskboardcolumns', version: '7.1-preview.1', data: { columns: [], isCustomized: false, isValid: true } },
    { path: '/workitemtypes', data: { value: [{ name: 'Issue', referenceName: 'Microsoft.VSTS.WorkItemTypes.Issue', states: [{ name: 'To Do', category: 'Proposed' }, { name: 'Doing', category: 'InProgress' }, { name: 'Done', category: 'Completed' }] }] } },
    { path: '/_apis/work/processes/legado', status: 404, message: 'processo legado ausente' },
    { path: `/_apis/work/processes/${processId}`, data: { typeId: processId, name: processName, customizationType: 'system' } },
    { path: '/properties', data: { value: [
      { name: 'System.Process Template', value: 'Scrum' },
      { name: 'System.CurrentProcessTemplateId', value: 'legado' },
    ] } },
    { path: '/teams', data: { value: [{ id: 't1', name: 'Equipe Dinâmica' }] } },
    { path: '/_apis/projects/p1', data: { id: 'p1', name: 'Projeto', defaultTeam: { id: 't1', name: 'Equipe Dinâmica' }, capabilities: { processTemplate: { templateName: processName, templateTypeId: processId } } } },
  ];
}

const project = { id: 'p1', name: 'Projeto' };

describe('configuração dinâmica do projeto', () => {
  test('confirma o processo pela API e preserva colunas próprias do board', async () => {
    const boards = [{
      id: 'b1',
      name: 'Fluxo próprio',
      team: 'Equipe Dinâmica',
      columnField: 'WEF_X_Kanban.Column',
      columns: [{ name: 'Pronto para Iniciar', columnType: 'incoming', itemLimit: 0, stateMappings: { 'User Story': 'New' } }],
    }];
    const config = await listProjectConfiguration(
      mockClient(baseRoutes('Agile', 'agile-id')),
      project,
      { listBoards: async () => boards },
    );

    assert.equal(config.process.confirmed.name, 'Agile');
    assert.equal(config.process.declaredName, 'Scrum');
    assert.equal(config.process.diverges, true);
    assert.equal(config.process.declaredStatus, 'unavailable');
    assert.equal(config.boards[0].columns[0].name, 'Pronto para Iniciar');
    assert.equal(config.teams[0].isDefault, true);
    assert.equal(config.teams[0].memberCount, 2);
    assert.equal(config.teams[0].members.length, 2);
    assert.equal(config.teams[0].members[0].key, 'ana@example.com');
    assert.equal(config.teams[0].members[0].name, 'Ana Lima');
    assert.equal(config.teams[0].taskboard.status, 'not_customized');
    assert.equal(config.teams[0].taskboard.columns.length, 0);
    assert.equal(config.teams[0].backlogs.values[0].workItemTypes[0], 'Issue');
    assert.deepEqual(config.teams[0].iterationRelations[0].relations.map((entry) => entry.target), [4, 8]);
    assert.equal(config.workItemTypes.values[0].states[2].category, 'Completed');
  });

  test('taskboard indisponível não apaga o restante da equipe', async () => {
    const routes = baseRoutes('Basic', 'basic-id').map((route) => (
      route.path === '/taskboardcolumns' ? { ...route, status: 404, message: 'controller ausente' } : route
    ));
    const config = await listProjectConfiguration(mockClient(routes), project, { listBoards: async () => [] });
    assert.equal(config.teams[0].taskboard.status, 'unavailable');
    assert.equal(config.teams[0].taskboard.columns, null);
    assert.equal(config.teams[0].settings.bugsBehavior, 'off');
    assert.equal(config.boards.length, 0);
    assert.equal(config.teamStatus, 'available');
  });

  test('falha ao ler os boards não substitui a configuração por uma lista vazia', async () => {
    await assert.rejects(
      () => listProjectConfiguration(mockClient(baseRoutes('Basic', 'basic-id')), project, {
        listBoards: async () => {
          const error = new Error('boards indisponíveis');
          error.status = 503;
          throw error;
        },
      }),
      (error) => error.status === 503,
    );
  });
});
