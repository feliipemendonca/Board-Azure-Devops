const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

function currentLevel() {
  const name = String(process.env.LOG_LEVEL || 'info').toLowerCase();
  return LEVELS[name] ?? LEVELS.info;
}

function redact(value) {
  const pat = String(process.env.AZURE_DEVOPS_PAT || '').trim();
  let text;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }

  if (pat.length >= 6 && text.includes(pat)) {
    text = text.split(pat).join('[REDACTED]');
  }

  return text;
}

function write(level, message, meta) {
  if ((LEVELS[level] ?? LEVELS.info) > currentLevel()) return;

  const entry = {
    time: new Date().toISOString(),
    level,
    message: redact(message),
  };

  if (meta !== undefined) {
    try {
      entry.meta = JSON.parse(redact(meta));
    } catch {
      entry.meta = redact(meta);
    }
  }

  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else console.log(line);
}

module.exports = {
  redact,
  error: (message, meta) => write('error', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  info: (message, meta) => write('info', message, meta),
  debug: (message, meta) => write('debug', message, meta),
};
