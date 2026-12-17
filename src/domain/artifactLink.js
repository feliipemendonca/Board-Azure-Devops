const LINK_ROLES = {
  'System.LinkTypes.Related': 'related',
  'System.LinkTypes.Dependency-Forward': 'successor',
  'System.LinkTypes.Dependency-Reverse': 'predecessor',
  'System.LinkTypes.Hierarchy-Forward': 'child',
  'System.LinkTypes.Hierarchy-Reverse': 'parent',
};

function workItemIdFromUrl(url) {
  const match = String(url || '').match(/\/workItems\/(\d+)(?:\?|$)/i);
  return match ? Number(match[1]) : null;
}

function parseArtifactUrl(url) {
  let text = String(url || '').trim();
  try {
    text = decodeURIComponent(text);
  } catch (error) {
    return null;
  }
  const commit = text.match(/^vstfs:\/\/\/Git\/Commit\/([^/]+)\/([^/]+)\/([0-9a-f]{7,40})$/i);
  if (commit) {
    return { kind: 'commit', projectId: commit[1], repositoryId: commit[2], id: commit[3].toLowerCase() };
  }
  const pullRequest = text.match(/^vstfs:\/\/\/Git\/PullRequestId\/([^/]+)\/([^/]+)\/(\d+)$/i);
  if (pullRequest) {
    return { kind: 'pullRequest', projectId: pullRequest[1], repositoryId: pullRequest[2], id: pullRequest[3] };
  }
  const branch = text.match(/^vstfs:\/\/\/Git\/Ref\/([^/]+)\/([^/]+)\/GB(.+)$/i);
  if (branch) {
    return { kind: 'branch', projectId: branch[1], repositoryId: branch[2], id: branch[3] };
  }
  const build = text.match(/^vstfs:\/\/\/Build\/Build\/(\d+)$/i);
  if (build) return { kind: 'build', id: build[1] };
  return null;
}

function classifyRelation(relation) {
  const rel = relation?.rel || '';
  const url = relation?.url || '';
  const name = relation?.attributes?.name || null;
  if (!rel && !url) return null;
  if (rel === 'ArtifactLink') {
    const artifact = parseArtifactUrl(url);
    if (artifact) {
      return { role: 'artifact', artifact: { ...artifact, originalUrl: url }, name, url };
    }
    return { role: 'artifact', artifact: { kind: 'unknown', originalUrl: url }, name, url };
  }
  if (rel === 'AttachedFile') {
    return { role: 'attachment', url, name, attributes: relation?.attributes || null };
  }
  const role = LINK_ROLES[rel];
  const id = workItemIdFromUrl(url);
  if (role) return { role, id, url, name };
  return { role: 'other', rel: rel || 'unknown', id, url, name };
}

module.exports = { classifyRelation, parseArtifactUrl, workItemIdFromUrl };
