const store = require('../store/memoryStore');
const { startSync } = require('../services/sync/syncService');

function getSync(req, res) {
  res.json({ data: store.getStatus() });
}

function postSync(req, res) {
  res.status(202).json({ data: startSync() });
}

module.exports = { getSync, postSync };
