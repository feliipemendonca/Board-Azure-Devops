const catalog = require('../services/catalog/catalogService');
const { parseWorkItemQuery } = require('../domain/workItemQuery');

function getManagement(req, res) {
  const parsed = parseWorkItemQuery({ ...req.query, format: 'table' });
  res.json({ data: catalog.getManagement(parsed) });
}

module.exports = { getManagement };
