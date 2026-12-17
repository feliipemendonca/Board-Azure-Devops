const BATCH_SIZE = 200;
const WIQL_PAGE_SIZE = 20000;
const PROJECT_PAGE_SIZE = 100;
const KANBAN_COLUMN_LIMIT = 100;

const CORE_FIELDS = [
  'System.Id',
  'System.Title',
  'System.WorkItemType',
  'System.State',
  'System.Reason',
  'System.AssignedTo',
  'System.CreatedDate',
  'System.CreatedBy',
  'System.ChangedDate',
  'System.ChangedBy',
  'System.IterationPath',
  'System.AreaPath',
  'System.Tags',
  'System.TeamProject',
  'System.Description',
];

const OPTIONAL_FIELDS = [
  'System.Parent',
  'Microsoft.VSTS.Common.Priority',
  'Microsoft.VSTS.Common.Severity',
  'Microsoft.VSTS.Scheduling.StoryPoints',
  'Microsoft.VSTS.Scheduling.DueDate',
  'Microsoft.VSTS.Scheduling.TargetDate',
  'Microsoft.VSTS.Common.ClosedDate',
  'Microsoft.VSTS.CMMI.Blocked',
  'Microsoft.VSTS.Common.AcceptanceCriteria',
  'System.BoardColumn',
];

const FULL_FIELDS = [...CORE_FIELDS, ...OPTIONAL_FIELDS];

const DATE_FIELDS = [
  { value: 'System.ChangedDate', label: 'Última alteração' },
  { value: 'System.CreatedDate', label: 'Criação' },
  { value: 'Microsoft.VSTS.Common.ClosedDate', label: 'Conclusão' },
];

module.exports = {
  BATCH_SIZE,
  WIQL_PAGE_SIZE,
  PROJECT_PAGE_SIZE,
  KANBAN_COLUMN_LIMIT,
  CORE_FIELDS,
  OPTIONAL_FIELDS,
  FULL_FIELDS,
  DATE_FIELDS,
};
