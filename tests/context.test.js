const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArtifactUrl, classifyRelation } = require('../src/domain/artifactLink');
const { mapUpdate } = require('../src/domain/workItemContext');
const { listComments, listUpdates, listRelations, attachProjectContext } = require('../src/services/azure/contextService');

const sha = 'a'.repeat(40);

test('lê vínculos oficiais e ignora nome de branch', () => {
  assert.equal(parseArtifactUrl('feature/42'), null);
  assert.equal(parseArtifactUrl(`vstfs:///Git/Commit/p1%2Frepo%2F${sha}`).kind, 'commit');
  assert.equal(parseArtifactUrl('vstfs:///Git/PullRequestId/p1%2Frepo%2F9').id, '9');
  assert.equal(parseArtifactUrl('vstfs:///Git/Ref/p1%2Frepo%2FGBRelease/1').id, 'Release/1');
  assert.equal(parseArtifactUrl('vstfs:///Build/Build/15').kind, 'build');
  const related = classifyRelation({
    rel: 'System.LinkTypes.Related',
    url: 'https://dev.azure.com/AzureDevOps/_apis/wit/workItems/11',
  });
  assert.equal(related.role, 'related');
  assert.equal(related.id, 11);
  assert.equal(classifyRelation({ rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://dev.azure.com/AzureDevOps/_apis/wit/workItems/4' }).role, 'parent');
  assert.equal(classifyRelation({ rel: 'AttachedFile', url: 'https://dev.azure.com/AzureDevOps/_apis/wit/attachments/aaa', attributes: { name: 'nota.txt' } }).name, 'nota.txt');
  assert.equal(classifyRelation({ rel: 'Hyperlink', url: 'https://example.com', attributes: { name: 'Site' } }).role, 'other');
  assert.equal(mapUpdate({
    rev: 3,
    fields: {
      'System.History': { newValue: 'comentário antigo' },
      'System.Rev': { oldValue: 2, newValue: 3 },
      'System.Watermark': { newValue: 9 },
    },
  }), null);
});

test('histórico só guarda alteração real de campo', () => {
  const update = mapUpdate({
    id: 2,
    rev: 2,
    revisedBy: { displayName: 'Ana' },
    revisedDate: '2026-02-01T12:00:00Z',
    fields: {
      'System.State': { oldValue: 'New', newValue: 'Active' },
      'System.AssignedTo': { newValue: { displayName: 'Bruno' } },
      'System.Title': { oldValue: null, newValue: null },
    },
  });
  assert.equal(update.fields.length, 2);
  assert.equal(update.fields[0].label, 'Estado');
  assert.equal(update.fields[1].to.value, 'Bruno');
  assert.equal(mapUpdate({ id: 1, rev: 1, fields: {} }), null);
});

test('pagina comentários e revisões e separa lista vazia de erro', async () => {
  const tokens = [];
  const comments = await listComments({
    async get(_url, config) {
      tokens.push(config.params.continuationToken || null);
      if (!config.params.continuationToken) {
        return { status: 200, data: { comments: [{ id: 1, text: 'Primeiro', createdDate: '2026-01-01T00:00:00Z' }], continuationToken: 'pagina-2' }, headers: {} };
      }
      return { status: 200, data: { comments: [{ id: 2, text: 'Segundo', createdDate: '2026-01-02T00:00:00Z' }] }, headers: {} };
    },
  }, 'Alpha', 10);
  assert.deepEqual(tokens, [null, 'pagina-2']);
  assert.deepEqual(comments.items.map((item) => item.text), ['Primeiro', 'Segundo']);

  const empty = await listComments({
    async get() {
      return { status: 200, data: { comments: [] }, headers: {} };
    },
  }, 'Alpha', 11);
  assert.equal(empty.status, 'empty');

  const denied = await listComments({
    async get() {
      const error = new Error('sem permissão');
      error.status = 403;
      throw error;
    },
  }, 'Alpha', 12);
  assert.equal(denied.status, 'unauthorized');

  let skips = [];
  const history = await listUpdates({
    async get(_url, config) {
      skips.push(config.params.$skip);
      if (config.params.$skip === 0) {
        return { status: 200, data: { value: Array.from({ length: 200 }, (_, index) => ({ id: index + 1, rev: index + 1, revisedDate: '2026-01-01T00:00:00Z', fields: { 'System.State': { newValue: 'New' } } })) }, headers: {} };
      }
      return { status: 200, data: { value: [{ id: 201, rev: 201, revisedDate: '2026-01-02T00:00:00Z', fields: { 'System.State': { oldValue: 'New', newValue: 'Active' } } }] }, headers: {} };
    },
  }, 'Alpha', 10);
  assert.deepEqual(skips, [0, 200]);
  assert.equal(history.items.length, 201);
  assert.equal(history.status, 'success');

  const partialState = { calls: 0 };
  const partial = await listComments({
    async get() {
      partialState.calls += 1;
      if (partialState.calls === 1) {
        return { status: 200, data: { comments: [{ id: 1, text: 'Primeira página' }], continuationToken: 'proxima' }, headers: {} };
      }
      const error = new Error('falha transitória');
      error.status = 503;
      throw error;
    },
  }, 'Alpha', 13);
  assert.equal(partial.status, 'error');
  assert.equal(partial.items[0].text, 'Primeira página');
});

test('não duplica commit vinculado e reaproveita a mesma revisão', async () => {
  const commitUrl = `vstfs:///Git/Commit/p1%2Frepo%2F${sha}`;
  let commentCalls = 0;
  const client = {
    async post() {
      return {
        data: {
          value: [{
            id: 10,
            relations: [
              { rel: 'ArtifactLink', url: commitUrl, attributes: { name: 'Fixed in Commit' } },
              { rel: 'ArtifactLink', url: commitUrl, attributes: { name: 'Fixed in Commit' } },
              { rel: 'System.LinkTypes.Dependency-Reverse', url: 'https://dev.azure.com/AzureDevOps/_apis/wit/workItems/8' },
            ],
          }],
        },
      };
    },
    async get(url) {
      if (url.endsWith('/_apis/git/repositories')) {
        return { data: { value: [{ id: 'repo', name: 'app', webUrl: 'https://dev.azure.com/AzureDevOps/Alpha/_git/app' }] }, headers: {} };
      }
      if (url.includes('/comments')) {
        commentCalls += 1;
        return { data: { comments: [{ id: 1, text: 'Nota', createdBy: { displayName: 'Ana' }, createdDate: '2026-01-01T00:00:00Z' }] }, headers: {} };
      }
      if (url.includes('/updates')) {
        return { data: { value: [{ id: 1, rev: 4, revisedBy: { displayName: 'Ana' }, revisedDate: '2026-01-03T00:00:00Z', fields: { 'System.State': { oldValue: 'New', newValue: 'Active' } } }] }, headers: {} };
      }
      if (url.includes('/workitems')) return { data: { value: [{ id: 10 }, { id: 11 }] }, headers: {} };
      if (url.includes('/commits/')) {
        return { data: { commitId: sha, comment: 'corrige login', author: { name: 'Ana', date: '2026-01-02T00:00:00Z' }, remoteUrl: `https://dev.azure.com/AzureDevOps/Alpha/_git/app/commit/${sha}`, parents: ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'] }, headers: {} };
      }
      throw new Error(url);
    },
  };
  const item = { id: 10, rev: 4, project: 'Alpha' };
  await attachProjectContext(client, { project: { name: 'Alpha' }, items: [item] });
  assert.equal(item.development.commits.length, 1);
  assert.deepEqual(item.development.commits[0].parents, ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']);
  assert.deepEqual(item.development.commits[0].workItemIds, [10, 11]);
  assert.deepEqual(item.links.predecessors, [8]);
  assert.equal(item.history.items[0].fields[0].label, 'Estado');
  await attachProjectContext(client, { project: { name: 'Alpha' }, items: [item], previousItems: [item] });
  assert.equal(commentCalls, 1);
});

test('hidrata branch, pull request e build somente pelos vínculos oficiais', async () => {
  const branchUrl = 'vstfs:///Git/Ref/p1%2Frepo%2FGBfeature/login';
  const pullUrl = 'vstfs:///Git/PullRequestId/p1%2Frepo%2F7';
  const buildUrl = 'vstfs:///Build/Build/90';
  const item = { id: 10, rev: 5, project: 'Alpha' };
  await attachProjectContext({
    async post() {
      return {
        data: {
          value: [{
            id: 10,
            relations: [
              { rel: 'ArtifactLink', url: branchUrl },
              { rel: 'ArtifactLink', url: pullUrl },
              { rel: 'ArtifactLink', url: buildUrl },
            ],
          }],
        },
      };
    },
    async get(url) {
      if (url.endsWith('/_apis/git/repositories')) {
        return { data: { value: [{ id: 'repo', name: 'app', webUrl: 'https://dev.azure.com/AzureDevOps/Alpha/_git/app' }] }, headers: {} };
      }
      if (url.includes('/comments')) return { data: { comments: [] }, headers: {} };
      if (url.includes('/updates')) {
        return {
          data: {
            value: [
              { id: 1, rev: 4, revisedDate: '2026-03-01T00:00:00Z', fields: { 'System.State': { oldValue: 'New', newValue: 'Active' } } },
              { id: 2, rev: 5, revisedDate: '2026-03-02T00:00:00Z', fields: { 'System.AssignedTo': { oldValue: { displayName: 'Ana' }, newValue: { displayName: 'Bruno' } } } },
            ],
          },
          headers: {},
        };
      }
      if (url.includes('/refs')) {
        return { data: { value: [{ name: 'refs/heads/feature/login', objectId: sha, creator: { displayName: 'Ana' } }] }, headers: {} };
      }
      if (url.includes('/pullrequests/7/commits')) {
        return { data: { value: [{ commitId: sha, comment: 'corrige login', author: { name: 'Ana' } }] }, headers: {} };
      }
      if (url.includes('/pullrequests/7/workitems')) return { data: { value: [{ id: 10 }] }, headers: {} };
      if (url.includes('/pullrequests/7')) {
        return {
          data: {
            pullRequestId: 7,
            title: 'Ajuste de login',
            description: 'Inclui o fluxo novo.',
            status: 'active',
            createdBy: { displayName: 'Ana' },
            sourceRefName: 'refs/heads/feature/login',
            targetRefName: 'refs/heads/main',
            creationDate: '2026-03-01T00:00:00Z',
            _links: { web: { href: 'https://dev.azure.com/AzureDevOps/Alpha/_git/app/pullrequest/7' } },
          },
          headers: {},
        };
      }
      if (url.includes('/_apis/build/builds/90')) {
        return {
          data: {
            id: 90,
            buildNumber: '20261211.1',
            status: 'completed',
            result: 'succeeded',
            definition: { name: 'CI' },
            _links: { web: { href: 'https://dev.azure.com/AzureDevOps/Alpha/_build/results?buildId=90' } },
          },
          headers: {},
        };
      }
      if (url.includes('/commits/')) {
        return { data: { commitId: sha, comment: 'ponta da branch', author: { name: 'Ana', date: '2026-03-02T00:00:00Z' } }, headers: {} };
      }
      throw new Error(url);
    },
  }, { project: { name: 'Alpha' }, items: [item] });

  assert.equal(item.development.branches[0].name, 'feature/login');
  assert.equal(item.development.branches[0].creator, 'Ana');
  assert.equal(item.development.branches[0].commit.message, 'ponta da branch');
  assert.equal(item.development.pullRequests[0].title, 'Ajuste de login');
  assert.equal(item.development.pullRequests[0].commits[0].message, 'corrige login');
  assert.deepEqual(item.development.pullRequests[0].workItemIds, [10]);
  assert.equal(item.development.builds[0].number, '20261211.1');
  assert.equal(item.history.items.length, 2);
  assert.equal(item.history.items[1].fields[0].label, 'Responsável');
});

test('projeto sem repositório e falha de repositório não viram lista zerada de commits', async () => {
  const noRepo = { id: 1, rev: 1 };
  await attachProjectContext({
    async post() {
      return { data: { value: [{ id: 1, relations: [] }] } };
    },
    async get(url) {
      if (url.endsWith('/_apis/git/repositories')) return { data: { value: [] }, headers: {} };
      return { data: { comments: [], value: [] }, headers: {} };
    },
  }, { project: { name: 'Alpha' }, items: [noRepo] });
  assert.equal(noRepo.development.status, 'empty');
  assert.match(noRepo.development.message, /repositório/i);

  const denied = { id: 2, rev: 1 };
  await attachProjectContext({
    async post() {
      return { data: { value: [] } };
    },
    async get(url) {
      if (url.endsWith('/_apis/git/repositories')) {
        const error = new Error('sem permissão');
        error.status = 403;
        throw error;
      }
      return { data: { comments: [], value: [] }, headers: {} };
    },
  }, { project: { name: 'Alpha' }, items: [denied] });
  assert.equal(denied.development.status, 'unauthorized');
  assert.equal(denied.comments.status, 'empty');
});

test('consulta relações sem fields e conserva anexo, hierarquia e hyperlink', async () => {
  let body = null;
  const rejected = await listRelations({
    async post(_url, payload) {
      if (payload.fields && payload.$expand) {
        const error = new Error('The expand parameter can not be used with the fields parameter.');
        error.status = 400;
        throw error;
      }
      return { data: { value: [] } };
    },
  }, [10]);
  assert.notEqual(rejected.status, 'error');

  const result = await listRelations({
    async post(_url, payload) {
      body = payload;
      if (Object.hasOwn(payload, 'fields')) {
        const error = new Error('The expand parameter can not be used with the fields parameter.');
        error.status = 400;
        throw error;
      }
      return {
        data: {
          value: [{
            id: 10,
            relations: [
              { rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://dev.azure.com/AzureDevOps/_apis/wit/workItems/4' },
              { rel: 'System.LinkTypes.Hierarchy-Forward', url: 'https://dev.azure.com/AzureDevOps/_apis/wit/workItems/11' },
              { rel: 'AttachedFile', url: 'https://dev.azure.com/AzureDevOps/_apis/wit/attachments/aaa', attributes: { name: 'nota.txt' } },
              { rel: 'Hyperlink', url: 'https://example.com', attributes: { name: 'Site' } },
            ],
          }],
        },
      };
    },
  }, [10]);
  assert.equal(body.$expand, 'relations');
  assert.equal(Object.hasOwn(body, 'fields'), false);
  const row = result.byId.get(10);
  assert.deepEqual(row.parents, [4]);
  assert.deepEqual(row.children, [11]);
  assert.equal(row.attachments[0].name, 'nota.txt');
  assert.equal(row.attachments[0].url.includes('attachments'), true);
  assert.equal(row.other[0].rel, 'Hyperlink');
});

test('mantém commit de outro projeto quando a resolução responde 404', async () => {
  const commitUrl = `vstfs:///Git/Commit/outro-projeto%2Foutro-repo%2F${sha}`;
  const calls = [];
  const item = { id: 10, rev: 2, project: 'Alpha' };
  await attachProjectContext({
    async post() {
      return { data: { value: [{ id: 10, relations: [{ rel: 'ArtifactLink', url: commitUrl }] }] } };
    },
    async get(url) {
      calls.push(url);
      if (url.endsWith('/_apis/git/repositories')) return { data: { value: [] }, headers: {} };
      if (url.startsWith('/outro-projeto/') && url.includes('/commits/')) {
        const error = new Error('Recurso não encontrado no Azure DevOps.');
        error.status = 404;
        throw error;
      }
      if (url.includes('/comments')) return { data: { comments: [] }, headers: {} };
      if (url.includes('/updates')) return { data: { value: [] }, headers: {} };
      throw new Error(url);
    },
  }, { project: { name: 'Alpha', id: 'projeto-atual' }, items: [item] });

  assert.equal(calls.some((url) => url.startsWith('/outro-projeto/')), true);
  assert.equal(item.development.commits.length, 1);
  assert.equal(item.development.commits[0].status, 'unavailable');
  assert.equal(item.development.commits[0].id, sha);
  assert.equal(item.development.commits[0].originalUrl, commitUrl);
  assert.equal(item.development.status, 'success');
});
