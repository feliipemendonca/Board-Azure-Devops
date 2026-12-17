const { getConfig } = require('../../config/env');

function mapColumn(column) {
  const mappings = column?.stateMappings;
  const limit = column?.itemLimit;
  return {
    id: column?.id || column?.name || '',
    name: column?.name || '',
    columnType: column?.columnType || '',
    itemLimit: Number.isInteger(limit) ? limit : null,
    isSplit: typeof column?.isSplit === 'boolean' ? column.isSplit : null,
    description: column?.description || '',
    stateMappings: mappings && typeof mappings === 'object' ? { ...mappings } : {},
  };
}

function mapRows(data) {
  const rows = Array.isArray(data?.value) ? data.value : [];
  return rows.map((row) => ({
    id: row?.id || '',
    name: row?.name || '',
    color: row?.color || '',
  }));
}

function mapCardFields(data) {
  const cards = data?.cards;
  if (!cards || typeof cards !== 'object') return [];
  return Object.entries(cards).map(([type, fields]) => ({
    type,
    fields: (Array.isArray(fields) ? fields : [])
      .map((field) => field?.fieldIdentifier)
      .filter(Boolean),
  }));
}

async function readOptional(request) {
  try {
    const response = await request();
    return { ok: true, status: response.status, data: response.data };
  } catch (error) {
    return {
      ok: false,
      status: error.status || null,
      message: error.message,
      data: null,
    };
  }
}

function referenceName(field) {
  return field?.referenceName || null;
}

async function listProjectBoards(client, projectName) {
  const apiVersion = getConfig().apiVersion;
  const project = encodeURIComponent(projectName);
  const teamsResponse = await client.get(`/_apis/projects/${project}/teams`, {
    params: { 'api-version': apiVersion },
  });
  const teams = Array.isArray(teamsResponse.data?.value) ? teamsResponse.data.value : [];
  const boards = [];

  for (const team of teams) {
    if (!team?.name) continue;
    const teamName = encodeURIComponent(team.name);
    const boardsResponse = await client.get(`/${project}/${teamName}/_apis/work/boards`, {
      params: { 'api-version': apiVersion },
    });
    const teamBoards = Array.isArray(boardsResponse.data?.value) ? boardsResponse.data.value : [];

    for (const board of teamBoards) {
      if (!board?.id || !board?.name) continue;
      const boardPath = `/${project}/${teamName}/_apis/work/boards/${encodeURIComponent(board.id)}`;
      const columnsResponse = await client.get(`${boardPath}/columns`, {
        params: { 'api-version': apiVersion },
      });
      const columns = Array.isArray(columnsResponse.data?.value) ? columnsResponse.data.value : [];
      const detail = await readOptional(() => client.get(boardPath, {
        params: { 'api-version': apiVersion },
      }));
      const rows = await readOptional(() => client.get(`${boardPath}/rows`, {
        params: { 'api-version': apiVersion },
      }));
      const cards = await readOptional(() => client.get(`${boardPath}/cardsettings`, {
        params: { 'api-version': apiVersion },
      }));
      const rules = await readOptional(() => client.get(`${boardPath}/cardrulesettings`, {
        params: { 'api-version': '7.1-preview.2' },
      }));
      const charts = await readOptional(() => client.get(`${boardPath}/charts`, {
        params: { 'api-version': '7.1-preview.1' },
      }));
      const fields = detail.ok ? detail.data.fields || {} : {};
      boards.push({
        id: board.id,
        name: board.name,
        url: board.url || (detail.ok ? detail.data.url : '') || '',
        team: team.name,
        teamId: team.id || '',
        isValid: detail.ok ? detail.data.isValid ?? null : null,
        canEdit: detail.ok ? detail.data.canEdit ?? null : null,
        revision: detail.ok ? detail.data.revision ?? null : null,
        allowedMappings: detail.ok && detail.data.allowedMappings ? detail.data.allowedMappings : null,
        columnField: referenceName(fields.columnField),
        rowField: referenceName(fields.rowField),
        doneField: referenceName(fields.doneField),
        detailStatus: detail.ok ? detail.status : detail.status,
        columns: columns.map(mapColumn).filter((column) => column.name),
        rows: rows.ok ? mapRows(rows.data) : null,
        rowsStatus: rows.ok ? rows.status : rows.status,
        cardFields: cards.ok ? mapCardFields(cards.data) : null,
        cardSettings: cards.ok ? cards.data.cards || null : null,
        cardSettingsStatus: cards.ok ? cards.status : cards.status,
        rules: rules.ok ? rules.data.rules || {} : null,
        rulesStatus: rules.ok ? rules.status : rules.status,
        charts: charts.ok
          ? (charts.data.value || []).map((chart) => ({ name: chart.name || '', url: chart.url || '' }))
          : null,
        chartsStatus: charts.ok ? charts.status : charts.status,
      });
    }
  }

  return boards;
}

module.exports = { listProjectBoards };
