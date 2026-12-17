const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { mapWorkItem, UNASSIGNED_KEY } = require('../src/domain/workItemMapper');

const project = { id: 'p1', name: 'Alpha' };

function categories(entries) {
  return new Map(entries);
}

function raw(fields) {
  return { id: 42, rev: 3, fields };
}

describe('mapeamento de work item', () => {
  test('inclui item de backlog sem sprint e monta o link do Azure DevOps', () => {
    const item = mapWorkItem(raw({
      'System.Title': 'Corrigir acesso',
      'System.WorkItemType': 'Demanda Interna',
      'System.State': 'Active',
      'System.TeamProject': 'Alpha',
      'System.IterationPath': 'Alpha',
      'System.Tags': 'acesso; urgente',
      'Microsoft.VSTS.Common.Priority': 2,
      'System.CreatedDate': '2026-01-02T15:00:00Z',
      'System.ChangedDate': '2026-02-02T15:00:00Z',
    }), {
      organization: 'AzureDevOps',
      project,
      stateCategories: categories([['Demanda Interna\0Active', 'InProgress']]),
    });

    assert.equal(item.type, 'Demanda Interna');
    assert.equal(item.sprint, null);
    assert.equal(item.assignee, 'Não atribuído');
    assert.equal(item.assigneeKey, UNASSIGNED_KEY);
    assert.deepEqual(item.tags, ['acesso', 'urgente']);
    assert.equal(item.url, 'https://dev.azure.com/AzureDevOps/Alpha/_workitems/edit/42');
    assert.equal(item.azureStateCategory, 'InProgress');
    assert.equal(item.stateCategory, 'open');
  });

  test('identifica sprint e responsável', () => {
    const item = mapWorkItem(raw({
      'System.Title': 'História',
      'System.WorkItemType': 'User Story',
      'System.State': 'Resolved',
      'System.TeamProject': 'Alpha',
      'System.AssignedTo': { displayName: 'Ana Lima', uniqueName: 'ana@example.com' },
      'System.IterationPath': 'Alpha\\Sprint 1',
    }), {
      organization: 'AzureDevOps',
      project,
      stateCategories: categories([['User Story\0Resolved', 'Resolved']]),
    });

    assert.equal(item.sprint, 'Sprint 1');
    assert.equal(item.assignee, 'Ana Lima');
    assert.equal(item.assigneeKey, 'ana@example.com');
    assert.equal(item.azureStateCategory, 'Resolved');
    assert.equal(item.stateCategory, 'open');
  });

  test('guarda prazo, conclusão e bloqueio e não trata campo vazio como bloqueado', () => {
    const blocked = mapWorkItem(raw({
      'System.Title': 'Prazo',
      'System.WorkItemType': 'Bug',
      'System.State': 'New',
      'System.TeamProject': 'Alpha',
      'Microsoft.VSTS.Scheduling.DueDate': '2026-12-20T15:00:00Z',
      'Microsoft.VSTS.Scheduling.TargetDate': '2026-12-18T15:00:00Z',
      'Microsoft.VSTS.Common.ClosedDate': '2026-12-21T15:00:00Z',
      'Microsoft.VSTS.CMMI.Blocked': 'Yes',
    }), {
      organization: 'AzureDevOps',
      project,
      stateCategories: categories([['Bug\0New', 'Proposed']]),
    });

    assert.equal(blocked.dueDate, '2026-12-20T15:00:00Z');
    assert.equal(blocked.targetDate, '2026-12-18T15:00:00Z');
    assert.equal(blocked.closedDate, '2026-12-21T15:00:00Z');
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.azureStateCategory, 'Proposed');

    const clear = mapWorkItem(raw({
      'System.Title': 'Livre',
      'System.WorkItemType': 'Bug',
      'System.State': 'New',
      'Microsoft.VSTS.CMMI.Blocked': 'No',
    }), {
      organization: 'AzureDevOps',
      project,
      stateCategories: categories([['Bug\0New', 'Proposed']]),
    });
    assert.equal(clear.blocked, false);
    assert.equal(clear.blockedState, 'no');
    assert.equal(clear.dueDate, null);

    const missing = mapWorkItem(raw({
      'System.Title': 'Sem campo',
      'System.WorkItemType': 'Issue',
      'System.State': 'Bloqueado',
      'System.TeamProject': 'Alpha',
    }), {
      organization: 'AzureDevOps',
      project,
      stateCategories: categories([['Issue\0Bloqueado', 'InProgress']]),
    });
    assert.equal(missing.blocked, false);
    assert.equal(missing.blockedState, 'unknown');
  });

  test('deixa o item sem categoria quando o processo não informa o par tipo e status', () => {
    const item = mapWorkItem(raw({
      'System.Title': 'História',
      'System.WorkItemType': 'User Story',
      'System.State': 'Resolved',
      'System.TeamProject': 'Alpha',
    }), { organization: 'AzureDevOps', project });

    assert.equal(item.azureStateCategory, null);
    assert.equal(item.stateCategory, 'unknown');
  });
});
