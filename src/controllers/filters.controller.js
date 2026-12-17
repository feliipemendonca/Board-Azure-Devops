const catalog = require('../services/catalog/catalogService');

function getFilters(req, res) {
  res.json({ data: catalog.getFilters() });
}

module.exports = { getFilters };
