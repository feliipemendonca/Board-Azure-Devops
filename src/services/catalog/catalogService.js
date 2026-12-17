const store = require('../../store/memoryStore');
const { getConfig } = require('../../config/env');
const { HttpError } = require('../../errors/httpError');
const { boardPlacement, hasTeamBoard } = require('../../domain/boardReport');
const { toDateKey } = require('../../domain/dates');
const { buildDashboard } = require('../../domain/dashboard');
const { buildManagement } = require('../../domain/managementReport');
const { signalsFor } = require('../../domain/managementRules');
const { sanitizeHtml } = require('../../domain/sanitizeHtml');
const { toWorkItemDto, UNASSIGNED_KEY } = require('../../domain/workItemMapper');
const { buildWorkItemDetail } = require('../../domain/workItemDetail');
const { queryWorkItems, filterWorkItems, groupKanban, DATE_FIELDS } = require('../../domain/workItemQuery');
const { projectWebUrl } = require('../azure/links');

function countsByProject(workItems) {
  const counts = new Map();

  workItems.forEach((item) => {
    const current = counts.get(item.project) || { total: 0, open: 0, completed: 0 };
    current.total += 1;
    if (item.stateCategory === 'completed') current.completed += 1;
    else if (item.stateCategory === 'open') current.open += 1;
    counts.set(item.project, current);
  });

  return counts;
}

function listProjects() {
  const organization = getConfig().organization;
  const counts = countsByProject(store.getWorkItems());

  return store.getProjects()
    .map((project) => {
      const count = counts.get(project.name) || { total: 0, open: 0, completed: 0 };
      return {
        ...project,
        webUrl: projectWebUrl(organization, project.name),
        workItemCount: count.total,
        openCount: count.open,
        completedCount: count.completed,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR', { sensitivity: 'base' }));
}

function projectBoards(project) {
  const boards = store.getBoards()?.[project];
  return Array.isArray(boards) ? boards : [];
}

// Coluna de cada item nos quadros lidos do projeto (mesma regra do kanban do projeto).
function boardPlacer(fieldCoverage) {
  return (item) => boardPlacement(
    item,
    projectBoards(item.project),
    Boolean(fieldCoverage?.[item.project]?.boardColumn),
  );
}

function readContext() {
  const fieldCoverage = store.getFieldCoverage();
  return {
    fieldCoverage,
    now: new Date(),
    placementOf: boardPlacer(fieldCoverage),
    teamBoardOf: (item) => hasTeamBoard(projectBoards(item.project)),
  };
}

// Mesmo critério de pendente dos indicadores (coluna do quadro do time).
function isPending(item, context) {
  return signalsFor(item, {
    fieldCoverage: context.fieldCoverage,
    today: toDateKey(context.now),
    placement: context.placementOf(item),
    teamBoard: context.teamBoardOf(item),
  }).pending;
}

function listWorkItems(parsed) {
  return queryWorkItems(store.getWorkItems(), parsed, readContext());
}

function getKanban(parsed) {
  const context = readContext();
  const items = filterWorkItems(store.getWorkItems(), parsed, context);
  const projects = new Set(items.map((item) => item.project));
  if (parsed.project) {
    const match = store.getProjects().find((project) => project.name === parsed.project || project.id === parsed.project);
    if (match) projects.add(match.name);
  }
  const boards = [...projects]
    .sort((left, right) => String(left).localeCompare(String(right), 'pt-BR', { sensitivity: 'base' }))
    .flatMap(projectBoards);
  return groupKanban(items, {
    placementOf: context.placementOf,
    boards,
  });
}

function getWorkItemDetail(id) {
  if (!/^\d+$/.test(String(id || ''))) {
    throw new HttpError(400, 'O identificador do work item deve ser numérico.');
  }

  const item = store.getWorkItem(id);
  if (!item) {
    throw new HttpError(404, 'Item de trabalho não encontrado na última sincronização.');
  }

  const boards = store.getBoards()?.[item.project];
  const comments = commentResource(item.comments);
  const history = item.history || {
    status: 'not_collected',
    syncedAt: null,
    message: 'O histórico não foi coletado nesta sincronização.',
    items: [],
  };
  const development = item.development || {
    status: 'not_collected',
    syncedAt: null,
    message: 'Os vínculos de desenvolvimento não foram coletados nesta sincronização.',
    repositories: store.getRepositories()?.[item.project] || null,
    branches: [],
    commits: [],
    pullRequests: [],
    builds: [],
  };
  const detail = buildWorkItemDetail(item, {
    items: store.getWorkItems(),
    boards: Array.isArray(boards) ? boards : [],
  });
  return {
    ...toWorkItemDto(item),
    descriptionHtml: sanitizeHtml(item.description),
    acceptanceHtml: sanitizeHtml(item.acceptanceCriteria || ''),
    comments,
    history,
    development,
    ...detail,
    collectionStatus: {
      comments: comments.status,
      history: history.status,
      development: development.status,
      relations: detail.relations?.linksStatus || 'not_collected',
    },
  };
}

function commentResource(resource) {
  if (!resource) {
    return {
      status: 'not_collected',
      syncedAt: null,
      message: 'Comentários não foram coletados nesta sincronização.',
      items: [],
    };
  }
  return {
    ...resource,
    items: (resource.items || []).map((comment) => {
      const source = comment.renderedText || (String(comment.format || '').toLowerCase() === 'html' ? comment.text : '');
      return { ...comment, renderedHtml: sanitizeHtml(source) };
    }),
  };
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'pt-BR', { sensitivity: 'base' }));
}

function assigneeLabel(item) {
  if (item.assigneeEmail && item.assigneeEmail !== item.assignee) {
    return `${item.assignee} (${item.assigneeEmail})`;
  }
  return item.assignee;
}

function getFilters() {
  const items = store.getWorkItems();
  const assignees = new Map();

  items.forEach((item) => {
    if (!assignees.has(item.assigneeKey)) {
      assignees.set(item.assigneeKey, assigneeLabel(item));
    }
  });

  return {
    projects: uniqueSorted(store.getProjects().map((project) => project.name)),
    assignees: [...assignees.entries()]
      .map(([key, label]) => ({ key, label }))
      .sort((left, right) => left.label.localeCompare(right.label, 'pt-BR', { sensitivity: 'base' })),
    states: uniqueSorted(items.map((item) => item.state)),
    types: uniqueSorted(items.map((item) => item.type)),
    dateFields: DATE_FIELDS,
    priorities: [...new Set(items.map((item) => item.priority).filter((value) => value != null))].sort((left, right) => left - right),
    syncedAt: store.getLastSyncAt(),
  };
}

function rosterMembers(configurations, projects) {
  const members = [];
  const seen = new Set();
  projects.forEach((project) => {
    const teams = configurations?.[project.name]?.teams;
    if (!Array.isArray(teams)) return;
    teams.forEach((team) => {
      if (!Array.isArray(team?.members)) return;
      team.members.forEach((member) => {
        const key = String(member?.key || '').trim();
        const id = key.toLocaleLowerCase('pt-BR');
        if (!id || id === UNASSIGNED_KEY || seen.has(id)) return;
        seen.add(id);
        members.push({ key, name: String(member.name || key).trim() || key });
      });
    });
  });
  return members;
}

function managementContext(parsed) {
  const context = readContext();
  const projects = store.getProjects().filter((project) => {
    if (!parsed.project) return true;
    return project.name === parsed.project || project.id === parsed.project;
  });
  const presence = {};
  store.getWorkItems().forEach((item) => {
    if (parsed.project && item.project !== parsed.project && item.projectId !== parsed.project) return;
    presence[item.project] = (presence[item.project] || 0) + 1;
  });
  const universe = filterWorkItems(store.getWorkItems(), { ...parsed, project: '' }, context);
  const organizationPending = universe.filter((item) => isPending(item, context)).length;
  return {
    projects,
    workItems: filterWorkItems(store.getWorkItems(), parsed, context),
    completionItems: filterWorkItems(store.getWorkItems(), { ...parsed, from: '', to: '' }, context),
    personItems: filterWorkItems(store.getWorkItems(), { ...parsed, includeTasks: true }, context),
    personCompletions: filterWorkItems(store.getWorkItems(), { ...parsed, from: '', to: '', includeTasks: true }, context),
    rosterMembers: parsed.assignee ? [] : rosterMembers(store.getConfigurations(), projects),
    taskItems: store.getWorkItems().filter((item) => item.type === 'Task'
      && (!parsed.project || item.project === parsed.project || item.projectId === parsed.project)),
    presence,
    fieldCoverage: context.fieldCoverage,
    now: context.now,
    organizationPending,
    boards: store.getBoards(),
    configurations: store.getConfigurations(),
    period: { from: parsed.from || '', to: parsed.to || '' },
  };
}

function getDashboard() {
  const context = readContext();
  return {
    ...buildDashboard(store.getProjects(), store.getWorkItems(), context),
    syncedAt: store.getLastSyncAt(),
  };
}

function getManagement(parsed) {
  return {
    ...buildManagement(managementContext(parsed)),
    syncedAt: store.getLastSyncAt(),
  };
}

module.exports = {
  listProjects,
  listWorkItems,
  getKanban,
  getWorkItemDetail,
  getFilters,
  getDashboard,
  getManagement,
};
