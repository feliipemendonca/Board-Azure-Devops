const { getConfig, isPatConfigured } = require('../config/env');
const store = require('../store/memoryStore');
const pkg = require('../../package.json');

function getHealth(req, res) {
  const config = getConfig();
  const status = store.getStatus();

  res.json({
    data: {
      status: 'ok',
      service: 'azure-devops-explorer',
      version: pkg.version,
      organization: config.organization,
      apiVersion: config.apiVersion,
      patConfigured: isPatConfigured(),
      lastSyncAt: status.lastSyncAt,
      syncState: status.state,
    },
  });
}

module.exports = { getHealth };
