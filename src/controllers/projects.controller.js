const catalog = require('../services/catalog/catalogService');

function getProjects(req, res) {
  res.json({ data: catalog.listProjects() });
}

module.exports = { getProjects };
