const { createApp } = require('./app');
const { getConfig, isPatConfigured } = require('./config/env');
const logger = require('./utils/logger');

const config = getConfig();
const app = createApp();

if (require.main === module) {
  app.listen(config.port, () => {
    logger.info('Azure DevOps Explorer iniciado', {
      port: config.port,
      organization: config.organization,
      apiVersion: config.apiVersion,
      patConfigured: isPatConfigured(),
    });
  });
}

module.exports = { app };
