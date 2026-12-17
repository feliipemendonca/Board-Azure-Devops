function createInitialStatus() {
  return {
    state: 'idle',
    startedAt: null,
    finishedAt: null,
    projectsDiscovered: 0,
    projectsProcessed: 0,
    workItemsFound: 0,
    workItemsLoaded: 0,
    currentProject: null,
    message: 'Nenhuma sincronização realizada.',
    errors: [],
    diagnostics: null,
  };
}

const state = {
  projects: [],
  workItems: [],
  byId: new Map(),
  fieldCoverage: {},
  boards: {},
  configurations: {},
  repositories: {},
  lastSyncAt: null,
  status: createInitialStatus(),
};

function clone(value) {
  return structuredClone(value);
}

function getProjects() {
  return state.projects;
}

function getWorkItems() {
  return state.workItems;
}

function getWorkItem(id) {
  return state.byId.get(Number(id)) || null;
}

function getLastSyncAt() {
  return state.lastSyncAt;
}

function getFieldCoverage() {
  return state.fieldCoverage;
}

function getBoards() {
  return state.boards;
}

function getConfigurations() {
  return state.configurations;
}

function getRepositories() {
  return state.repositories;
}

function getStatus() {
  return {
    ...clone(state.status),
    lastSyncAt: state.lastSyncAt,
  };
}

function setStatus(partial) {
  state.status = {
    ...state.status,
    ...partial,
    errors: partial.errors ? clone(partial.errors) : state.status.errors,
    diagnostics: partial.diagnostics === undefined
      ? state.status.diagnostics
      : clone(partial.diagnostics),
  };
  return getStatus();
}

function replaceSnapshot({ projects, workItems, syncedAt, fieldCoverage, boards, configurations, repositories }) {
  state.projects = projects;
  state.workItems = workItems;
  state.byId = new Map(workItems.map((item) => [item.id, item]));
  state.fieldCoverage = fieldCoverage || {};
  state.boards = boards || {};
  state.configurations = configurations || {};
  state.repositories = repositories || {};
  state.lastSyncAt = syncedAt;
}

function resetMemoryStore() {
  state.projects = [];
  state.workItems = [];
  state.byId = new Map();
  state.fieldCoverage = {};
  state.boards = {};
  state.configurations = {};
  state.repositories = {};
  state.lastSyncAt = null;
  state.status = createInitialStatus();
}

module.exports = {
  getProjects,
  getWorkItems,
  getWorkItem,
  getLastSyncAt,
  getFieldCoverage,
  getBoards,
  getConfigurations,
  getRepositories,
  getStatus,
  setStatus,
  replaceSnapshot,
  resetMemoryStore,
  createInitialStatus,
};
