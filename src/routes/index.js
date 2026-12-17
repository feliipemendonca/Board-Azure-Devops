const express = require('express');
const { asyncHandler } = require('../middleware/asyncHandler');
const { getHealth } = require('../controllers/health.controller');
const { getProjects } = require('../controllers/projects.controller');
const { getWorkItems, getWorkItem } = require('../controllers/workItems.controller');
const { getFilters } = require('../controllers/filters.controller');
const { getDashboard } = require('../controllers/dashboard.controller');
const { getManagement } = require('../controllers/management.controller');
const { getSync, postSync } = require('../controllers/sync.controller');

const apiRouter = express.Router();

apiRouter.get('/health', asyncHandler(getHealth));
apiRouter.get('/projects', asyncHandler(getProjects));
apiRouter.get('/work-items', asyncHandler(getWorkItems));
apiRouter.get('/work-items/:id', asyncHandler(getWorkItem));
apiRouter.get('/filters', asyncHandler(getFilters));
apiRouter.get('/dashboard', asyncHandler(getDashboard));
apiRouter.get('/management', asyncHandler(getManagement));
apiRouter.get('/sync', asyncHandler(getSync));
apiRouter.post('/sync', asyncHandler(postSync));

module.exports = { apiRouter };
