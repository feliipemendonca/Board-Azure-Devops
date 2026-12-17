process.env.LOG_LEVEL = 'error';

const assert = require('node:assert/strict');
const { beforeEach, describe, test } = require('node:test');
const store = require('../src/store/memoryStore');
const { runSync, startSync, waitForSync, resetSyncLock } = require('../src/services/sync/syncService');

const alpha = {
  id: 'p1',
  name: 'Alpha',
  description: 'Projeto alpha',
  state: 'wellFormed',
  visibility: 'private',
  revision: 1,
  lastUpdateTime: '2026-01-01T00:00:00Z',
  apiUrl: 'https://dev.azure.com/AzureDevOps/_apis/projects/p1',
};

const beta = {
  id: 'p2',
  name: 'Beta',
  description: '',
  state: 'wellFormed',
  visibility: 'private',
  revision: 1,
  lastUpdateTime: null,
  apiUrl: '',
};

function rawItem(id, projectName, type) {
  return {
    id,
    rev: 1,
    fields: {
      'System.Title': `Item ${id}`,
      'System.WorkItemType': type,
      'System.State': 'New',
      'System.TeamProject': projectName,
      'System.IterationPath': projectName,
      'System.CreatedDate': '2026-01-02T12:00:00Z',
      'System.ChangedDate': '2026-01-03T12:00:00Z',
    },
  };
}

describe('sincronização', () => {
  beforeEach(() => {
    store.resetMemoryStore();
    resetSyncLock();
    delete process.env.AZURE_DEVOPS_PAT;
  });

  test('grava tipos reais, inclusive personalizados, e preserva item sem sprint', async () => {
    const status = await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [10, 11],
      getWorkItemsByIds: async () => ({
        items: [
          rawItem(10, 'Alpha', 'Product Backlog Item'),
          rawItem(11, 'Alpha', 'Demanda Interna'),
        ],
        missingIds: [],
        dropped: [],
        fieldMode: 'full',
      }),
    });

    assert.equal(status.state, 'success');
    assert.equal(status.workItemsLoaded, 2);
    assert.deepEqual(store.getWorkItems().map((item) => item.type), ['Product Backlog Item', 'Demanda Interna']);
    assert.equal(store.getWorkItems()[0].sprint, null);
    assert.equal(store.getWorkItems()[0].stateCategory, 'unknown');
    assert.equal(store.getProjects()[0].description, 'Projeto alpha');
  });

  test('não consulta categorias nem lotes quando o projeto não tem work items', async () => {
    let categories = 0;
    let batches = 0;
    await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [],
      getWorkItemsByIds: async () => {
        batches += 1;
        return { items: [], fields: [] };
      },
      listStateCategories: async () => {
        categories += 1;
        return new Map();
      },
    });

    assert.equal(categories, 0);
    assert.equal(batches, 0);
  });

  test('descobre repositório em projeto sem work items', async () => {
    await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [],
      listBoards: async () => [],
      client: {
        async get(url) {
          assert.match(url, /\/_apis\/git\/repositories$/);
          return { data: { value: [{ id: 'r1', name: 'app', webUrl: 'https://dev.azure.com/AzureDevOps/Alpha/_git/app' }] }, headers: {} };
        },
      },
    });

    assert.equal(store.getRepositories().Alpha.items[0].name, 'app');
    assert.equal(store.getStatus().diagnostics.context.repositories, 1);
  });

  test('lê os boards mesmo quando o projeto não tem work items', async () => {
    await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [],
      listBoards: async () => [{
        id: 'issues',
        name: 'Issues',
        team: 'Alpha Team',
        columns: [{ name: 'Backlog', columnType: 'incoming', stateMappings: { Issue: 'To Do' } }],
      }],
    });

    assert.equal(store.getBoards().Alpha[0].name, 'Issues');
    assert.equal(store.getWorkItems().length, 0);
  });

  test('persiste a categoria oficial e a cobertura dos campos opcionais lidos', async () => {
    const source = rawItem(10, 'Alpha', 'Bug');
    source.fields['Microsoft.VSTS.Scheduling.DueDate'] = '2026-12-20T15:00:00Z';
    source.fields['Microsoft.VSTS.CMMI.Blocked'] = 'Yes';

    await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [10],
      getWorkItemsByIds: async () => ({
        items: [source],
        missingIds: [],
        dropped: ['Microsoft.VSTS.Scheduling.TargetDate'],
        fieldMode: 'reduced',
        fields: [
          'Microsoft.VSTS.Scheduling.DueDate',
          'Microsoft.VSTS.Common.ClosedDate',
          'Microsoft.VSTS.CMMI.Blocked',
        ],
      }),
      listStateCategories: async () => new Map([['Bug\0New', 'Proposed']]),
    });

    const stored = store.getWorkItems()[0];
    const coverage = store.getFieldCoverage().Alpha;
    assert.equal(stored.azureStateCategory, 'Proposed');
    assert.equal(stored.dueDate, '2026-12-20T15:00:00Z');
    assert.equal(stored.blocked, true);
    assert.equal(coverage.dueDate, true);
    assert.equal(coverage.targetDate, false);
    assert.equal(coverage.closedDate, true);
    assert.equal(coverage.blocked, true);
  });

  test('aplica a categoria oficial do par tipo e status', async () => {
    await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [10],
      getWorkItemsByIds: async () => ({
        items: [rawItem(10, 'Alpha', 'Bug')],
        missingIds: [],
        dropped: [],
        fieldMode: 'full',
      }),
      listStateCategories: async () => new Map([['Bug\0New', 'Proposed']]),
    });

    const item = store.getWorkItems()[0];
    assert.equal(item.azureStateCategory, 'Proposed');
    assert.equal(item.stateCategory, 'open');
  });

  test('conclui parcialmente e segue para o próximo projeto', async () => {
    const status = await runSync({
      listProjects: async () => [alpha, beta],
      listWorkItemIds: async (_client, name) => {
        if (name === 'Beta') {
          const error = new Error('sem permissão');
          error.status = 403;
          throw error;
        }
        return [10];
      },
      getWorkItemsByIds: async () => ({
        items: [rawItem(10, 'Alpha', 'Bug')],
        missingIds: [],
        dropped: [],
        fieldMode: 'full',
      }),
    });

    assert.equal(status.state, 'partial');
    assert.equal(status.errors[0].project, 'Beta');
    assert.equal(store.getWorkItems().length, 1);
    assert.equal(store.getProjects().length, 2);
  });

  test('mantém o snapshot anterior quando todos os projetos falham', async () => {
    store.replaceSnapshot({
      projects: [alpha],
      workItems: [{ id: 1, title: 'Antigo', project: 'Alpha' }],
      syncedAt: '2026-01-01T00:00:00Z',
    });

    const status = await runSync({
      listProjects: async () => [alpha, beta],
      listWorkItemIds: async () => {
        throw new Error('falha geral');
      },
      getWorkItemsByIds: async () => ({ items: [] }),
    });

    assert.equal(status.state, 'error');
    assert.match(status.message, /mantidos/);
    assert.equal(store.getWorkItems()[0].title, 'Antigo');
    assert.equal(store.getLastSyncAt(), '2026-01-01T00:00:00Z');
  });

  test('mantém a configuração anterior quando a leitura nova falha', async () => {
    store.replaceSnapshot({
      projects: [alpha],
      workItems: [],
      syncedAt: '2026-01-01T00:00:00Z',
      boards: { Alpha: [{ id: 'old', name: 'Antigo', team: 'Alpha Team', columns: [] }] },
      configurations: { Alpha: { teams: [{ name: 'Alpha Team' }] } },
    });

    const status = await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [10],
      getWorkItemsByIds: async () => ({
        items: [rawItem(10, 'Alpha', 'Issue')],
        missingIds: [],
        dropped: [],
        fieldMode: 'full',
        fields: [],
      }),
      listConfiguration: async () => {
        const error = new Error('tempo esgotado');
        error.status = 503;
        throw error;
      },
    });

    assert.equal(status.state, 'partial');
    assert.match(status.errors[0].message, /mantida/);
    assert.equal(store.getBoards().Alpha[0].name, 'Antigo');
    assert.equal(store.getConfigurations().Alpha.teams[0].name, 'Alpha Team');
    assert.equal(store.getWorkItems()[0].type, 'Issue');
  });

  test('impede uma segunda sincronização simultânea', async () => {
    process.env.AZURE_DEVOPS_PAT = 'token-de-teste';
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });

    const first = startSync(() => gate);
    assert.equal(first.state, 'running');
    await assert.rejects(
      async () => startSync(() => Promise.resolve()),
      (error) => error.status === 409,
    );

    release();
    await waitForSync();
    assert.equal(store.getStatus().state, 'running');
  });

  test('falha transitória do contexto preserva comentários e repositórios anteriores', async () => {
    store.replaceSnapshot({
      projects: [alpha],
      workItems: [{
        id: 10,
        rev: 2,
        project: 'Alpha',
        title: 'Antigo',
        type: 'Bug',
        comments: { status: 'available', items: [{ id: 1, text: 'Antigo' }] },
      }],
      syncedAt: '2026-01-01T00:00:00Z',
      repositories: { Alpha: { status: 'available', items: [{ id: 'r1', name: 'app' }] } },
    });

    const status = await runSync({
      listProjects: async () => [alpha],
      listWorkItemIds: async () => [10],
      getWorkItemsByIds: async () => ({
        items: [rawItem(10, 'Alpha', 'Bug')],
        missingIds: [],
        dropped: [],
        fieldMode: 'full',
      }),
      attachContext: async () => {
        const error = new Error('tempo esgotado');
        error.status = 502;
        throw error;
      },
    });

    assert.equal(status.state, 'partial');
    assert.equal(store.getWorkItem(10).comments.items[0].text, 'Antigo');
    assert.equal(store.getRepositories().Alpha.items[0].name, 'app');
  });

  test('não grava o token na mensagem de erro', async () => {
    process.env.AZURE_DEVOPS_PAT = 'super-secret-token-value';
    const status = await runSync({
      listProjects: async () => {
        throw new Error('falha com super-secret-token-value');
      },
    });

    assert.equal(JSON.stringify(status).includes('super-secret-token-value'), false);
    assert.match(JSON.stringify(status), /REDACTED/);
  });
});
