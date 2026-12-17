const { HttpError } = require('../../errors/httpError');

const READ_ONLY_POST = [
  /\/_apis\/wit\/wiql(?:\?|$)/,
  /\/_apis\/wit\/workitemsbatch(?:\?|$)/,
];

function assertReadOnly(method, url) {
  const verb = String(method || 'get').toLowerCase();
  const target = String(url || '');

  if (verb === 'get' || verb === 'head') return;

  if (verb === 'post' && READ_ONLY_POST.some((pattern) => pattern.test(target))) return;

  throw new HttpError(
    403,
    'Operação de escrita bloqueada. Esta POC consulta o Azure DevOps somente para leitura.',
  );
}

module.exports = { assertReadOnly };
