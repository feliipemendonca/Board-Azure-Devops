const logger = require('../utils/logger');

function requestLogger(req, res, next) {
  const started = Date.now();
  res.on('finish', () => {
    logger.info('Requisição atendida', {
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - started,
    });
  });
  next();
}

module.exports = { requestLogger };
