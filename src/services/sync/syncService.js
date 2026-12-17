const store = require('../../store/memoryStore');
const { getConfig, isPatConfigured, assertOrganization } = require('../../config/env');
const { HttpError } = require('../../errors/httpError');
const logger = require('../../utils/logger');
const { createAzureClient } = require('../azure/azureClient');
const { listAllProjects } = require('../azure/projectService');
const { listWorkItemIds, getWorkItemsByIds, getWorkItemFields, listStateCategories } = require('../azure/workItemService');
const { listProjectBoards } = require('../azure/boardService');
const { listProjectConfiguration } = require('../azure/configurationService');
const { attachProjectContext, listRepositories } = require('../azure/contextService');
const { mapWorkItem } = require('../../domain/workItemMapper');
const { BATCH_SIZE, WIQL_PAGE_SIZE } = require('../azure/constants');

const COVERAGE_FIELDS = {
  dueDate: 'Microsoft.VSTS.Scheduling.DueDate',
  targetDate: 'Microsoft.VSTS.Scheduling.TargetDate',
  closedDate: 'Microsoft.VSTS.Common.ClosedDate',
  blocked: 'Microsoft.VSTS.CMMI.Blocked',
};

function coverageFromFields(fields) {
  const present = new Set(fields || []);
  return {
    dueDate: present.has(COVERAGE_FIELDS.dueDate),
    targetDate: present.has(COVERAGE_FIELDS.targetDate),
    closedDate: present.has(COVERAGE_FIELDS.closedDate),
    blocked: present.has(COVERAGE_FIELDS.blocked),
    boardColumn: present.has('System.BoardColumn'),
  };
}

let running = false;
let currentDone = Promise.resolve();

function waitForSync() {
  return currentDone;
}

function resetSyncLock() {
  running = false;
}

function diagnosticsFor(config, extras) {
  return {
    organization: config.organization,
    apiVersion: config.apiVersion,
    batchSize: BATCH_SIZE,
    wiqlPageSize: WIQL_PAGE_SIZE,
    requestCount: extras.requestCount,
    durationMs: extras.durationMs,
    fieldMode: extras.fieldMode || null,
    droppedFields: extras.droppedFields || [],
    missingCount: extras.missingCount || 0,
    missingSample: extras.missingSample || [],
    context: extras.context || null,
  };
}

function boardFieldNames(boards) {
  const fields = new Set();
  (boards || []).forEach((board) => {
    ['columnField', 'rowField', 'doneField'].forEach((key) => {
      if (board?.[key]) fields.add(board[key]);
    });
    (Array.isArray(board?.cardFields) ? board.cardFields : []).forEach((group) => {
      (group.fields || []).forEach((field) => {
        if (typeof field === 'string' && field.includes('.')) fields.add(field);
      });
    });
  });
  return [...fields];
}

function errorEntry(error, project) {
  return {
    project: project || null,
    message: logger.redact(error.message || 'Falha ao consultar o Azure DevOps.'),
    status: error.status || null,
    details: error.details ? logger.redact(String(error.details).slice(0, 400)) : null,
  };
}

async function runSync(deps = {}) {
  const config = getConfig();
  assertOrganization(config.organization);
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();

  const listProjects = deps.listProjects || listAllProjects;
  const listIds = deps.listWorkItemIds || listWorkItemIds;
  const loadItems = deps.getWorkItemsByIds || getWorkItemsByIds;
  const listCategories = deps.listStateCategories || listStateCategories;

  let client = deps.client || null;
  let counter = { getRequestCount: () => 0 };

  if (!client && !deps.listProjects) {
    const azure = createAzureClient();
    client = azure.client;
    counter = azure;
  }

  try {
    logger.info('Sincronização iniciada', { organization: config.organization });
    const projects = await listProjects(client);
    store.setStatus({
      projectsDiscovered: projects.length,
      projectsProcessed: 0,
      workItemsFound: 0,
      workItemsLoaded: 0,
    });

    const collected = [];
    const errors = [];
    const droppedFields = new Set();
    const missing = [];
    const fieldCoverage = {};
    const projectBoards = {};
    const projectConfigurations = {};
    const projectRepositories = {};
    const contextTotals = {
      comments: 0,
      revisions: 0,
      relations: {},
      commits: 0,
      commitsResolved: 0,
      pullRequests: 0,
      branches: 0,
      attachments: 0,
      repositories: 0,
      failures: 0,
      notCollected: 0,
    };
    function addContext(summary) {
      if (!summary) return;
      ['comments', 'revisions', 'commits', 'commitsResolved', 'pullRequests', 'branches', 'attachments', 'repositories', 'failures', 'notCollected'].forEach((key) => {
        contextTotals[key] += summary[key] || 0;
      });
      Object.entries(summary.relations || {}).forEach(([type, count]) => {
        contextTotals.relations[type] = (contextTotals.relations[type] || 0) + count;
      });
    }
    const previousBoards = store.getBoards();
    const previousConfigurations = store.getConfigurations();
    const previousRepositories = store.getRepositories();
    const enrich = deps.attachContext || ((client && !deps.getWorkItemsByIds) ? attachProjectContext : null);
    const listBoards = deps.listBoards || listProjectBoards;
    const readConfiguration = deps.listConfiguration || ((client && !deps.listBoards) ? listProjectConfiguration : null);
    let found = 0;
    let loaded = 0;
    let fieldMode = 'full';
    let processed = 0;
    let itemFailures = 0;

    function keepPreviousConfiguration(projectName, error) {
      if (previousBoards[projectName]) {
        projectBoards[projectName] = previousBoards[projectName];
        projectConfigurations[projectName] = previousConfigurations[projectName] || null;
        errors.push({
          project: projectName,
          message: 'A configuração deste projeto não foi atualizada. A última configuração válida foi mantida.',
          status: error.status || null,
          details: error.details || error.message || null,
        });
        return;
      }
      projectBoards[projectName] = null;
      projectConfigurations[projectName] = null;
      errors.push(errorEntry(error, projectName));
    }

    for (const project of projects) {
      store.setStatus({ currentProject: project.name });
      let projectIds = [];
      try {
        const ids = await listIds(client, project.name);
        projectIds = ids;
        found += ids.length;
        store.setStatus({ workItemsFound: found });

        if (ids.length) {
        const batch = await loadItems(client, ids);
        fieldCoverage[project.name] = coverageFromFields(batch.fields);
        if (batch.fieldMode === 'reduced') fieldMode = 'reduced';
        (batch.dropped || []).forEach((field) => droppedFields.add(field));
        (batch.missingIds || []).forEach((id) => missing.push({ id, project: project.name }));

        let stateCategories = new Map();
        if (client || deps.listStateCategories) {
          try {
            stateCategories = await listCategories(client, project.name) || new Map();
          } catch (error) {
            logger.warn('Categorias oficiais de status indisponíveis para o projeto', {
              project: project.name,
              message: error.message,
              status: error.status || null,
            });
          }
        }

        const mapped = (batch.items || []).map((raw) => mapWorkItem(raw, {
          organization: config.organization,
          project,
          stateCategories,
        }));
        collected.push(...mapped);
        loaded += mapped.length;

        logger.info('Projeto sincronizado', {
          project: project.name,
          ids: ids.length,
          loaded: mapped.length,
        });
        }
      } catch (error) {
        itemFailures += 1;
        errors.push(errorEntry(error, project.name));
        logger.error('Falha ao sincronizar projeto', {
          project: project.name,
          message: error.message,
          status: error.status || null,
        });
      }

      if (readConfiguration) {
        try {
          const configuration = await readConfiguration(client, project);
          projectConfigurations[project.name] = configuration;
          projectBoards[project.name] = Array.isArray(configuration?.boards) ? configuration.boards : [];
        } catch (error) {
          keepPreviousConfiguration(project.name, error);
          logger.warn('Configuração indisponível para o projeto', {
            project: project.name,
            message: error.message,
            status: error.status || null,
          });
        }
      } else if (client || deps.listBoards) {
        try {
          projectBoards[project.name] = await listBoards(client, project.name);
          projectConfigurations[project.name] = previousConfigurations[project.name] || null;
        } catch (error) {
          keepPreviousConfiguration(project.name, error);
          logger.warn('Boards indisponíveis para o projeto', {
            project: project.name,
            message: error.message,
            status: error.status || null,
          });
        }
      }

      if (client && !deps.getWorkItemsByIds && projectIds.length && Array.isArray(projectBoards[project.name])) {
        const fields = boardFieldNames(projectBoards[project.name]);
        if (fields.length) {
          try {
            const extra = await getWorkItemFields(client, projectIds, fields);
            collected.forEach((item) => {
              if (item.project !== project.name) return;
              const row = extra.values.get(item.id);
              if (row) item.boardFields = row;
            });
          } catch (error) {
            logger.warn('Campos de coluna do board não foram lidos', {
              project: project.name,
              message: error.message,
              status: error.status || null,
            });
          }
        }
      }

      if (enrich && projectIds.length) {
        try {
          const context = await enrich(client, {
            project,
            items: collected.filter((item) => item.project === project.name),
            previousItems: store.getWorkItems().filter((item) => item.project === project.name),
          });
          if (context?.repositories) projectRepositories[project.name] = context.repositories;
          addContext(context?.summary);
          if (context?.summary?.failures) {
            errors.push({
              project: project.name,
              message: 'Comentários, histórico ou vínculos deste projeto não foram lidos por completo.',
              status: null,
              details: null,
            });
          }
        } catch (error) {
          errors.push(errorEntry(error, project.name));
          if (previousRepositories[project.name]) projectRepositories[project.name] = previousRepositories[project.name];
          collected.forEach((item) => {
            if (item.project !== project.name || item.comments) return;
            const previous = store.getWorkItem(item.id);
            if (!previous?.comments) return;
            item.comments = previous.comments;
            item.history = previous.history;
            item.links = previous.links;
            item.development = previous.development;
          });
          logger.warn('Contexto do work item não foi atualizado', {
            project: project.name,
            message: error.message,
            status: error.status || null,
          });
        }
      } else if (client && !deps.getWorkItemsByIds && !deps.attachContext) {
        try {
          const repositories = await listRepositories(client, project.name);
          projectRepositories[project.name] = repositories;
          addContext({ repositories: repositories.status === 'success' ? (repositories.items || []).length : 0, failures: repositories.status === 'error' || repositories.status === 'unauthorized' ? 1 : 0 });
          if (repositories.status === 'error' || repositories.status === 'unauthorized') {
            errors.push({
              project: project.name,
              message: repositories.message || 'Os repositórios deste projeto não foram lidos.',
              status: null,
              details: null,
            });
          }
        } catch (error) {
          errors.push(errorEntry(error, project.name));
          if (previousRepositories[project.name]) projectRepositories[project.name] = previousRepositories[project.name];
        }
      }

      processed += 1;
      store.setStatus({
        projectsProcessed: processed,
        workItemsLoaded: loaded,
        workItemsFound: found,
      });
    }

    const finishedAt = new Date().toISOString();
    const diagnostics = diagnosticsFor(config, {
      requestCount: counter.getRequestCount(),
      durationMs: Date.now() - startedMs,
      fieldMode,
      droppedFields: [...droppedFields],
      missingCount: missing.length,
      missingSample: missing.slice(0, 50),
      context: contextTotals,
    });
    const allFailed = projects.length > 0
      && collected.length === 0
      && itemFailures === projects.length;

    if (allFailed) {
      store.setStatus({
        state: 'error',
        startedAt,
        finishedAt,
        currentProject: null,
        message: 'Nenhum projeto pôde ser sincronizado. Os dados da sincronização anterior foram mantidos.',
        errors,
        projectsDiscovered: projects.length,
        projectsProcessed: processed,
        diagnostics,
      });
      logger.error('Sincronização encerrada sem dados novos', { projects: projects.length });
      return store.getStatus();
    }

    const repositories = {};
    projects.forEach((project) => {
      repositories[project.name] = projectRepositories[project.name] || previousRepositories[project.name] || null;
    });
    store.replaceSnapshot({
      projects,
      workItems: collected,
      syncedAt: finishedAt,
      fieldCoverage,
      boards: projectBoards,
      configurations: projectConfigurations,
      repositories,
    });
    const stateName = errors.length ? 'partial' : 'success';
    store.setStatus({
      state: stateName,
      startedAt,
      finishedAt,
      currentProject: null,
      message: errors.length
        ? 'Sincronização concluída com erros em parte dos projetos.'
        : 'Sincronização concluída.',
      errors,
      projectsDiscovered: projects.length,
      projectsProcessed: processed,
      workItemsFound: found,
      workItemsLoaded: loaded,
      diagnostics,
    });

    logger.info('Sincronização concluída', {
      state: stateName,
      projects: projects.length,
      workItems: loaded,
      errors: errors.length,
    });
    return store.getStatus();
  } catch (error) {
    logger.error('Sincronização interrompida', {
      message: error.message,
      status: error.status || null,
    });
    store.setStatus({
      state: 'error',
      startedAt,
      finishedAt: new Date().toISOString(),
      currentProject: null,
      message: logger.redact(error.message || 'Falha ao sincronizar com o Azure DevOps.'),
      errors: [errorEntry(error)],
      diagnostics: diagnosticsFor(config, {
        requestCount: counter.getRequestCount(),
        durationMs: Date.now() - startedMs,
      }),
    });
    return store.getStatus();
  }
}

function startSync(runner) {
  if (!isPatConfigured()) {
    throw new HttpError(
      400,
      'Personal Access Token não configurado. Defina AZURE_DEVOPS_PAT no arquivo .env e reinicie o servidor.',
    );
  }

  assertOrganization(getConfig().organization);

  if (running) {
    throw new HttpError(409, 'Já existe uma sincronização em andamento.');
  }

  running = true;
  store.setStatus({
    state: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    currentProject: null,
    message: 'Sincronização em andamento.',
    errors: [],
    diagnostics: null,
    projectsDiscovered: 0,
    projectsProcessed: 0,
    workItemsFound: 0,
    workItemsLoaded: 0,
  });

  const execute = runner || (() => runSync());
  currentDone = Promise.resolve()
    .then(() => execute())
    .catch((error) => {
      logger.error('Erro não tratado na sincronização', { message: error.message });
      store.setStatus({
        state: 'error',
        finishedAt: new Date().toISOString(),
        currentProject: null,
        message: logger.redact(error.message || 'Falha ao sincronizar com o Azure DevOps.'),
        errors: [errorEntry(error)],
      });
    })
    .finally(() => {
      running = false;
    });

  return store.getStatus();
}

module.exports = {
  startSync,
  runSync,
  waitForSync,
  resetSyncLock,
};
