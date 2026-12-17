const { getConfig } = require('../../config/env');
const { listProjectBoards } = require('./boardService');

function stage(name, status, extra = {}) {
  return { name, status, ...extra };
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
      details: error.details || null,
      data: null,
      headers: {},
    };
  }
}

function outcome(result) {
  if (result.ok) return 'available';
  if (result.status === 401 || result.status === 403) return 'unauthorized';
  if (result.status === 404) return 'unavailable';
  return 'error';
}

function idsFromBacklog(data) {
  const list = data?.workItems || data?.value || [];
  return list
    .map((entry) => Number(entry?.target?.id || entry?.id))
    .filter((id) => Number.isInteger(id));
}

function mapBacklog(backlog) {
  return {
    id: backlog.id || '',
    name: backlog.name || '',
    rank: backlog.rank ?? null,
    type: backlog.type || '',
    isHidden: backlog.isHidden ?? null,
    workItemCountLimit: backlog.workItemCountLimit ?? null,
    workItemTypes: (backlog.workItemTypes || []).map((type) => type.name).filter(Boolean),
    defaultWorkItemType: backlog.defaultWorkItemType?.name || '',
    addPanelFields: (backlog.addPanelFields || []).map((field) => field.referenceName).filter(Boolean),
    columnFields: (backlog.columnFields || []).map((field) => ({
      referenceName: field.columnFieldReference?.referenceName || '',
      width: field.width ?? null,
    })),
  };
}

function mapIteration(iteration) {
  return {
    id: iteration.id || '',
    name: iteration.name || '',
    path: iteration.path || '',
    timeFrame: iteration.attributes?.timeFrame || '',
    startDate: iteration.attributes?.startDate || null,
    finishDate: iteration.attributes?.finishDate || null,
  };
}

function mapType(type) {
  return {
    name: type.name || '',
    referenceName: type.referenceName || '',
    isDisabled: type.isDisabled ?? null,
    states: Array.isArray(type.states)
      ? type.states.map((state) => ({
        name: state.name || '',
        category: state.category || '',
        color: state.color || '',
      }))
      : null,
  };
}

function mapMember(row) {
  const identity = row?.identity || row || {};
  const name = String(identity.displayName || '').trim();
  const email = String(identity.uniqueName || '').trim();
  const key = email || name;
  if (!key) return null;
  return { key, name: name || email, email: email || null };
}

async function readMembers(client, projectId, teamId, apiVersion) {
  const members = [];
  const seen = new Set();
  let count = 0;
  let token = '';
  for (let guard = 0; guard < 20; guard += 1) {
    const page = await client.get(`/_apis/projects/${encodeURIComponent(projectId)}/teams/${teamId}/members`, {
      params: {
        'api-version': apiVersion,
        $top: 100,
        ...(token ? { continuationToken: token } : {}),
      },
    });
    const rows = Array.isArray(page.data?.value) ? page.data.value : [];
    count += rows.length;
    rows.forEach((row) => {
      const member = mapMember(row);
      if (!member) return;
      const id = member.key.toLocaleLowerCase('pt-BR');
      if (seen.has(id)) return;
      seen.add(id);
      members.push(member);
    });
    token = page.headers?.['x-ms-continuationtoken'] || '';
    if (!token || rows.length < 100) break;
  }
  return { count, members };
}

async function readProcess(client, processId, apiVersion) {
  if (!processId) return { status: 'missing', process: null };
  const result = await readCall(() => client.get(`/_apis/work/processes/${processId}`, {
    params: { 'api-version': apiVersion },
  }));
  if (!result.ok) {
    return { status: outcome(result), httpStatus: result.status, message: result.message, process: null };
  }
  return {
    status: 'available',
    httpStatus: result.status,
    process: {
      typeId: result.data.typeId || processId,
      name: result.data.name || '',
      referenceName: result.data.referenceName || '',
      customizationType: result.data.customizationType || '',
      parentProcessTypeId: result.data.parentProcessTypeId || '',
      isEnabled: result.data.isEnabled ?? null,
    },
  };
}

async function readTeam(client, projectName, projectId, team, defaultTeamId, apiVersion) {
  const base = `/${encodeURIComponent(projectName)}/${encodeURIComponent(team.name)}`;
  const params = { 'api-version': apiVersion };
  const [settings, areas, iterations, backlogs, taskboard] = await Promise.all([
    readCall(() => client.get(`${base}/_apis/work/teamsettings`, { params })),
    readCall(() => client.get(`${base}/_apis/work/teamsettings/teamfieldvalues`, { params })),
    readCall(() => client.get(`${base}/_apis/work/teamsettings/iterations`, { params })),
    readCall(() => client.get(`${base}/_apis/work/backlogs`, { params })),
    readCall(() => client.get(`${base}/_apis/work/taskboardcolumns`, { params: { 'api-version': '7.1-preview.1' } })),
  ]);
  let memberCount = null;
  let members = null;
  let memberStatus = 'error';
  try {
    const roster = await readMembers(client, projectId, team.id, apiVersion);
    memberCount = roster.count;
    members = roster.members;
    memberStatus = 'available';
  } catch (error) {
    memberStatus = error.status === 401 || error.status === 403
      ? 'unauthorized'
      : (error.status === 404 ? 'unavailable' : 'error');
  }
  const backlogRows = backlogs.ok && Array.isArray(backlogs.data.value) ? backlogs.data.value : [];
  const backlogItems = [];
  if (backlogs.ok) {
    for (const backlog of backlogRows) {
      const items = await readCall(() => client.get(`${base}/_apis/work/backlogs/${encodeURIComponent(backlog.id)}/workItems`, { params }));
      backlogItems.push({
        backlogId: backlog.id,
        status: outcome(items),
        httpStatus: items.status,
        ids: items.ok ? idsFromBacklog(items.data) : [],
      });
    }
  }
  const iterationRows = iterations.ok && Array.isArray(iterations.data.value) ? iterations.data.value.map(mapIteration) : [];
  const iterationRelations = [];
  for (const iteration of iterationRows.filter((entry) => entry.timeFrame === 'current' && entry.id)) {
    const items = await readCall(() => client.get(
      `${base}/_apis/work/teamsettings/iterations/${encodeURIComponent(iteration.id)}/workitems`,
      { params },
    ));
    iterationRelations.push({
      iterationId: iteration.id,
      path: iteration.path,
      status: outcome(items),
      httpStatus: items.status,
      relations: items.ok
        ? (items.data.workItemRelations || []).map((entry) => ({
          rel: entry.rel || '',
          source: entry.source?.id || null,
          target: entry.target?.id || null,
        }))
        : [],
    });
  }

  return {
    id: team.id || '',
    name: team.name || '',
    isDefault: Boolean(defaultTeamId && team.id === defaultTeamId),
    memberCount,
    members,
    memberStatus,
    settings: settings.ok ? {
      status: 'available',
      backlogIteration: settings.data.backlogIteration
        ? { id: settings.data.backlogIteration.id, name: settings.data.backlogIteration.name, path: settings.data.backlogIteration.path || '' }
        : null,
      defaultIteration: settings.data.defaultIteration
        ? { id: settings.data.defaultIteration.id, name: settings.data.defaultIteration.name, path: settings.data.defaultIteration.path || '' }
        : null,
      defaultIterationMacro: settings.data.defaultIterationMacro || '',
      backlogVisibilities: settings.data.backlogVisibilities || {},
      bugsBehavior: settings.data.bugsBehavior || '',
      workingDays: settings.data.workingDays || [],
    } : { status: outcome(settings), httpStatus: settings.status, message: settings.message },
    areas: areas.ok ? {
      status: 'available',
      field: areas.data.field?.referenceName || '',
      defaultValue: areas.data.defaultValue || '',
      values: (areas.data.values || []).map((entry) => ({
        value: entry.value || '',
        includeChildren: entry.includeChildren ?? null,
      })),
    } : { status: outcome(areas), httpStatus: areas.status, message: areas.message, values: [] },
    iterations: iterations.ok
      ? { status: 'available', values: iterationRows }
      : { status: outcome(iterations), httpStatus: iterations.status, message: iterations.message, values: [] },
    backlogs: backlogs.ok
      ? { status: backlogRows.length ? 'available' : 'empty', values: backlogRows.map(mapBacklog) }
      : { status: outcome(backlogs), httpStatus: backlogs.status, message: backlogs.message, values: [] },
    backlogItems,
    iterationRelations,
    taskboard: taskboard.ok ? {
      status: taskboard.data.isCustomized ? 'custom' : 'not_customized',
      httpStatus: taskboard.status,
      isCustomized: taskboard.data.isCustomized ?? null,
      isValid: taskboard.data.isValid ?? null,
      columns: Array.isArray(taskboard.data.columns) ? taskboard.data.columns : [],
    } : { status: outcome(taskboard), httpStatus: taskboard.status, message: taskboard.message, columns: null },
  };
}

async function listProjectConfiguration(client, project, deps = {}) {
  const apiVersion = getConfig().apiVersion;
  const listBoards = deps.listBoards || listProjectBoards;
  const encoded = encodeURIComponent(project.id || project.name);
  const detail = await readCall(() => client.get(`/_apis/projects/${encoded}`, {
    params: { 'api-version': apiVersion, includeCapabilities: true },
  }));
  const properties = await readCall(() => client.get(`/_apis/projects/${encoded}/properties`, {
    params: { 'api-version': '7.1-preview.1' },
  }));
  const propertyRows = properties.ok && Array.isArray(properties.data.value) ? properties.data.value : [];
  const property = (name) => propertyRows.find((entry) => entry.name === name)?.value || '';
  const template = detail.ok ? detail.data.capabilities?.processTemplate || null : null;
  const confirmed = await readProcess(client, template?.templateTypeId, apiVersion);
  const declaredId = property('System.CurrentProcessTemplateId');
  const declared = declaredId && declaredId !== template?.templateTypeId
    ? await readProcess(client, declaredId, apiVersion)
    : null;
  const types = await readCall(() => client.get(`/${encodeURIComponent(project.name)}/_apis/wit/workitemtypes`, {
    params: { 'api-version': apiVersion },
  }));
  const teamsResult = await readCall(() => client.get(`/_apis/projects/${encodeURIComponent(project.name)}/teams`, {
    params: { 'api-version': apiVersion },
  }));
  if (!teamsResult.ok && teamsResult.status !== 404) {
    const error = new Error(teamsResult.message || 'Falha ao ler as equipes do projeto.');
    error.status = teamsResult.status;
    throw error;
  }
  const teams = teamsResult.ok && Array.isArray(teamsResult.data.value) ? teamsResult.data.value : [];
  const defaultTeamId = detail.ok ? detail.data.defaultTeam?.id || '' : '';
  const teamReports = [];
  for (const team of teams) {
    if (!team?.name) continue;
    teamReports.push(await readTeam(client, project.name, project.id || project.name, team, defaultTeamId, apiVersion));
  }
  let boards;
  try {
    boards = await listBoards(client, project.name);
  } catch (error) {
    error.stage = 'boards';
    throw error;
  }

  return {
    projectId: project.id || '',
    name: project.name,
    collectedAt: new Date().toISOString(),
    process: {
      capabilityName: template?.templateName || '',
      capabilityTypeId: template?.templateTypeId || '',
      capabilityStatus: detail.ok ? 'available' : outcome(detail),
      confirmed: confirmed.process,
      confirmedStatus: confirmed.status,
      declaredName: property('System.Process Template'),
      declaredId,
      declaredStatus: declared ? declared.status : (declaredId ? 'not_checked' : 'absent'),
      diverges: Boolean(
        property('System.Process Template')
        && confirmed.process?.name
        && property('System.Process Template') !== confirmed.process.name,
      ),
    },
    workItemTypes: types.ok
      ? { status: (types.data.value || []).length ? 'available' : 'empty', values: (types.data.value || []).map(mapType) }
      : { status: outcome(types), httpStatus: types.status, message: types.message, values: [] },
    teams: teamReports,
    teamStatus: teamsResult.ok ? (teams.length ? 'available' : 'empty') : outcome(teamsResult),
    boards,
    stages: [
      stage('project', detail.ok ? 'available' : outcome(detail), { httpStatus: detail.status }),
      stage('process', confirmed.status, { httpStatus: confirmed.httpStatus || null }),
      stage('workItemTypes', types.ok ? 'available' : outcome(types), { httpStatus: types.status }),
      stage('teams', teamsResult.ok ? 'available' : outcome(teamsResult), { httpStatus: teamsResult.status }),
      stage('boards', 'available', { count: boards.length }),
    ],
  };
}

module.exports = {
  listProjectConfiguration,
  outcome,
};
