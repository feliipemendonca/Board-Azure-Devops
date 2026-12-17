const { UNASSIGNED_KEY, UNASSIGNED_LABEL } = require('./workItemMapper');
const { percentOf } = require('./managementRules');
const { standardColumnKey } = require('./boardColumns');

const BLOCK_SOURCE = 'Coluna Bloqueado do quadro do time';
const PROJECT_LIMIT = 8;

function identityKey(value) {
  return String(value || '').trim().toLocaleLowerCase('pt-BR');
}

function uniqueItems(workItems) {
  const seen = new Set();
  return workItems.filter((item) => {
    if (item?.id == null) return true;
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function projectNamesOf(projects) {
  return projects.map((project) => project.name).filter(Boolean);
}

function inScope(item, names) {
  if (!names.length) return true;
  return names.includes(item.project);
}

function collectRoster(configurations, names) {
  const members = new Map();
  let teams = 0;
  let teamsWithRoster = 0;
  names.forEach((name) => {
    const teamsOfProject = configurations?.[name]?.teams;
    if (!Array.isArray(teamsOfProject)) return;
    teamsOfProject.forEach((team) => {
      teams += 1;
      if (!Array.isArray(team?.members)) return;
      teamsWithRoster += 1;
      team.members.forEach((member) => {
        const key = String(member?.key || '').trim();
        const id = identityKey(key);
        if (!id || id === identityKey(UNASSIGNED_KEY)) return;
        if (!members.has(id)) {
          members.set(id, { key, label: String(member.name || key).trim() || key });
        }
      });
    });
  });

  if (teamsWithRoster > 0) {
    return { members, roster: 'available', rosterExplanation: null };
  }
  if (teams > 0) {
    return {
      members,
      roster: 'missing',
      rosterExplanation: 'A sincronização guardou as equipes, mas não a lista de membros. Pessoas sem Issue não aparecem.',
    };
  }
  return {
    members,
    roster: 'absent',
    rosterExplanation: 'Não há equipes no recorte sincronizado. O gráfico lista só quem tem Issue.',
  };
}

function normalizeColor(value) {
  if (!value) return null;
  const raw = String(value).trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(raw)) return null;
  const rgb = raw.length === 8 ? raw.slice(2) : raw;
  return `#${rgb.toUpperCase()}`;
}

function stateColors(configurations, names) {
  const colors = new Map();
  names.forEach((name) => {
    const types = configurations?.[name]?.workItemTypes;
    if (types?.status !== 'available' || !Array.isArray(types.values)) return;
    types.values.forEach((type) => {
      (type.states || []).forEach((state) => {
        const label = String(state?.name || '').trim();
        const color = normalizeColor(state?.color);
        if (label && color && !colors.has(label)) colors.set(label, color);
      });
    });
  });
  return colors;
}

// Leitura do quadro: 'yes' na coluna Bloqueado, 'no' em outra coluna de um
// quadro do time que tem a coluna Bloqueado, 'unknown' fora desse quadro.
function blockReading(placement) {
  if (!placement?.column || !placement.standardBoard) return 'unknown';
  return placement.standard === 'blocked' ? 'yes' : 'no';
}

function projectsWithBlockedColumn(boards, names) {
  return Object.entries(boards || {})
    .filter(([project]) => !names || names.has(project))
    .filter(([, list]) => Array.isArray(list) && list.some((board) => (board.columns || [])
      .some((column) => standardColumnKey(column?.name) === 'blocked')))
    .map(([project]) => project);
}

function buildAssignee(issues, roster) {
  const counts = new Map();
  issues.forEach((item) => {
    const rawKey = item.assigneeKey || UNASSIGNED_KEY;
    const id = identityKey(rawKey) || identityKey(UNASSIGNED_KEY);
    if (!counts.has(id)) {
      counts.set(id, {
        key: rawKey || UNASSIGNED_KEY,
        label: id === identityKey(UNASSIGNED_KEY) ? UNASSIGNED_LABEL : (item.assignee || rawKey),
        count: 0,
        unassigned: id === identityKey(UNASSIGNED_KEY),
      });
    }
    const row = counts.get(id);
    row.count += 1;
    if (!row.unassigned && item.assignee) row.label = item.assignee;
    if (item.assigneeKey) row.key = item.assigneeKey;
  });

  if (roster.roster === 'available') {
    roster.members.forEach((member, id) => {
      if (counts.has(id)) return;
      counts.set(id, {
        key: member.key,
        label: member.label,
        count: 0,
        unassigned: false,
      });
    });
  }

  const points = [...counts.values()]
    .filter((entry) => (entry.unassigned ? entry.count > 0 : true))
    .map((entry) => ({
      key: entry.key,
      label: entry.label,
      count: entry.count,
      empty: entry.count === 0,
      unassigned: entry.unassigned,
    }))
    .sort((left, right) => right.count - left.count
      || left.label.localeCompare(right.label, 'pt-BR', { sensitivity: 'base' }));

  return {
    total: issues.length,
    roster: roster.roster,
    rosterExplanation: roster.rosterExplanation,
    points,
  };
}

function buildStates(issues, colors) {
  const counts = new Map();
  issues.forEach((item) => {
    const label = String(item.state || '').trim() || 'Não informado';
    counts.set(label, (counts.get(label) || 0) + 1);
  });
  const total = issues.length;
  const points = [...counts.entries()]
    .map(([label, count]) => ({
      label,
      count,
      percent: percentOf(count, total),
      color: colors.get(label) || null,
    }))
    .sort((left, right) => right.count - left.count
      || left.label.localeCompare(right.label, 'pt-BR', { sensitivity: 'base' }));
  return { total, points };
}

function buildImpediments(issues, placementOf, blockedProjects) {
  const total = issues.length;
  if (!total) {
    return {
      availability: 'no_items',
      total: 0,
      impeded: null,
      clear: null,
      unknown: 0,
      percent: null,
      source: BLOCK_SOURCE,
      explanation: 'Sem Issues neste recorte.',
    };
  }
  if (!blockedProjects.length) {
    return {
      availability: 'missing_field',
      total,
      impeded: null,
      clear: null,
      unknown: total,
      percent: null,
      source: BLOCK_SOURCE,
      explanation: 'Nenhum quadro do time destes projetos tem a coluna Bloqueado.',
    };
  }

  let impeded = 0;
  let clear = 0;
  let unknown = 0;
  issues.forEach((item) => {
    const reading = blockReading(placementOf(item));
    if (reading === 'yes') impeded += 1;
    else if (reading === 'no') clear += 1;
    else unknown += 1;
  });

  const known = impeded + clear;
  const partial = unknown > 0;
  return {
    availability: partial ? 'partial' : 'available',
    total,
    impeded,
    clear,
    unknown,
    percent: percentOf(impeded, known),
    source: BLOCK_SOURCE,
    explanation: partial
      ? `${unknown} ${unknown === 1 ? 'Issue está' : 'Issues estão'} fora de um quadro do time com a coluna Bloqueado. ${unknown === 1 ? 'Ela não entra' : 'Elas não entram'} no percentual.`
      : 'Issues na coluna Bloqueado do quadro do time, sobre as Issues desses quadros.',
  };
}

function buildPending(projects) {
  const points = projects
    .map((project) => ({
      label: project.name,
      count: project.pending?.availability === 'available' ? project.pending.value : null,
    }))
    .filter((entry) => entry.count > 0)
    .sort((left, right) => right.count - left.count
      || left.label.localeCompare(right.label, 'pt-BR', { sensitivity: 'base' }))
    .slice(0, PROJECT_LIMIT)
    .map((entry) => ({ label: entry.label, count: entry.count }));

  return {
    hint: 'Pendentes no recorte.',
    points,
  };
}

function buildOverviewCharts({
  placementOf = () => null,
  boards = {},
  workItems = [],
  projects = [],
  configurations = {},
  fieldCoverage = {},
} = {}) {
  const names = projectNamesOf(projects);
  const issues = uniqueItems(workItems)
    .filter((item) => item?.type === 'Issue' && inScope(item, names));
  return {
    byAssignee: buildAssignee(issues, collectRoster(configurations, names)),
    byState: buildStates(issues, stateColors(configurations, names)),
    impediments: buildImpediments(issues, placementOf, projectsWithBlockedColumn(boards, new Set(names))),
    pendingByProject: buildPending(projects),
  };
}

module.exports = { buildOverviewCharts };
