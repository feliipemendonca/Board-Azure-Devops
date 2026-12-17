const { getConfig } = require('../../config/env');
const { HttpError } = require('../../errors/httpError');
const logger = require('../../utils/logger');
const { OFFICIAL_CATEGORIES, stateKey } = require('../../domain/workItemClassification');
const {
  BATCH_SIZE,
  WIQL_PAGE_SIZE,
  CORE_FIELDS,
  FULL_FIELDS,
} = require('./constants');

function escapeWiqlLiteral(value) {
  return String(value).replace(/'/g, "''");
}

function assertSafeId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 0) {
    throw new HttpError(500, 'A paginação WIQL recebeu um identificador inválido.');
  }
  return id;
}

function buildWiql(projectName, lastId) {
  const safeId = assertSafeId(lastId);
  const project = escapeWiqlLiteral(projectName);
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${project}' AND [System.Id] > ${safeId} ORDER BY [System.Id] ASC`;
}

function chunkIds(ids, size = BATCH_SIZE) {
  if (!Number.isInteger(size) || size < 1 || size > BATCH_SIZE) {
    throw new HttpError(500, `Cada lote de work items deve ter entre 1 e ${BATCH_SIZE} identificadores.`);
  }

  const chunks = [];
  for (let index = 0; index < ids.length; index += size) {
    chunks.push(ids.slice(index, index + size));
  }
  return chunks;
}

async function collectWorkItemIds(fetchPage, pageSize) {
  const ids = [];
  let lastId = 0;

  while (true) {
    const page = await fetchPage(lastId);
    if (!Array.isArray(page) || page.length === 0) break;

    page.forEach((id) => {
      ids.push(assertSafeId(id));
    });

    const previousId = lastId;
    lastId = ids[ids.length - 1];
    if (lastId <= previousId || page.length < pageSize) break;
  }

  return ids;
}

function extractMissingField(details) {
  const text = String(details || '');
  const quoted = text.match(/field '([^']+)'/i);
  if (quoted) return quoted[1];
  const reference = text.match(/reference name '?([A-Za-z0-9_.]+)'?/i);
  return reference ? reference[1] : null;
}

async function fetchWorkItemBatches(ids, requestBatch, options = {}) {
  const batchSize = options.batchSize || BATCH_SIZE;
  const coreFields = options.coreFields || CORE_FIELDS;
  const fields = [...(options.fields || FULL_FIELDS)];
  const dropped = [];
  const items = [];
  const missingIds = [];

  async function requestChunk(chunk) {
    while (true) {
      try {
        return await requestBatch(chunk, fields);
      } catch (error) {
        const fieldName = error.fieldName || extractMissingField(error.details || error.message);
        const canDrop = error.status === 400
          && fieldName
          && fields.includes(fieldName)
          && !coreFields.includes(fieldName);

        if (!canDrop) throw error;

        fields.splice(fields.indexOf(fieldName), 1);
        dropped.push(fieldName);
        logger.warn('Campo opcional não existe neste processo e foi removido da consulta', {
          field: fieldName,
        });
      }
    }
  }

  for (const chunk of chunkIds(ids, batchSize)) {
    const page = await requestChunk(chunk);
    const received = Array.isArray(page) ? page : [];
    items.push(...received);
    const found = new Set(received.map((item) => Number(item.id)));
    chunk.forEach((id) => {
      if (!found.has(Number(id))) missingIds.push(Number(id));
    });
  }

  return {
    items,
    missingIds,
    dropped,
    fieldMode: dropped.length ? 'reduced' : 'full',
    fields: [...fields],
  };
}

async function listWorkItemIds(client, projectName) {
  return collectWorkItemIds(async (lastId) => {
    const response = await client.post(
      `/${encodeURIComponent(projectName)}/_apis/wit/wiql`,
      { query: buildWiql(projectName, lastId) },
      {
        params: {
          'api-version': getConfig().apiVersion,
          $top: WIQL_PAGE_SIZE,
        },
      },
    );

    const page = Array.isArray(response.data?.workItems) ? response.data.workItems : [];
    return page.map((item) => item.id);
  }, WIQL_PAGE_SIZE);
}

async function requestBatch(client, ids, fields) {
  const response = await client.post('/_apis/wit/workitemsbatch', {
    ids,
    fields,
    errorPolicy: 'omit',
  }, {
    params: { 'api-version': getConfig().apiVersion },
  });

  return Array.isArray(response.data?.value) ? response.data.value : [];
}

function indexStates(map, typeName, states) {
  if (!typeName || !Array.isArray(states)) return;
  states.forEach((state) => {
    if (!state || typeof state.name !== 'string' || !OFFICIAL_CATEGORIES.includes(state.category)) return;
    map.set(stateKey(typeName, state.name), state.category);
  });
}

async function listStateCategories(client, projectName) {
  const map = new Map();
  const apiVersion = getConfig().apiVersion;
  const encodedProject = encodeURIComponent(projectName);

  let types = [];
  try {
    const response = await client.get(`/${encodedProject}/_apis/wit/workitemtypes`, {
      params: { 'api-version': apiVersion },
    });
    types = Array.isArray(response.data?.value) ? response.data.value : [];
  } catch (error) {
    logger.warn('Não foi possível ler as categorias oficiais de status', {
      project: projectName,
      message: error.message,
      status: error.status || null,
    });
    return map;
  }

  for (const type of types) {
    const name = type?.name;
    if (!name) continue;
    if (Array.isArray(type.states) && type.states.length) {
      indexStates(map, name, type.states);
      continue;
    }

    try {
      const response = await client.get(
        `/${encodedProject}/_apis/wit/workitemtypes/${encodeURIComponent(name)}/states`,
        { params: { 'api-version': apiVersion } },
      );
      const states = Array.isArray(response.data?.value) ? response.data.value : [];
      indexStates(map, name, states);
    } catch (error) {
      logger.warn('Não foi possível ler os status de um tipo', {
        project: projectName,
        type: name,
        message: error.message,
        status: error.status || null,
      });
    }
  }

  return map;
}

async function getWorkItemFields(client, ids, fields) {
  const requested = [...new Set(['System.Id', ...(fields || [])])];
  if (!ids.length || requested.length < 2) {
    return { values: new Map(), dropped: [] };
  }
  const batch = await fetchWorkItemBatches(
    ids,
    (chunk, batchFields) => requestBatch(client, chunk, batchFields),
    { fields: requested, coreFields: ['System.Id'] },
  );
  const values = new Map();
  batch.items.forEach((item) => {
    const row = {};
    requested.forEach((field) => {
      if (field !== 'System.Id' && item.fields && Object.hasOwn(item.fields, field)) {
        row[field] = item.fields[field] ?? null;
      }
    });
    values.set(Number(item.id), row);
  });
  return { values, dropped: batch.dropped };
}

async function getWorkItemsByIds(client, ids) {
  if (!ids.length) {
    return {
      items: [],
      missingIds: [],
      dropped: [],
      fieldMode: 'full',
      fields: [...FULL_FIELDS],
    };
  }

  return fetchWorkItemBatches(ids, (chunk, fields) => requestBatch(client, chunk, fields));
}

module.exports = {
  escapeWiqlLiteral,
  buildWiql,
  chunkIds,
  collectWorkItemIds,
  extractMissingField,
  fetchWorkItemBatches,
  listWorkItemIds,
  listStateCategories,
  getWorkItemsByIds,
  getWorkItemFields,
};
