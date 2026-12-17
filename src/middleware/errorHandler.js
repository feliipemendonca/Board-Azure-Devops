const logger = require('../utils/logger');

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }

  const status = Number(err.status) || 500;
  logger.error('Falha ao processar requisição', {
    status,
    method: req.method,
    path: req.path,
    message: logger.redact(err.message),
  });

  if (status >= 500) {
    res.status(status).json({
      error: {
        message: 'Erro interno ao processar a solicitação.',
        status,
      },
    });
    return;
  }

  const body = {
    error: {
      message: logger.redact(err.message),
      status,
    },
  };

  if (err.details) {
    body.error.details = logger.redact(String(err.details).slice(0, 400));
  }

  res.status(status).json(body);
}

module.exports = { errorHandler };
