const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { HttpError } = require('../src/errors/httpError');
const { assertReadOnly } = require('../src/services/azure/readOnlyGuard');
const { mapAzureError, AzureDevOpsError } = require('../src/services/azure/azureClient');

describe('proteção de leitura do Azure DevOps', () => {
  test('permite consulta de projetos, WIQL e lote', () => {
    assert.doesNotThrow(() => assertReadOnly('get', 'https://dev.azure.com/AzureDevOps/_apis/projects'));
    assert.doesNotThrow(() => assertReadOnly('post', 'https://dev.azure.com/AzureDevOps/Alpha/_apis/wit/wiql?api-version=7.1'));
    assert.doesNotThrow(() => assertReadOnly('post', 'https://dev.azure.com/AzureDevOps/_apis/wit/workitemsbatch?api-version=7.1'));
  });

  test('bloqueia criação, alteração e exclusão', () => {
    ['post', 'patch', 'put', 'delete'].forEach((method) => {
      if (method === 'post') return;
      assert.throws(
        () => assertReadOnly(method, 'https://dev.azure.com/AzureDevOps/_apis/wit/workitems/1'),
        (error) => error instanceof HttpError && error.status === 403,
      );
    });
    assert.throws(
      () => assertReadOnly('post', 'https://dev.azure.com/AzureDevOps/Alpha/_apis/wit/workitems'),
      (error) => error instanceof HttpError && error.status === 403,
    );
  });
});

describe('erros da API do Azure DevOps', () => {
  test('traduz falha de autenticação sem devolver o token', () => {
    process.env.AZURE_DEVOPS_PAT = 'super-secret-token-value';
    const error = mapAzureError({
      response: {
        status: 401,
        data: { message: 'token super-secret-token-value recusado' },
      },
      config: { headers: { Authorization: 'Basic super-secret-token-value' } },
    });

    assert.ok(error instanceof AzureDevOpsError);
    assert.equal(error.status, 401);
    assert.equal(error.message.includes('super-secret-token-value'), false);
    assert.equal(String(error.details).includes('super-secret-token-value'), false);
    assert.match(String(error.details), /REDACTED/);
    delete process.env.AZURE_DEVOPS_PAT;
  });

  test('informa ausência de conexão', () => {
    const error = mapAzureError({ code: 'ENOTFOUND', message: 'getaddrinfo' });
    assert.equal(error.status, 502);
    assert.match(error.message, /conectar/);
  });
});
