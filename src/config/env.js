const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const ORG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

function getConfig() {
  const port = Number(process.env.PORT || 3000);
  const timeoutMs = Number(process.env.AZURE_DEVOPS_TIMEOUT_MS || 120000);

  return {
    port: Number.isInteger(port) && port > 0 ? port : 3000,
    organization: process.env.AZURE_DEVOPS_ORG || 'AzureDevOps',
    pat: String(process.env.AZURE_DEVOPS_PAT || '').trim(),
    apiVersion: process.env.AZURE_DEVOPS_API_VERSION || '7.1',
    timeoutMs: Number.isInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : 120000,
    logLevel: process.env.LOG_LEVEL || 'info',
  };
}

function isPatConfigured() {
  return getConfig().pat.length > 0;
}

function assertOrganization(organization) {
  if (!ORG_PATTERN.test(organization || '')) {
    const error = new Error('AZURE_DEVOPS_ORG contém um nome de organização inválido.');
    error.status = 400;
    throw error;
  }
}

module.exports = {
  getConfig,
  isPatConfigured,
  assertOrganization,
  ORG_PATTERN,
};
