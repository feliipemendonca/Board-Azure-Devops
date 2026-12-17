const { getConfig } = require('../../config/env');
const logger = require('../../utils/logger');
const { classifyRelation } = require('../../domain/artifactLink');
const { mapComment, mapUpdate, envelope, sameRevision, reusable, personName } = require('../../domain/workItemContext');

const PAGE_LIMIT = 25;
const POOL = 4;

function outcome(result) {
  if (result.ok) return 'success';
  if (result.status === 401 || result.status === 403) return 'unauthorized';
  if (result.status === 404) return 'unavailable';
  return 'error';
}

function parentIds(value) {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => (typeof entry === 'string' ? entry : entry?.commitId)).filter(Boolean);
}

function collectedStatus(items) {
  return items.length ? 'success' : 'empty';
}

async function readCall(request) {
  try {
    const response = await request();
    return { ok: true, status: response.status, data: response.data, headers: response.headers || {} };
  } catch (error) {
    return {
      ok: false,
      status: error.status || null,
      message: error.message,
      data: null,
      headers: {},
    };
  }
}

async function mapPool(items, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  }
  const width = Math.min(POOL, items.length);
  await Promise.all(Array.from({ length: width }, run));
  return results;
}

async function listComments(client, project, id) {
  const collected = [];
  let token = null;
  let pages = 0;
  while (pages < PAGE_LIMIT) {
    pages += 1;
    const params = { 'api-version': '7.1-preview.4', $top: 200, order: 'asc' };
    if (token) params.continuationToken = token;
    const result = await readCall(() => client.get(
      `/${encodeURIComponent(project)}/_apis/wit/workItems/${id}/comments`,
      { params },
    ));
    if (!result.ok) {
      return { status: outcome(result), items: collected, message: result.message, truncated: collected.length > 0 };
    }
    const page = Array.isArray(result.data?.comments) ? result.data.comments : [];
    collected.push(...page.map(mapComment));
    token = result.data?.continuationToken || result.headers?.['x-ms-continuationtoken'] || null;
    if (!token) return envelope(collectedStatus(collected), collected);
  }
  return envelope(collectedStatus(collected), collected, {
    truncated: true,
    message: 'A leitura dos comentários parou no limite de páginas.',
  });
}

async function listUpdates(client, project, id) {
  const collected = [];
  let skip = 0;
  let pages = 0;
  const apiVersion = getConfig().apiVersion;
  while (pages < PAGE_LIMIT) {
    pages += 1;
    const result = await readCall(() => client.get(
      `/${encodeURIComponent(project)}/_apis/wit/workItems/${id}/updates`,
      { params: { 'api-version': apiVersion, $top: 200, $skip: skip } },
    ));
    if (!result.ok) {
      return { status: outcome(result), items: collected, message: result.message, truncated: collected.length > 0 };
    }
    const page = Array.isArray(result.data?.value) ? result.data.value : [];
    collected.push(...page.map(mapUpdate).filter(Boolean));
    if (page.length < 200) return envelope(collectedStatus(collected), collected);
    skip += page.length;
  }
  return envelope(collectedStatus(collected), collected, {
    truncated: true,
    message: 'A leitura do histórico parou no limite de páginas.',
  });
}

function blankRelations() {
  return {
    related: [],
    predecessors: [],
    successors: [],
    parents: [],
    children: [],
    artifacts: [],
    attachments: [],
    other: [],
  };
}

function relationCount(row) {
  return row.related.length + row.predecessors.length + row.successors.length
    + row.parents.length + row.children.length + row.artifacts.length
    + row.attachments.length + row.other.length;
}

async function listRelations(client, ids) {
  if (!ids.length) return { status: 'empty', byId: new Map() };
  const byId = new Map();
  try {
    for (let index = 0; index < ids.length; index += 200) {
      const chunk = ids.slice(index, index + 200);
      const response = await client.post('/_apis/wit/workitemsbatch', {
        ids: chunk,
        $expand: 'relations',
      }, { params: { 'api-version': getConfig().apiVersion } });
      const page = Array.isArray(response.data?.value) ? response.data.value : [];
      page.forEach((raw) => {
        const row = blankRelations();
        (raw.relations || []).forEach((relation) => {
          const classified = classifyRelation(relation);
          if (!classified) return;
          if (classified.role === 'related' && classified.id) row.related.push(classified.id);
          else if (classified.role === 'predecessor' && classified.id) row.predecessors.push(classified.id);
          else if (classified.role === 'successor' && classified.id) row.successors.push(classified.id);
          else if (classified.role === 'parent' && classified.id) row.parents.push(classified.id);
          else if (classified.role === 'child' && classified.id) row.children.push(classified.id);
          else if (classified.role === 'artifact' && classified.artifact) row.artifacts.push(classified.artifact);
          else if (classified.role === 'attachment') row.attachments.push(classified);
          else row.other.push(classified);
        });
        row.related = [...new Set(row.related)];
        row.predecessors = [...new Set(row.predecessors)];
        row.successors = [...new Set(row.successors)];
        row.parents = [...new Set(row.parents)];
        row.children = [...new Set(row.children)];
        byId.set(Number(raw.id), row);
      });
    }
    return { status: 'success', byId };
  } catch (error) {
    return { status: outcome({ ok: false, status: error.status, message: error.message }), byId, message: error.message };
  }
}

async function listRepositories(client, project) {
  const result = await readCall(() => client.get(
    `/${encodeURIComponent(project)}/_apis/git/repositories`,
    { params: { 'api-version': getConfig().apiVersion } },
  ));
  if (!result.ok) {
    return { status: outcome(result), syncedAt: new Date().toISOString(), message: result.message, items: [] };
  }
  const items = (Array.isArray(result.data?.value) ? result.data.value : []).map((repo) => ({
    id: repo.id,
    name: repo.name || '',
    webUrl: repo.webUrl || repo.remoteUrl || null,
  }));
  return {
    status: items.length ? 'success' : 'empty',
    syncedAt: new Date().toISOString(),
    message: items.length ? null : 'Este projeto não tem repositório Git.',
    items,
  };
}

function artifactKey(artifact) {
  return [artifact.kind, artifact.repositoryId || '', artifact.id || artifact.originalUrl || ''].join(':');
}

function gitBase(project, artifact) {
  const scope = artifact.projectId || project;
  return `/${encodeURIComponent(scope)}/_apis/git/repositories/${encodeURIComponent(artifact.repositoryId || '')}`;
}

function unresolvedArtifact(artifact, result, repository) {
  return {
    kind: artifact.kind,
    status: outcome(result),
    id: artifact.id,
    name: artifact.kind === 'branch' ? artifact.id : null,
    projectId: artifact.projectId || null,
    repositoryId: artifact.repositoryId || null,
    repository: repository || null,
    originalUrl: artifact.originalUrl || null,
    message: result.message,
    parents: [],
  };
}

async function hydrateArtifact(client, project, artifact, repositories) {
  const apiVersion = getConfig().apiVersion;
  const repo = (repositories || []).find((entry) => entry.id === artifact.repositoryId);
  const repoName = repo?.name || null;
  const base = gitBase(project, artifact);
  if (artifact.kind === 'unknown') {
    return { kind: 'unknown', status: 'unavailable', originalUrl: artifact.originalUrl || null, message: 'O vínculo de artefato não tem um endereço Git reconhecido.' };
  }
  if (artifact.kind === 'commit') {
    const result = await readCall(() => client.get(`${base}/commits/${artifact.id}`, { params: { 'api-version': apiVersion } }));
    if (!result.ok) return unresolvedArtifact(artifact, result, repoName);
    const linked = await readCall(() => client.get(`${base}/commits/${artifact.id}/workitems`, { params: { 'api-version': apiVersion } }));
    const data = result.data || {};
    return {
      kind: 'commit',
      status: 'success',
      id: data.commitId || artifact.id,
      message: data.comment || '',
      author: personName(data.author),
      date: data.author?.date || data.committer?.date || null,
      repository: repoName,
      repositoryId: artifact.repositoryId || null,
      projectId: artifact.projectId || null,
      originalUrl: artifact.originalUrl || null,
      url: data.remoteUrl || null,
      parents: parentIds(data.parents),
      workItemIds: linked.ok ? (linked.data?.value || linked.data || []).map((entry) => Number(entry.id)).filter(Number.isInteger) : [],
    };
  }
  if (artifact.kind === 'pullRequest') {
    const result = await readCall(() => client.get(`${base}/pullrequests/${artifact.id}`, { params: { 'api-version': apiVersion } }));
    if (!result.ok) return unresolvedArtifact(artifact, result, repoName);
    const data = result.data || {};
    const [commits, workItems] = await Promise.all([
      readCall(() => client.get(`${base}/pullrequests/${artifact.id}/commits`, { params: { 'api-version': apiVersion } })),
      readCall(() => client.get(`${base}/pullrequests/${artifact.id}/workitems`, { params: { 'api-version': apiVersion } })),
    ]);
    return {
      kind: 'pullRequest',
      status: 'success',
      originalUrl: artifact.originalUrl || null,
      id: data.pullRequestId ?? Number(artifact.id),
      title: data.title || '',
      description: data.description || '',
      author: personName(data.createdBy),
      pullRequestStatus: data.status || null,
      source: data.sourceRefName || null,
      target: data.targetRefName || null,
      createdDate: data.creationDate || null,
      closedDate: data.closedDate || null,
      repository: repoName,
      url: data._links?.web?.href || null,
      commits: commits.ok ? (commits.data?.value || []).map((entry) => ({
        id: entry.commitId,
        message: entry.comment || '',
        author: personName(entry.author),
        date: entry.author?.date || null,
      })) : [],
      workItemIds: workItems.ok ? (workItems.data?.value || []).map((entry) => Number(entry.id)).filter(Number.isInteger) : [],
    };
  }
  if (artifact.kind === 'branch') {
    const result = await readCall(() => client.get(`${base}/refs`, {
      params: { 'api-version': apiVersion, filter: `heads/${artifact.id}` },
    }));
    if (!result.ok) return unresolvedArtifact(artifact, result, repoName);
    const name = `refs/heads/${artifact.id}`;
    const ref = (result.data?.value || []).find((entry) => entry.name === name) || null;
    if (!ref) {
      return unresolvedArtifact(artifact, { ok: false, status: 404, message: 'A branch vinculada não foi encontrada.' }, repoName);
    }
    let commit = null;
    if (ref.objectId) {
      const tip = await readCall(() => client.get(`${base}/commits/${ref.objectId}`, { params: { 'api-version': apiVersion } }));
      if (tip.ok) {
        commit = { id: tip.data.commitId || ref.objectId, message: tip.data.comment || '', date: tip.data.author?.date || null };
      }
    }
    const web = repo?.webUrl ? `${repo.webUrl}?version=GB${encodeURIComponent(artifact.id)}` : null;
    return {
      kind: 'branch',
      status: 'success',
      originalUrl: artifact.originalUrl || null,
      name: artifact.id,
      repository: repoName,
      creator: personName(ref.creator),
      date: commit?.date || null,
      commit,
      url: web,
    };
  }
  const build = await readCall(() => client.get(
    `/${encodeURIComponent(project)}/_apis/build/builds/${artifact.id}`,
    { params: { 'api-version': apiVersion } },
  ));
  if (!build.ok) return unresolvedArtifact(artifact, build, null);
  const data = build.data || {};
  return {
    kind: 'build',
    status: 'success',
    originalUrl: artifact.originalUrl || null,
    id: data.id ?? Number(artifact.id),
    number: data.buildNumber || null,
    buildStatus: data.status || null,
    result: data.result || null,
    definition: data.definition?.name || null,
    startedDate: data.startTime || null,
    finishedDate: data.finishTime || null,
    author: personName(data.requestedBy),
    url: data._links?.web?.href || null,
  };
}

function keepResource(previous, failed) {
  if (reusable(previous)) {
    return { ...previous, status: 'preserved', message: failed.message || 'A última leitura falhou. Os dados da sincronização anterior foram mantidos.' };
  }
  return envelope(failed.status || 'error', failed.items || [], { message: failed.message, syncedAt: new Date().toISOString(), truncated: failed.truncated });
}

function stamp(resource) {
  return { ...resource, syncedAt: resource.syncedAt || new Date().toISOString() };
}

function developmentOf(record, repositories) {
  const groups = { branches: [], commits: [], pullRequests: [], builds: [] };
  record.artifacts.forEach((artifact) => {
    if (artifact.kind === 'branch') groups.branches.push(artifact);
    if (artifact.kind === 'commit') groups.commits.push(artifact);
    if (artifact.kind === 'pullRequest') groups.pullRequests.push(artifact);
    if (artifact.kind === 'build') groups.builds.push(artifact);
  });
  const count = groups.branches.length + groups.commits.length + groups.pullRequests.length + groups.builds.length;
  if (!count && repositories.status !== 'success' && repositories.status !== 'available') {
    return {
      status: repositories.status,
      message: repositories.message,
      syncedAt: new Date().toISOString(),
      repositories,
      ...groups,
    };
  }
  return {
    status: count ? 'success' : 'empty',
    message: count ? null : 'Nenhum branch, commit, pull request ou build vinculado a este work item.',
    syncedAt: new Date().toISOString(),
    repositories,
    ...groups,
  };
}

async function attachProjectContext(client, { project, items, previousItems = [] }) {
  const previous = new Map(previousItems.map((item) => [item.id, item]));
  const repositories = await listRepositories(client, project.name);
  const changed = items.filter((item) => {
    const prior = previous.get(item.id);
    return !(sameRevision(prior, item.rev) && reusable(prior?.comments) && reusable(prior?.history) && reusable(prior?.links));
  });
  const relations = await listRelations(client, changed.map((item) => item.id));
  const needed = new Map();
  if (relations.status === 'success' || relations.status === 'empty') {
    relations.byId.forEach((value) => {
      value.artifacts.forEach((artifact) => needed.set(artifactKey(artifact), artifact));
    });
  }
  const repoLists = new Map([[project.name, repositories.items || []]]);
  if (project.id) repoLists.set(String(project.id).toLowerCase(), repositories.items || []);
  const hydrated = new Map();
  await mapPool([...needed.values()], async (artifact) => {
    const scope = artifact.projectId ? String(artifact.projectId).toLowerCase() : project.name;
    if (!repoLists.has(scope)) {
      const listed = await listRepositories(client, artifact.projectId);
      repoLists.set(scope, listed.status === 'success' ? listed.items : []);
    }
    hydrated.set(artifactKey(artifact), await hydrateArtifact(client, project.name, artifact, repoLists.get(scope)));
  });

  await mapPool(items, async (item) => {
    const prior = previous.get(item.id);
    if (sameRevision(prior, item.rev) && reusable(prior.comments) && reusable(prior.history) && reusable(prior.links)) {
      item.comments = prior.comments;
      item.history = prior.history;
      item.links = prior.links;
      item.development = prior.development;
      return;
    }
    const [comments, history] = await Promise.all([
      listComments(client, project.name, item.id),
      listUpdates(client, project.name, item.id),
    ]);
    item.comments = comments.status === 'success' || comments.status === 'empty'
      ? stamp(comments)
      : keepResource(prior?.comments, comments);
    item.history = history.status === 'success' || history.status === 'empty'
      ? stamp(history)
      : keepResource(prior?.history, history);
    if (relations.status === 'success' || relations.status === 'empty') {
      const row = relations.byId.get(item.id) || blankRelations();
      const unique = new Map();
      row.artifacts.forEach((artifact) => {
        const record = hydrated.get(artifactKey(artifact));
        if (record) unique.set(artifactKey(artifact), record);
      });
      item.links = stamp(envelope(relationCount(row) ? 'success' : 'empty', [], {
        syncedAt: new Date().toISOString(),
      }));
      item.links.related = row.related;
      item.links.predecessors = row.predecessors;
      item.links.successors = row.successors;
      item.links.parents = row.parents;
      item.links.children = row.children;
      item.links.attachments = row.attachments;
      item.links.other = row.other;
      item.development = developmentOf({ artifacts: [...unique.values()] }, repositories);
    } else if (prior?.links && prior?.development) {
      item.links = { ...prior.links, status: 'preserved', message: relations.message };
      item.development = { ...prior.development, status: 'preserved', message: relations.message };
    } else {
      item.links = envelope(relations.status, [], { message: relations.message, syncedAt: new Date().toISOString() });
      item.development = {
        status: relations.status,
        message: relations.message,
        syncedAt: new Date().toISOString(),
        repositories,
        branches: [],
        commits: [],
        pullRequests: [],
        builds: [],
      };
    }
  });

  const summary = summarizeContext(items, repositories, relations);
  logger.info('Contexto de work items lido', {
    project: project.name,
    items: items.length,
    refreshed: changed.length,
    repositories: repositories.status,
    failures: summary.failures,
  });
  return { repositories, summary };
}

function summarizeContext(items, repositories, relations) {
  const summary = {
    comments: 0,
    revisions: 0,
    relations: {},
    commits: 0,
    commitsResolved: 0,
    pullRequests: 0,
    branches: 0,
    attachments: 0,
    repositories: repositories.status === 'success' ? (repositories.items || []).length : 0,
    failures: relations.status === 'error' || relations.status === 'unauthorized' ? 1 : 0,
    notCollected: 0,
  };
  if (repositories.status === 'error' || repositories.status === 'unauthorized') summary.failures += 1;
  const bump = (type, count) => {
    if (!count) return;
    summary.relations[type] = (summary.relations[type] || 0) + count;
  };
  items.forEach((item) => {
    summary.comments += item.comments?.items?.length || 0;
    summary.revisions += item.history?.items?.length || 0;
    summary.commits += item.development?.commits?.length || 0;
    summary.commitsResolved += (item.development?.commits || []).filter((entry) => entry.status === 'success' || entry.status === 'available').length;
    summary.pullRequests += item.development?.pullRequests?.length || 0;
    summary.branches += item.development?.branches?.length || 0;
    summary.attachments += item.links?.attachments?.length || 0;
    bump('related', item.links?.related?.length || 0);
    bump('predecessor', item.links?.predecessors?.length || 0);
    bump('successor', item.links?.successors?.length || 0);
    bump('parent', item.links?.parents?.length || 0);
    bump('child', item.links?.children?.length || 0);
    bump('attachment', item.links?.attachments?.length || 0);
    bump('other', item.links?.other?.length || 0);
    bump('artifact', (item.development?.commits?.length || 0) + (item.development?.pullRequests?.length || 0) + (item.development?.branches?.length || 0) + (item.development?.builds?.length || 0));
    ['comments', 'history', 'links', 'development'].forEach((key) => {
      const status = item[key]?.status;
      if (status === 'error' || status === 'unauthorized') summary.failures += 1;
      if (status === 'not_collected') summary.notCollected += 1;
    });
  });
  return summary;
}

module.exports = {
  attachProjectContext,
  listComments,
  listUpdates,
  listRelations,
  listRepositories,
};
