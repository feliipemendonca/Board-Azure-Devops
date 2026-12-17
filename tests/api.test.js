process.env.LOG_LEVEL = 'error';

const assert = require('node:assert/strict');
const { after, before, beforeEach, describe, test } = require('node:test');
const { createApp } = require('../src/app');
const store = require('../src/store/memoryStore');
const { resetSyncLock } = require('../src/services/sync/syncService');

let server;
let base;

function item(overrides) {
  return {
    id: overrides.id,
    rev: 1,
    title: overrides.title,
    type: overrides.type,
    state: overrides.state,
    azureStateCategory: overrides.azureStateCategory || null,
    stateCategory: overrides.stateCategory,
    reason: '',
    project: overrides.project,
    projectId: overrides.projectId,
    assignee: overrides.assignee,
    assigneeEmail: overrides.assigneeEmail || null,
    assigneeKey: overrides.assigneeKey,
    priority: overrides.priority ?? null,
    severity: null,
    storyPoints: null,
    iterationPath: overrides.iterationPath || overrides.project,
    sprint: overrides.sprint ?? null,
    areaPath: overrides.project,
    tags: overrides.tags || [],
    description: overrides.description || '<p>Texto</p><script>alert(1)</script>',
    createdDate: overrides.createdDate,
    changedDate: overrides.changedDate,
    createdBy: 'Ana',
    changedBy: 'Ana',
    parentId: overrides.id === 16 ? 15 : null,
    url: `https://dev.azure.com/AzureDevOps/${encodeURIComponent(overrides.project)}/_workitems/edit/${overrides.id}`,
  };
}

async function request(path, options) {
  const response = await fetch(`${base}${path}`, options);
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  return { status: response.status, body, text };
}

describe('API', () => {
  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  beforeEach(() => {
    store.resetMemoryStore();
    resetSyncLock();
    delete process.env.AZURE_DEVOPS_PAT;
  });

  test('health não expõe o token', async () => {
    process.env.AZURE_DEVOPS_PAT = 'super-secret-token-value';
    const { status, body, text } = await request('/api/health');
    assert.equal(status, 200);
    assert.equal(body.data.status, 'ok');
    assert.equal(body.data.organization, process.env.AZURE_DEVOPS_ORG || 'AzureDevOps');
    assert.equal(body.data.patConfigured, true);
    assert.equal(body.data.apiVersion, process.env.AZURE_DEVOPS_API_VERSION || '7.1');
    assert.equal(text.includes('super-secret-token-value'), false);
    assert.equal(Object.hasOwn(body.data, 'pat'), false);
  });

  test('endpoints de leitura respondem vazio antes da sincronização', async () => {
    const projects = await request('/api/projects');
    const workItems = await request('/api/work-items');
    const filters = await request('/api/filters');
    const dashboard = await request('/api/dashboard');
    const sync = await request('/api/sync');

    assert.equal(projects.status, 200);
    assert.deepEqual(projects.body.data, []);
    assert.equal(workItems.body.pagination.total, 0);
    assert.equal(filters.body.data.dateFields.length, 3);
    assert.equal(dashboard.body.data.totals.workItems, 0);
    assert.equal(sync.body.data.state, 'idle');
  });

  test('sincronização sem token é recusada', async () => {
    const { status, body, text } = await request('/api/sync', { method: 'POST' });
    assert.equal(status, 400);
    assert.match(body.error.message, /Personal Access Token/);
    assert.equal(text.includes('stack'), false);
  });

  test('valida filtros e pagina o snapshot em memória', async () => {
    store.replaceSnapshot({
      projects: [
        {
          id: 'p1', name: 'Alpha', description: 'Descrição real', state: 'wellFormed',
          visibility: 'private', revision: 4, lastUpdateTime: '2026-03-01T12:00:00Z', apiUrl: '',
        },
        {
          id: 'p2', name: 'Beta', description: '', state: 'wellFormed',
          visibility: 'private', revision: 1, lastUpdateTime: null, apiUrl: '',
        },
      ],
      workItems: [
        item({
          id: 15, title: 'Corrigir acesso', type: 'Bug', state: 'Active', azureStateCategory: 'InProgress', stateCategory: 'open',
          project: 'Alpha', projectId: 'p1', assignee: 'Ana Lima', assigneeEmail: 'ana@example.com',
          assigneeKey: 'ana@example.com', priority: 2, tags: ['acesso'],
          createdDate: '2026-01-10T15:00:00Z', changedDate: '2026-03-10T15:00:00Z',
        }),
        item({
          id: 16, title: 'Item de backlog', type: 'Product Backlog Item', state: 'New', azureStateCategory: 'Proposed', stateCategory: 'open',
          project: 'Alpha', projectId: 'p1', assignee: 'Não atribuído', assigneeKey: '__unassigned__',
          createdDate: '2026-01-11T15:00:00Z', changedDate: '2026-01-11T15:00:00Z',
        }),
        item({
          id: 17, title: 'Entrega', type: 'Feature', state: 'Closed', azureStateCategory: 'Completed', stateCategory: 'completed',
          project: 'Beta', projectId: 'p2', assignee: 'Bruno', assigneeKey: 'bruno@example.com',
          priority: 1, sprint: 'Sprint 2', iterationPath: 'Beta\\Sprint 2',
          createdDate: '2026-02-01T15:00:00Z', changedDate: '2026-04-01T15:00:00Z',
        }),
      ],
      syncedAt: '2026-04-02T12:00:00Z',
    });

    const filtered = await request('/api/work-items?project=Alpha&type=Bug&state=Active&assignee=ana%40example.com&dateField=System.ChangedDate&from=2026-03-01&to=2026-03-31&q=acesso&page=1&pageSize=10&sort=id&order=asc');
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.pagination.total, 1);
    assert.equal(filtered.body.data[0].id, 15);
    assert.equal(filtered.body.data[0].descriptionHtml, undefined);

    const invalid = await request('/api/work-items?from=2026-05-01&to=2026-01-01');
    assert.equal(invalid.status, 400);

    const kanban = await request('/api/work-items?format=kanban&project=Alpha');
    assert.equal(kanban.body.data.total, 2);
    assert.equal(kanban.body.data.levels[0].label, 'Quadro do time');
    assert.equal(kanban.body.data.levels[0].columns.at(-1).outside, true);
    assert.equal(kanban.body.data.levels[0].columns.at(-1).total, 2);

    const detail = await request('/api/work-items/15');
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.descriptionHtml.includes('script'), false);
    assert.match(detail.body.data.descriptionHtml, /Texto/);
    assert.match(detail.body.data.url, /^https:\/\/dev\.azure\.com\/AzureDevOps\/Alpha\/_workitems\/edit\/15$/);
    assert.equal(detail.body.data.acceptanceHtml, '');
    assert.equal(detail.body.data.relations.children.length, 1);
    assert.equal(detail.body.data.relations.children[0].id, 16);
    assert.equal(detail.body.data.relations.parent, null);
    const child = await request('/api/work-items/16');
    assert.equal(child.body.data.relations.parent.id, 15);
    assert.equal(child.body.data.relations.parent.title, 'Corrigir acesso');
    assert.equal(child.body.data.properties.classification.some((entry) => entry.label === 'Bloqueio'), false);
    assert.equal(detail.body.data.comments.status, 'not_collected');
    assert.equal(detail.body.data.history.status, 'not_collected');
    assert.equal(detail.body.data.collectionStatus.relations, 'not_collected');
    store.getWorkItem(15).comments = {
      status: 'available',
      items: [{ id: 1, text: '<p>Nota</p><script>alert(1)</script>', format: 'html', author: 'Ana' }],
    };
    const commented = await request('/api/work-items/15');
    assert.equal(commented.body.data.comments.items[0].renderedHtml.includes('script'), false);
    assert.match(commented.body.data.comments.items[0].renderedHtml, /Nota/);

    const missing = await request('/api/work-items/999');
    assert.equal(missing.status, 404);

    const projects = await request('/api/projects');
    assert.equal(projects.body.data[0].name, 'Alpha');
    assert.equal(projects.body.data[0].workItemCount, 2);
    assert.equal(projects.body.data[0].description, 'Descrição real');

    const filters = await request('/api/filters');
    assert.ok(filters.body.data.types.includes('Product Backlog Item'));
    assert.ok(filters.body.data.assignees.some((assignee) => assignee.key === '__unassigned__'));

    const dashboard = await request('/api/dashboard');
    assert.equal(dashboard.body.data.totals.projects, 2);
    assert.equal(dashboard.body.data.totals.workItems, 3);
    assert.equal(dashboard.body.data.totals.open, 2);
    assert.equal(dashboard.body.data.totals.completed, 1);
    assert.equal(dashboard.body.data.syncedAt, '2026-04-02T12:00:00Z');
  });

  test('rota inexistente responde 404', async () => {
    const { status, body } = await request('/api/inexistente');
    assert.equal(status, 404);
    assert.match(body.error.message, /não encontrado/i);
  });
});
