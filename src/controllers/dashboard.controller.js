const catalog = require('../services/catalog/catalogService');

function getDashboard(req, res) {
  res.json({ data: catalog.getDashboard() });
}

module.exports = { getDashboard };
