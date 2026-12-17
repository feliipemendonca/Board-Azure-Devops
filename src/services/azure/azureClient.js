const axios = require('axios');
const { getConfig } = require('../../config/env');
const { HttpError } = require('../../errors/httpError');
const logger = require('../../utils/logger');
const { assertReadOnly } = require('./readOnlyGuard');

const MAX_RETRIES = 4;

class AzureDevOpsError extends Error {
  constructor(message, { status = 502, details, code } = {}) {
    super(message);
    this.name = 'AzureDevOpsError';
    this.status = status;
    this.details = details;
    this.code = code;
  }
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function azureMessage(data) {
  if (!data) return undefined;
  if (typeof data === 'string') return data.slice(0, 500);
  if (typeof data.message === 'string') return data.message.slice(0, 500);
  return undefined;
}

function mapAzureError(error) {
  if (error instanceof AzureDevOpsError) return error;
  if (error instanceof HttpError) return error;

  const status = error.response?.status;
  const details = azureMessage(error.response?.data);
  let message = 'Falha ao consultar o Azure DevOps.';

  if (status === 401 || status === 203) {
    message = 'Autenticação recusada. Verifique o Personal Access Token e os escopos de leitura.';
  } else if (status === 403) {
    message = 'O token não tem permissão para ler este recurso no Azure DevOps.';
  } else if (status === 404) {
    message = 'Recurso não encontrado no Azure DevOps.';
  } else if (status === 429) {
    message = 'O Azure DevOps limitou a quantidade de requisições. Tente sincronizar novamente em instantes.';
  } else if (error.code === 'ECONNABORTED') {
    message = 'Tempo esgotado ao consultar o Azure DevOps.';
  } else if (!error.response) {
    message = 'Não foi possível conectar ao Azure DevOps.';
  } else if (status) {
    message = `O Azure DevOps retornou o status ${status}.`;
  }

  return new AzureDevOpsError(message, {
    status: status && status >= 400 ? status : 502,
    details: details ? logger.redact(details) : undefined,
    code: error.code,
  });
}

function isHtmlPayload(response) {
  const contentType = String(response.headers?.['content-type'] || '');
  if (response.status === 203 || contentType.includes('text/html')) return true;
  return typeof response.data === 'string';
}

function createAzureClient(options = {}) {
  const config = getConfig();
  if (!config.pat) {
    throw new HttpError(400, 'Personal Access Token não configurado. Defina AZURE_DEVOPS_PAT no arquivo .env e reinicie o servidor.');
  }

  const authorization = `Basic ${Buffer.from(`:${config.pat}`).toString('base64')}`;
  let requestCount = 0;

  const client = axios.create({
    baseURL: `https://dev.azure.com/${encodeURIComponent(config.organization)}`,
    timeout: config.timeoutMs,
    headers: {
      Authorization: authorization,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  });

  client.interceptors.request.use((request) => {
    const url = `${request.baseURL || ''}${request.url || ''}`;
    assertReadOnly(request.method, url);
    requestCount += 1;
    if (options.onRequest) options.onRequest(request);
    logger.debug('Requisição ao Azure DevOps', {
      method: request.method,
      url: request.url,
    });
    return request;
  });

  client.interceptors.response.use(async (response) => {
    if (isHtmlPayload(response)) {
      throw new AzureDevOpsError(
        'Autenticação recusada. Verifique o Personal Access Token e os escopos de leitura.',
        { status: 401 },
      );
    }
    return response;
  }, async (error) => {
    if (error instanceof AzureDevOpsError || error instanceof HttpError) throw error;

    const request = error.config || {};
    const status = error.response?.status;
    request.__retryCount = request.__retryCount || 0;

    if (status === 429 && request.__retryCount < MAX_RETRIES) {
      request.__retryCount += 1;
      const retryAfter = Number(error.response?.headers?.['retry-after'] || 1);
      const waitMs = Math.min((Number.isFinite(retryAfter) ? retryAfter : 1) * 1000, 30000);
      logger.warn('Limite de requisições do Azure DevOps atingido', {
        waitMs,
        attempt: request.__retryCount,
        url: request.url,
      });
      await delay(waitMs);
      return client.request(request);
    }

    throw mapAzureError(error);
  });

  return {
    client,
    getRequestCount: () => requestCount,
  };
}

module.exports = {
  createAzureClient,
  mapAzureError,
  AzureDevOpsError,
};
