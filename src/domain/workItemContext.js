const FIELD_LABELS = {
  'System.State': 'Estado',
  'System.AssignedTo': 'Responsável',
  'System.Title': 'Título',
  'System.Description': 'Descrição',
  'System.IterationPath': 'Iteração',
  'System.AreaPath': 'Área',
  'System.Tags': 'Etiquetas',
  'System.Reason': 'Motivo',
  'System.Parent': 'Pai',
  'System.BoardColumn': 'Coluna',
  'Microsoft.VSTS.Common.Priority': 'Prioridade',
  'Microsoft.VSTS.Common.AcceptanceCriteria': 'Critérios de aceitação',
};

const HIDDEN_HISTORY = new Set([
  'System.History',
  'System.Rev',
  'System.Watermark',
  'System.AuthorizedDate',
  'System.RevisedDate',
  'System.ChangedDate',
  'System.ChangedBy',
  'System.AuthorizedAs',
  'System.PersonId',
  'System.Id',
  'System.AreaId',
  'System.NodeName',
  'System.IterationId',
  'System.CreatedDate',
  'System.CreatedBy',
  'System.IsDeleted',
  'System.CommentCount',
  'System.TeamProject',
  'System.BoardColumnDone',
  'Microsoft.VSTS.Common.StateChangeDate',
  'Microsoft.VSTS.Common.ActivatedDate',
  'Microsoft.VSTS.Common.ActivatedBy',
  'Microsoft.VSTS.Common.ResolvedDate',
  'Microsoft.VSTS.Common.ResolvedBy',
  'Microsoft.VSTS.Common.ClosedBy',
  'Microsoft.VSTS.Common.StackRank',
]);

function hiddenHistoryField(name) {
  if (HIDDEN_HISTORY.has(name)) return true;
  if (name.startsWith('WEF_')) return true;
  if (name.startsWith('System.AreaLevel')) return true;
  if (name.startsWith('System.IterationLevel')) return true;
  return false;
}

function personName(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  return value.displayName || value.uniqueName || null;
}

function shownValue(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'object') return personName(value);
  return String(value);
}

function side(change, key) {
  if (!change || !Object.hasOwn(change, key)) return { set: false, value: null };
  return { set: true, value: shownValue(change[key]) };
}

function mapComment(raw) {
  const reactions = Array.isArray(raw?.reactions)
    ? raw.reactions.map((entry) => ({
      type: entry?.type || entry?.name || null,
      count: Number.isInteger(entry?.count) ? entry.count : null,
    })).filter((entry) => entry.type)
    : [];
  const mentions = Array.isArray(raw?.mentions)
    ? raw.mentions.map((entry) => entry?.displayName || personName(entry?.target) || (entry?.targetId ? String(entry.targetId) : null)).filter(Boolean)
    : [];
  return {
    id: raw?.id ?? null,
    text: raw?.text || '',
    renderedText: raw?.renderedText || '',
    format: raw?.format || null,
    author: personName(raw?.createdBy),
    createdDate: raw?.createdDate || null,
    modifiedDate: raw?.modifiedDate || null,
    mentions,
    reactions,
    isDeleted: raw?.isDeleted === true,
    modifiedBy: personName(raw?.modifiedBy),
  };
}

function mapUpdate(raw) {
  const fields = Object.entries(raw?.fields || {}).map(([name, change]) => {
    if (hiddenHistoryField(name)) return null;
    const from = side(change, 'oldValue');
    const to = side(change, 'newValue');
    if (!from.set && !to.set) return null;
    if (from.value == null && to.value == null) return null;
    if (from.value === to.value) return null;
    return {
      name,
      label: FIELD_LABELS[name] || name,
      from,
      to,
    };
  }).filter(Boolean);
  const relations = {
    added: Array.isArray(raw?.relations?.added) ? raw.relations.added.length : 0,
    removed: Array.isArray(raw?.relations?.removed) ? raw.relations.removed.length : 0,
  };
  if (!fields.length && !relations.added && !relations.removed) return null;
  return {
    id: raw?.id ?? null,
    rev: raw?.rev ?? null,
    author: personName(raw?.revisedBy),
    date: raw?.revisedDate || null,
    fields,
    relations: relations.added || relations.removed ? relations : null,
  };
}

function envelope(status, items, extra = {}) {
  return {
    status,
    syncedAt: extra.syncedAt || null,
    message: extra.message || null,
    truncated: extra.truncated === true,
    items,
  };
}

function sameRevision(previous, rev) {
  return previous && previous.rev === rev;
}

function reusable(resource) {
  return resource && (resource.status === 'success' || resource.status === 'available' || resource.status === 'empty');
}

module.exports = {
  mapComment,
  mapUpdate,
  envelope,
  sameRevision,
  reusable,
  personName,
};
