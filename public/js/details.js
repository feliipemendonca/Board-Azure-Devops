import { api } from './api.js';
import { escapeHtml, formatDateTime, safeAzureUrl } from './format.js';
import { categoryLabel, t } from './i18n.js';

function row(label, value) {
  return `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`;
}

function text(value) {
  return escapeHtml(value || '—');
}

const DATE_LABELS = new Set(['Criado em', 'Última alteração', 'Prazo', 'Data alvo', 'Conclusão']);
const PROPERTY_GROUPS = [
  ['responsibility', 'Responsabilidade'],
  ['planning', 'Planejamento'],
  ['dates', 'Datas'],
  ['classification', 'Classificação'],
];

function initials(name) {
  const parts = String(name || '').split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : parts[0].slice(0, 2);
  return letters.toUpperCase();
}

function personValue(value) {
  if (!value || value === 'Não atribuído') return escapeHtml(value || '');
  const mark = initials(value);
  return `<span class="trello-person">${mark ? `<span class="trello-avatar" aria-hidden="true">${escapeHtml(mark)}</span>` : ''}<span>${escapeHtml(value)}</span></span>`;
}

const STATE_CLASS = {
  Proposed: 'proposed',
  InProgress: 'progress',
  Resolved: 'resolved',
  Completed: 'done',
  Removed: 'removed',
};

function statePill(name, category) {
  const tone = STATE_CLASS[category] || 'unknown';
  return `<span class="state-pill state-${tone}">${escapeHtml(name)}</span>`;
}

function propertyValue(entry, data) {
  if (entry.label === 'Responsável') return personValue(entry.value);
  if (entry.label === 'Estado') return statePill(entry.value, entry.category || data.azureStateCategory);
  if (entry.label === 'Categoria do processo') return escapeHtml(categoryLabel(entry.value));
  if (DATE_LABELS.has(entry.label)) return escapeHtml(formatDateTime(entry.value));
  return escapeHtml(entry.value);
}

function propertyGroup(title, entries, data) {
  if (!entries?.length) return '';
  const rows = entries.map((entry) => `<div class="item-field"><dt>${escapeHtml(entry.label)}</dt><dd>${propertyValue(entry, data)}</dd></div>`).join('');
  return `<section class="item-group"><h3>${escapeHtml(title)}</h3><dl class="item-fields">${rows}</dl></section>`;
}

function taskSection(children) {
  const tasks = (children || []).filter((entry) => entry.type === 'Task');
  if (!tasks.length) return '';
  return `<section class="item-section"><h3>Tasks</h3><div class="item-task-list">${tasks.map(relationButton).join('')}</div></section>`;
}

function relationButton(relation) {
  if (!relation.inSnapshot) {
    return `<p class="item-relation-missing">#${escapeHtml(relation.id)} não está nesta sincronização.</p>`;
  }
  const type = relation.type ? `<span class="item-relation-type">${escapeHtml(relation.type)}</span>` : '';
  const id = relation.id != null ? `<span class="item-relation-id">#${escapeHtml(relation.id)}</span>` : '';
  const title = relation.title ? `<span class="item-relation-title">${escapeHtml(relation.title)}</span>` : '';
  const state = relation.state ? statePill(relation.state, relation.azureStateCategory) : '';
  return `<button type="button" class="item-relation" data-work-item="${escapeHtml(relation.id)}">${type}${id}<span class="item-relation-copy">${title}</span>${state}</button>`;
}

const PULL_REQUEST_STATUS = {
  active: 'Ativo',
  completed: 'Concluído',
  abandoned: 'Abandonado',
};

let itemTabsReady = false;

function ensureItemTabs() {
  if (itemTabsReady) return;
  itemTabsReady = true;
  document.getElementById('item-modal')?.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-item-tab]');
    if (!tab) return;
    document.querySelectorAll('#item-modal [data-item-tab]').forEach((button) => {
      button.setAttribute('aria-selected', String(button === tab));
    });
    document.querySelectorAll('#item-modal [data-item-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.itemPanel !== tab.dataset.itemTab;
    });
  });
}

function tabButton(id, label, count, selected) {
  const badge = count == null ? '' : `<span class="item-tab-count">${escapeHtml(count)}</span>`;
  return `<button type="button" role="tab" data-item-tab="${id}" aria-selected="${selected ? 'true' : 'false'}" aria-controls="item-panel-${id}">${escapeHtml(label)}${badge}</button>`;
}

const COLLECTED = new Set(['success', 'available', 'empty', 'preserved']);

function counted(resource) {
  if (!resource || !COLLECTED.has(resource.status)) return null;
  return Array.isArray(resource.items) ? resource.items.length : null;
}

function statusNote(status, message) {
  if (!status || status === 'not_collected') {
    return `<p class="empty-note">${escapeHtml(message || 'Estes dados não foram coletados nesta sincronização.')}</p>`;
  }
  if (status === 'unauthorized') {
    return `<div class="alert alert-warning" role="alert">${escapeHtml(message || 'O token não tem permissão para ler este recurso.')}</div>`;
  }
  if (status === 'error') {
    return `<div class="alert alert-warning" role="alert">${escapeHtml(message || 'A leitura deste recurso falhou.')}</div>`;
  }
  if (status === 'unavailable') {
    return `<p class="empty-note">${escapeHtml(message || 'Este recurso não está disponível.')}</p>`;
  }
  if (status === 'preserved') {
    return `<p class="hint">${escapeHtml(message || 'Estes dados são da sincronização anterior.')}</p>`;
  }
  return '';
}

function resourceBody(resource, emptyText, renderItem) {
  if (!resource || resource.status === 'not_collected') return statusNote(resource?.status, resource?.message);
  const note = statusNote(resource.status, resource.message);
  const truncated = resource.truncated ? '<p class="hint">A leitura parou antes do fim. Os registros já obtidos foram mantidos.</p>' : '';
  const items = resource.items || [];
  if (!items.length && COLLECTED.has(resource.status)) return `${note}${truncated}<p class="empty-note">${escapeHtml(emptyText)}</p>`;
  if (!items.length) return `${note}${truncated}`;
  return `${note}${truncated}${items.map(renderItem).join('')}`;
}

function commentCard(comment) {
  const when = [comment.createdDate ? formatDateTime(comment.createdDate) : '', comment.modifiedDate && comment.modifiedDate !== comment.createdDate ? `alterado ${formatDateTime(comment.modifiedDate)}` : ''].filter(Boolean).join(' · ');
  const removed = comment.isDeleted ? '<p class="hint">Comentário excluído.</p>' : '';
  const body = comment.renderedHtml
    ? `<div class="rich-text">${comment.renderedHtml}</div>`
    : `<p>${escapeHtml(comment.text || 'Comentário sem texto.')}</p>`;
  const mentions = comment.mentions?.length ? `<p class="hint">Menções: ${comment.mentions.map((entry) => escapeHtml(entry)).join(', ')}</p>` : '';
  const reactions = comment.reactions?.length
    ? `<p class="hint">${comment.reactions.map((entry) => escapeHtml(entry.count == null ? entry.type : `${entry.type} ${entry.count}`)).join(' · ')}</p>`
    : '';
  return `<article class="item-comment"><header><strong>${escapeHtml(comment.author || 'Autor não informado')}</strong>${when ? `<span>${escapeHtml(when)}</span>` : ''}</header>${removed}${body}${mentions}${reactions}</article>`;
}

function changeValue(side) {
  if (!side?.set) return null;
  return side.value == null ? 'vazio' : String(side.value);
}

function historyCard(entry) {
  const changes = (entry.fields || []).map((field) => {
    const from = changeValue(field.from);
    const to = changeValue(field.to);
    const value = [from, to].filter((part) => part != null).join(' → ');
    return `<li><span>${escapeHtml(field.label)}</span> ${escapeHtml(value)}</li>`;
  }).join('');
  const relations = entry.relations
    ? `<p class="hint">${[entry.relations.added ? `${entry.relations.added} vínculo(s) adicionado(s)` : '', entry.relations.removed ? `${entry.relations.removed} vínculo(s) removido(s)` : ''].filter(Boolean).join('. ')}.</p>`
    : '';
  const when = [entry.date ? formatDateTime(entry.date) : '', entry.rev != null ? `revisão ${entry.rev}` : ''].filter(Boolean).join(' · ');
  return `<article class="item-change"><header><strong>${escapeHtml(entry.author || 'Autor não informado')}</strong>${when ? `<span>${escapeHtml(when)}</span>` : ''}</header>${changes ? `<ul>${changes}</ul>` : ''}${relations}</article>`;
}

function azureLink(url, label) {
  const safe = safeAzureUrl(url);
  if (!safe) return '';
  return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

function refName(value) {
  return String(value || '').replace(/^refs\/heads\//, '');
}

function resolvedRecord(record) {
  return !record.status || record.status === 'success' || record.status === 'available';
}

function recordNotice(record) {
  if (resolvedRecord(record)) return '';
  return `<p class="hint">${escapeHtml(record.message || 'Este vínculo não pôde ser lido.')}</p>`;
}

function developmentRecord(record) {
  const notice = recordNotice(record);
  if (record.kind === 'branch') {
    const commit = record.commit?.id ? `${record.commit.id.slice(0, 8)} ${record.commit.message || ''}`.trim() : '';
    return `<article class="item-record"><header><strong>${escapeHtml(record.name || record.id || t('branch'))}</strong>${azureLink(record.url, t('openBranch'))}</header><p>${escapeHtml([record.repository, record.creator, record.date ? formatDateTime(record.date) : '', commit].filter(Boolean).join(' · '))}</p>${notice}</article>`;
  }
  if (record.kind === 'commit') {
    const parents = record.parents?.length ? `<p class="hint">Pais: ${record.parents.map((id) => escapeHtml(String(id).slice(0, 8))).join(', ')}</p>` : '';
    return `<article class="item-record"><header><strong>${escapeHtml(record.message || record.id || t('commit'))}</strong>${azureLink(record.url, t('openCommit'))}</header><p>${escapeHtml([record.id?.slice(0, 8), record.repository, record.author, record.date ? formatDateTime(record.date) : ''].filter(Boolean).join(' · '))}</p>${parents}${record.workItemIds?.length ? `<p class="hint">${escapeHtml(t('linkedWorkItems', { list: record.workItemIds.map((id) => `#${id}`).join(', ') }))}</p>` : ''}${notice}</article>`;
  }
  if (record.kind === 'pullRequest') {
    const status = PULL_REQUEST_STATUS[record.pullRequestStatus] || record.pullRequestStatus || '';
    const commits = record.commits?.length ? `<ul class="item-record-list">${record.commits.map((commit) => `<li>${escapeHtml([commit.id?.slice(0, 8), commit.message].filter(Boolean).join(' · '))}</li>`).join('')}</ul>` : '';
    return `<article class="item-record"><header><strong>#${escapeHtml(record.id)} ${escapeHtml(record.title || '')}</strong>${azureLink(record.url, t('openPullRequest'))}</header><p>${escapeHtml([status, record.repository, record.author, refName(record.source), refName(record.target)].filter(Boolean).join(' · '))}</p>${record.description ? `<p>${escapeHtml(record.description)}</p>` : ''}${record.createdDate ? `<p class="hint">Criado em ${escapeHtml(formatDateTime(record.createdDate))}${record.closedDate ? ` · concluído em ${escapeHtml(formatDateTime(record.closedDate))}` : ''}</p>` : ''}${commits}${record.workItemIds?.length ? `<p class="hint">${escapeHtml(t('linkedWorkItems', { list: record.workItemIds.map((id) => `#${id}`).join(', ') }))}</p>` : ''}${notice}</article>`;
  }
  return `<article class="item-record"><header><strong>${escapeHtml(record.number || record.definition || record.id || t('build'))}</strong>${azureLink(record.url, t('openBuild'))}</header><p>${escapeHtml([record.buildStatus, record.result, record.definition, record.author].filter(Boolean).join(' · '))}</p>${notice}</article>`;
}

function developmentPanel(data) {
  const development = data.development;
  const records = (development?.branches?.length || 0) + (development?.commits?.length || 0) + (development?.pullRequests?.length || 0) + (development?.builds?.length || 0);
  if (!development || (!COLLECTED.has(development.status) && !records)) {
    return statusNote(development?.status, development?.message);
  }
  const note = statusNote(development.status, development.message);
  if (development.status === 'empty' && !records) {
    return `${note}<p class="empty-note">${escapeHtml(development.message || t('noDevelopmentLink'))}</p>`;
  }
  const section = (title, records, empty) => `<section class="item-section"><h3>${escapeHtml(title)}</h3>${records?.length ? records.map(developmentRecord).join('') : `<p class="empty-note">${escapeHtml(empty)}</p>`}</section>`;
  const builds = development.builds?.length ? section(t('builds'), development.builds, t('noBuild')) : '';
  return `${note}${section(t('branches'), development.branches, t('noBranch'))}${section(t('commits'), development.commits, t('noCommit'))}${section(t('pullRequests'), development.pullRequests, t('noPullRequest'))}${builds}`;
}

function linkGroup(title, relations, status) {
  if (!COLLECTED.has(status)) return '';
  if (!relations?.length) {
    return `<div class="item-relation-group"><p class="item-relation-label">${escapeHtml(title)}</p><p class="empty-note">Nenhum item.</p></div>`;
  }
  return `<div class="item-relation-group"><p class="item-relation-label">${escapeHtml(title)}</p>${relations.map(relationButton).join('')}</div>`;
}

function attachmentGroup(files, status) {
  if (!COLLECTED.has(status)) return '';
  if (!files?.length) {
    return '<div class="item-relation-group"><p class="item-relation-label">Anexos</p><p class="empty-note">Nenhum anexo.</p></div>';
  }
  const rows = files.map((file) => `<article class="item-record"><header><strong>${escapeHtml(file.name || 'Anexo')}</strong>${azureLink(file.url, 'Abrir anexo')}</header></article>`).join('');
  return `<div class="item-relation-group"><p class="item-relation-label">Anexos</p>${rows}</div>`;
}

function otherGroup(relations, status) {
  if (!COLLECTED.has(status) || !relations?.length) return '';
  const rows = relations.map((relation) => `<article class="item-record"><header><strong>${escapeHtml(relation.name || relation.rel || 'Vínculo')}</strong>${azureLink(relation.url, 'Abrir vínculo')}</header></article>`).join('');
  return `<div class="item-relation-group"><p class="item-relation-label">Outros vínculos</p>${rows}</div>`;
}

function headerPills(data) {
  const pills = [];
  if (data.state) pills.push(statePill(data.state, data.azureStateCategory));
  if (data.kanban?.column) {
    const board = data.kanban.board ? `<span class="column-board">${escapeHtml(data.kanban.board)}</span>` : '';
    pills.push(`<span class="column-pill"><span class="column-kicker">Coluna</span>${escapeHtml(data.kanban.column)}${board}</span>`);
  } else if (data.boardColumn) {
    pills.push(`<span class="column-pill"><span class="column-kicker">${escapeHtml(t('boardColumn'))}</span>${escapeHtml(data.boardColumn)}</span>`);
  }
  return pills.join('');
}

export async function openWorkItem(id) {
  const modalElement = document.getElementById('item-modal');
  const body = document.getElementById('item-modal-body');
  const title = document.getElementById('item-modal-title');
  const kicker = document.getElementById('item-kicker');
  const meta = document.getElementById('item-header-meta');
  const azure = document.getElementById('item-azure-link');
  ensureItemTabs();
  title.textContent = t('workItem');
  kicker.textContent = t('workItem');
  meta.textContent = '';
  azure.hidden = true;
  body.innerHTML = '<p>Carregando detalhes…</p>';
  window.bootstrap.Modal.getOrCreateInstance(modalElement).show();

  try {
    const { data } = await api(`/api/work-items/${id}`);
    const url = safeAzureUrl(data.url);
    kicker.textContent = [data.type, data.id != null ? `#${data.id}` : '', data.project].filter(Boolean).join(' · ');
    title.textContent = data.title || 'Sem título';
    meta.innerHTML = headerPills(data);
    if (url) {
      azure.href = url;
      azure.hidden = false;
    }
    const description = data.descriptionHtml
      ? `<div class="rich-text">${data.descriptionHtml}</div>`
      : '<p class="empty-note">Sem descrição.</p>';
    const acceptance = data.acceptanceHtml
      ? `<section class="item-section"><h3>Critérios de aceitação</h3><div class="rich-text">${data.acceptanceHtml}</div></section>`
      : '';
    const tags = data.tags?.length
      ? `<section class="item-section"><h3>Etiquetas</h3><ul class="tag-list">${data.tags.map((tag) => `<li>${escapeHtml(tag)}</li>`).join('')}</ul></section>`
      : '';
    const relations = data.relations || {};
    const extras = data.extraFields?.length
      ? `<section class="item-section"><h3>Outros campos</h3><dl class="item-fields">${data.extraFields.map((entry) => `<div class="item-field"><dt>${escapeHtml(entry.label)}</dt><dd>${escapeHtml(entry.value)}</dd></div>`).join('')}</dl></section>`
      : '';
    const aside = PROPERTY_GROUPS.map(([key, label]) => propertyGroup(label, data.properties?.[key], data)).join('');
    const parentRelation = relations.parent || (data.parentId != null ? { id: data.parentId, inSnapshot: false } : null);
    const relationCount = (parentRelation ? 1 : 0)
      + (relations.children?.length || 0)
      + (COLLECTED.has(relations.linksStatus) ? (relations.related?.length || 0) + (relations.predecessors?.length || 0) + (relations.successors?.length || 0) + (relations.attachments?.length || 0) + (relations.other?.length || 0) : 0);
    const developmentCount = data.development && (COLLECTED.has(data.development.status) || (data.development.commits || []).length)
      ? (data.development.branches?.length || 0) + (data.development.commits?.length || 0) + (data.development.pullRequests?.length || 0) + (data.development.builds?.length || 0)
      : null;
    const parentBlock = parentRelation
      ? `<div class="item-relation-group"><p class="item-relation-label">Pai</p>${relationButton(parentRelation)}</div>`
      : '<div class="item-relation-group"><p class="item-relation-label">Pai</p><p class="empty-note">Nenhum item pai.</p></div>';
    const childBlock = relations.children?.length
      ? `<div class="item-relation-group"><p class="item-relation-label">Filhos</p>${relations.children.map(relationButton).join('')}</div>`
      : '<div class="item-relation-group"><p class="item-relation-label">Filhos</p><p class="empty-note">Nenhum item filho.</p></div>';
    body.innerHTML = `
      <div class="item-tabs" role="tablist" aria-label="${escapeHtml(t('itemSections'))}">
        ${tabButton('details', 'Detalhes', null, true)}
        ${tabButton('comments', 'Comentários', counted(data.comments), false)}
        ${tabButton('development', 'Desenvolvimento', developmentCount, false)}
        ${tabButton('history', 'Histórico', counted(data.history), false)}
        ${tabButton('relations', 'Relações', relationCount, false)}
      </div>
      <div data-item-panel="details">
        <div class="item-layout">
          <div class="item-main">
            <section class="item-section"><h3>Descrição</h3>${description}</section>
            ${acceptance}
            ${tags}
            ${extras}
          </div>
          <aside class="item-properties">${aside}</aside>
        </div>
        ${taskSection(relations.children)}
      </div>
      <div data-item-panel="comments" hidden>${resourceBody(data.comments, t('noComment'), commentCard)}</div>
      <div data-item-panel="development" hidden>${developmentPanel(data)}</div>
      <div data-item-panel="history" hidden>${resourceBody(data.history, 'Nenhuma alteração registrada.', historyCard)}</div>
      <div data-item-panel="relations" hidden>
        ${COLLECTED.has(relations.linksStatus) ? '' : statusNote(relations.linksStatus, relations.linksMessage)}
        ${parentBlock}
        ${childBlock}
        ${linkGroup('Relacionados', relations.related, relations.linksStatus)}
        ${linkGroup('Predecessores', relations.predecessors, relations.linksStatus)}
        ${linkGroup('Sucessores', relations.successors, relations.linksStatus)}
        ${attachmentGroup(relations.attachments, relations.linksStatus)}
        ${otherGroup(relations.other, relations.linksStatus)}
      </div>`;
  } catch (error) {
    body.innerHTML = `<div class="alert alert-danger" role="alert">${escapeHtml(error.message)}</div>`;
  }
}

export function openProject(project) {
  const modalElement = document.getElementById('project-modal');
  const url = safeAzureUrl(project.webUrl);
  document.getElementById('project-modal-title').textContent = project.name;
  document.getElementById('project-modal-body').innerHTML = `
    <dl class="facts">
      ${row('Nome', text(project.name))}
      ${row('ID', text(project.id))}
      ${row('Descrição', text(project.description || 'Sem descrição'))}
      ${row('Estado', `${text(project.stateLabel)} <span class="text-secondary">(${text(project.state || '—')})</span>`)}
      ${row('Visibilidade', `${text(project.visibilityLabel)} <span class="text-secondary">(${text(project.visibility || '—')})</span>`)}
      ${row('Revisão', project.revision == null ? '—' : escapeHtml(project.revision))}
      ${row('Atualização', text(formatDateTime(project.lastUpdateTime)))}
      ${row(t('workItems'), escapeHtml(project.workItemCount))}
      ${row('Abertas', escapeHtml(project.openCount))}
      ${row('Concluídas', escapeHtml(project.completedCount))}
    </dl>
    <p class="mt-3 mb-0">${url ? `<a class="btn btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Abrir projeto</a>` : ''}</p>
  `;
  window.bootstrap.Modal.getOrCreateInstance(modalElement).show();
}
