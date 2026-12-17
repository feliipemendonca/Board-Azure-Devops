const { getConfig } = require('../../config/env');
const { PROJECT_PAGE_SIZE } = require('./constants');

function mapProject(raw) {
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description || '',
    state: raw.state || '',
    visibility: raw.visibility || '',
    revision: raw.revision ?? null,
    lastUpdateTime: raw.lastUpdateTime || null,
    apiUrl: raw.url || '',
  };
}

async function listAllProjects(client) {
  const projects = [];
  let continuationToken;

  do {
    const response = await client.get('/_apis/projects', {
      params: {
        'api-version': getConfig().apiVersion,
        $top: PROJECT_PAGE_SIZE,
        ...(continuationToken ? { continuationToken } : {}),
      },
    });

    const page = Array.isArray(response.data?.value) ? response.data.value : [];
    projects.push(...page.map(mapProject));
    continuationToken = response.headers?.['x-ms-continuationtoken'] || '';
  } while (continuationToken);

  return projects;
}

module.exports = {
  listAllProjects,
  mapProject,
};
