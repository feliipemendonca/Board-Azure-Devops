const catalog = require('../services/catalog/catalogService');
const { parseWorkItemQuery } = require('../domain/workItemQuery');

function getWorkItems(req, res) {
  const parsed = parseWorkItemQuery(req.query);
  if (parsed.format === 'kanban') {
    res.json({ data: catalog.getKanban(parsed) });
    return;
  }

  res.json(catalog.listWorkItems(parsed));
}

function getWorkItem(req, res) {
  res.json({ data: catalog.getWorkItemDetail(req.params.id) });
}

module.exports = { getWorkItems, getWorkItem };
