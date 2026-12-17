const { OFFICIAL_CATEGORIES, classifyByCategory, stateKey } = require('./workItemClassification');
const { workItemWebUrl } = require('../services/azure/links');

const UNASSIGNED_KEY = '__unassigned__';
const UNASSIGNED_LABEL = 'Não atribuído';

function mapIdentity(value) {
  if (!value) return { name: null, email: null };
  if (typeof value === 'string') {
    const name = value.trim();
    return { name: name || null, email: null };
  }

  const name = String(value.displayName || '').trim() || null;
  const email = String(value.uniqueName || '').trim() || null;
  return { name: name || email, email };
}

function mapNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function mapOptionalText(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function mapBlockedState(value) {
  if (value === true || value === 1) return 'yes';
  if (value === false || value === 0) return 'no';
  if (value == null || value === '') return 'unknown';
  const text = String(value).trim().toLowerCase();
  if (text === 'yes' || text === 'true') return 'yes';
  if (text === 'no' || text === 'false') return 'no';
  return 'unknown';
}

function mapTags(value) {
  if (!value) return [];
  return String(value)
    .split(';')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function sprintFromIteration(iterationPath) {
  if (!iterationPath) return null;
  const parts = String(iterationPath).split('\\').filter(Boolean);
  if (parts.length <= 1) return null;
  return parts.slice(1).join(' / ');
}

function lookupAzureCategory(stateCategories, type, state) {
  if (!stateCategories || !type || !state) return null;
  const category = stateCategories.get(stateKey(type, state));
  return OFFICIAL_CATEGORIES.includes(category) ? category : null;
}

function mapWorkItem(raw, { organization, project, stateCategories }) {
  const fields = raw?.fields || {};
  const projectName = fields['System.TeamProject'] || project?.name || '';
  const identity = mapIdentity(fields['System.AssignedTo']);
  const createdBy = mapIdentity(fields['System.CreatedBy']);
  const changedBy = mapIdentity(fields['System.ChangedBy']);
  const iterationPath = fields['System.IterationPath'] || null;
  const state = fields['System.State'] || '';
  const type = fields['System.WorkItemType'] || '';
  const azureStateCategory = lookupAzureCategory(stateCategories, type, state);
  const id = Number(raw.id);
  const blockedState = mapBlockedState(fields['Microsoft.VSTS.CMMI.Blocked']);

  return {
    id,
    rev: raw.rev ?? null,
    title: fields['System.Title'] || '',
    type,
    state,
    azureStateCategory,
    stateCategory: classifyByCategory(azureStateCategory),
    reason: fields['System.Reason'] || '',
    project: projectName,
    projectId: project?.id || null,
    assignee: identity.name || UNASSIGNED_LABEL,
    assigneeEmail: identity.email,
    assigneeKey: identity.email || identity.name || UNASSIGNED_KEY,
    priority: mapNumber(fields['Microsoft.VSTS.Common.Priority']),
    severity: fields['Microsoft.VSTS.Common.Severity'] || null,
    storyPoints: mapNumber(fields['Microsoft.VSTS.Scheduling.StoryPoints']),
    iterationPath,
    sprint: sprintFromIteration(iterationPath),
    areaPath: fields['System.AreaPath'] || null,
    tags: mapTags(fields['System.Tags']),
    description: fields['System.Description'] || '',
    acceptanceCriteria: mapOptionalText(fields['Microsoft.VSTS.Common.AcceptanceCriteria']),
    createdDate: fields['System.CreatedDate'] || null,
    changedDate: fields['System.ChangedDate'] || null,
    dueDate: mapOptionalText(fields['Microsoft.VSTS.Scheduling.DueDate']),
    targetDate: mapOptionalText(fields['Microsoft.VSTS.Scheduling.TargetDate']),
    closedDate: mapOptionalText(fields['Microsoft.VSTS.Common.ClosedDate']),
    blocked: blockedState === 'yes',
    blockedState,
    boardColumn: mapOptionalText(fields['System.BoardColumn']),
    createdBy: createdBy.name,
    changedBy: changedBy.name,
    parentId: mapNumber(fields['System.Parent']),
    url: workItemWebUrl(organization, projectName, id),
  };
}

function toWorkItemDto(item) {
  return {
    id: item.id,
    rev: item.rev,
    title: item.title,
    type: item.type,
    state: item.state,
    azureStateCategory: item.azureStateCategory,
    stateCategory: item.stateCategory,
    reason: item.reason,
    project: item.project,
    projectId: item.projectId,
    assignee: item.assignee,
    assigneeEmail: item.assigneeEmail,
    assigneeKey: item.assigneeKey,
    priority: item.priority,
    severity: item.severity,
    storyPoints: item.storyPoints,
    iterationPath: item.iterationPath,
    sprint: item.sprint,
    areaPath: item.areaPath,
    tags: item.tags,
    createdDate: item.createdDate,
    changedDate: item.changedDate,
    dueDate: item.dueDate || null,
    targetDate: item.targetDate || null,
    closedDate: item.closedDate || null,
    blocked: item.blockedState === 'yes' || item.blocked === true,
    blockedState: item.blockedState || (item.blocked === true ? 'yes' : 'unknown'),
    boardColumn: item.boardColumn || null,
    createdBy: item.createdBy,
    changedBy: item.changedBy,
    parentId: item.parentId,
    url: item.url,
  };
}

module.exports = {
  mapWorkItem,
  toWorkItemDto,
  sprintFromIteration,
  UNASSIGNED_KEY,
  UNASSIGNED_LABEL,
};
