import { api } from './api.js';
import { emit } from './bus.js';
import { openProject as openProjectFile, openWorkItem } from './details.js';
import { readFilters } from './session-filters.js';
import {
  escapeHtml,
  formatDateTime,
  formatNumber,
  showAlert,
} from './format.js';
import { categoryLabel, t } from './i18n.js';
import { destroyOverviewCharts, mountOverviewCharts } from './overview-charts.js';

const COMPOSITION = [
  { key: 'Proposed', label: 'Não iniciadas', hint: t('categoryProposed'), tone: 'proposed' },
  { key: 'InProgress', label: 'Em andamento', hint: t('categoryInProgress'), tone: 'progress' },
  { key: 'Resolved', label: 'Resolvidas aguardando conclusão', hint: t('categoryResolvedPending'), tone: 'resolved' },
];

const MODAL_KPIS = [
  { key: 'pending', label: 'Pendentes', indicator: 'pending' },
  { key: 'unassigned', label: 'Sem responsável', indicator: 'unassigned' },
  { key: 'stale', label: 'Sem movimentação', indicator: 'stale' },
  { key: 'overdue', label: 'Atrasados', indicator: 'overdue' },
  { key: 'bugs', label: 'Bugs', indicator: 'bugs' },
  { key: 'blocked', label: 'Bloqueados', indicator: 'blocked' },
];

const INDICATOR_COLOR = {
  pending: 'var(--pending)',
  unassigned: 'var(--unassigned)',
  stale: 'var(--stale)',
  overdue: 'var(--overdue)',
  upcoming: 'var(--upcoming)',
  bugs: 'var(--bugs)',
  blocked: 'var(--blocked)',
};

const SITUATION_LABELS = {
  critical: 'Crítico',
  attention: 'Atenção',
  normal: 'Normal',
  empty: 'Sem itens',
};

const STATUS_ICONS = {
  proposed: '<circle cx="12" cy="12" r="7.25" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  progress: '<path d="M9 7.5v9l8-4.5z" fill="currentColor"/>',
  resolved: '<circle cx="12" cy="12" r="7.25" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 12h7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  done: '<path d="M6.5 12.2l3.2 3.3L17.5 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
};

const COLUMN_TONE = {
  incoming: 'proposed',
  inProgress: 'progress',
  outgoing: 'done',
};

let report;
let catalog = [];
let openProjectName = '';
let openPersonKey = '';
let openBoardKey = '';
let focusColumn = '';
let boardSlice = '';
let peopleSort = 'name';

function formatPercent(value) {
  if (value == null) return '';
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value)}%`;
}

function availabilityLabel(metric) {
  if (!metric || metric.availability === 'no_items') return 'Sem itens';
  if (metric.availability === 'missing_field') return 'Indisponível';
  if (metric.availability === 'insufficient') return 'Sem dados suficientes';
  return formatNumber(metric.value);
}

function metricNote(metric) {
  if (!metric) return '';
  if (metric.availability === 'available' && metric.percent != null) {
    const percent = formatPercent(metric.percent);
    return metric.explanation ? `${percent}. ${metric.explanation}` : percent;
  }
  return metric.explanation || '';
}

function statusIcon(tone) {
  return `<svg class="status-icon" viewBox="0 0 24 24" aria-hidden="true">${STATUS_ICONS[tone] || ''}</svg>`;
}

function statusStat(status, count, dataset) {
  const interactive = Boolean(dataset);
  const inner = `${statusIcon(status.tone)}<span class="status-copy"><strong>${escapeHtml(count)}</strong><span>${escapeHtml(status.label)}</span></span>`;
  if (!interactive) {
    return `<div class="status-stat status-${status.tone}" title="${escapeHtml(status.hint)}">${inner}</div>`;
  }
  const attributes = Object.entries(dataset)
    .filter(([, value]) => value)
    .map(([key, value]) => ` data-${key}="${escapeHtml(value)}"`)
    .join('');
  return `<button type="button" class="status-stat status-${status.tone}" title="${escapeHtml(status.hint)}"${attributes}>${inner}</button>`;
}

function situationBadge(project) {
  const label = SITUATION_LABELS[project.situation] || project.situation;
  return `<span class="situation situation-${escapeHtml(project.situation)}">${escapeHtml(label)}</span>`;
}

function shareList(points, datasetFor) {
  if (!points?.length) return '<p class="empty-note">Sem distribuição neste recorte.</p>';
  const max = Math.max(...points.map((point) => point.count), 1);
  return `<ul class="share-list">${points.map((point) => {
    const width = Math.max(4, Math.round((point.count / max) * 100));
    const extra = datasetFor ? datasetFor(point) : '';
    return `<li class="share-row"><span>${escapeHtml(point.label)}</span><span class="share-track" aria-hidden="true"><span class="share-fill" style="width:${width}%"></span></span><strong>${formatNumber(point.count)}</strong>${extra}</li>`;
  }).join('')}</ul>`;
}

function fact(value, label, tone) {
  const toneClass = tone ? ` fact-${tone}` : '';
  return `<span class="project-fact${toneClass}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></span>`;
}

function columnFactTone(column) {
  const name = String(column.name || '').toLocaleLowerCase('pt-BR');
  if (name.includes('bloque')) return 'blocked';
  if (name.includes('revis')) return 'resolved';
  return laneTint(column);
}

function completionMeter(project) {
  const metric = project.completionRatio;
  if (!metric || metric.availability === 'no_items') return '';
  if (metric.availability !== 'available') {
    return `<p class="hint">Conclusão: ${escapeHtml(metric.explanation || 'Indisponível')}</p>`;
  }
  const width = Math.max(0, Math.min(100, metric.value));
  const caption = t('inCategory', { percent: formatPercent(metric.value), category: categoryLabel('Completed') });
  return `<div class="completion"><div class="completion-track" role="img" aria-label="${escapeHtml(`${caption} ${metric.explanation || ''}`)}"><span class="completion-fill" style="width:${width}%"></span></div><p class="hint">${escapeHtml(caption)} ${escapeHtml(metric.explanation || '')}</p></div>`;
}

function structureLine(project) {
  const parts = [];
  if (project.teamCount != null) parts.push(`${formatNumber(project.teamCount)} ${project.teamCount === 1 ? 'equipe' : 'equipes'}`);
  if (project.boardCount != null) parts.push(`${formatNumber(project.boardCount)} ${project.boardCount === 1 ? t('oneBoard') : t('manyBoards')}`);
  return parts.length ? `<p class="hint">${escapeHtml(parts.join(' · '))}</p>` : '';
}

function wipLine(project) {
  if (!project.wipAlerts?.length) return '';
  return `<div class="wip-alerts">${project.wipAlerts.map((alert) => `<button type="button" class="wip-alert" data-wip-project="${escapeHtml(project.name)}" data-wip-board="${escapeHtml(`${project.name}:${alert.boardId}`)}" data-wip-column="${escapeHtml(alert.column)}">${escapeHtml(alert.boardName)} · ${escapeHtml(alert.column)}: ${formatNumber(alert.count)} de ${formatNumber(alert.limit)}, ${formatNumber(alert.overflow)} acima do limite</button>`).join('')}</div>`;
}

function projectFacts(project) {
  if (project.empty) return '<p class="empty-note">Sem itens no projeto. Estas quantidades não são zero.</p>';
  const parts = [
    `<button type="button" class="project-fact-button" data-list="all" data-project="${escapeHtml(project.name)}">${fact(formatNumber(project.total?.value), 'No total')}</button>`,
  ];
  if (project.unassigned?.availability === 'available') {
    parts.push(fact(formatNumber(project.unassigned.value), 'Sem responsável'));
  }
  if (project.stale?.availability === 'available') {
    parts.push(fact(formatNumber(project.stale.value), 'Sem movimentação'));
  }
  const last = project.lastActivity
    ? `<p class="hint">Última atividade ${escapeHtml(formatDateTime(project.lastActivity))}</p>`
    : '';
  return `<span class="project-facts">${parts.join('')}</span>${last}`;
}

function supportingFacts(project) {
  const parts = [
    `<button type="button" class="project-fact-button" data-list="all" data-project="${escapeHtml(project.name)}">${fact(formatNumber(project.total?.value), 'No total', 'total')}</button>`,
  ];
  if (project.unassigned?.availability === 'available') {
    parts.push(fact(formatNumber(project.unassigned.value), 'Sem responsável', 'unassigned'));
  }
  if (project.stale?.availability === 'available') {
    parts.push(fact(formatNumber(project.stale.value), 'Sem movimentação', 'stale'));
  }
  return `<span class="project-facts">${parts.join('')}</span>`;
}

function columnButton(project, board, column) {
  return `<button type="button" class="project-fact-button" data-board-column="${escapeHtml(column.name)}" data-board-id="${escapeHtml(board.id)}" data-project="${escapeHtml(project.name)}">${fact(formatNumber(column.count || 0), column.name, columnFactTone(column))}</button>`;
}

function outsideNote(count) {
  if (!count) return '';
  const sentence = count === 1
    ? '1 item não está em nenhum quadro lido.'
    : `${formatNumber(count)} itens não estão em nenhum quadro lido.`;
  return `<p class="hint">${escapeHtml(sentence)} A soma das colunas não é o total do projeto.</p>`;
}

function columnFacts(project) {
  const boards = project.boards;
  if (!boards || boards.availability !== 'available') {
    return `<p class="hint">${escapeHtml(boards?.explanation || t('boardsUnread'))}</p>`;
  }
  const groups = (boards.boards || []).map((board) => {
    const columns = (board.columns || []).map((column) => columnButton(project, board, column)).join('');
    return `<section class="board-column-facts"><h4>${escapeHtml(board.name)}</h4><span class="project-facts">${columns}</span></section>`;
  }).join('');
  return `${groups}${outsideNote(boards.outside?.length || 0)}`;
}

function cardFacts(project) {
  if (project.empty) return '<p class="empty-note">Sem itens no projeto. Estas quantidades não são zero.</p>';
  const last = project.lastActivity
    ? `<p class="hint">Última atividade ${escapeHtml(formatDateTime(project.lastActivity))}</p>`
    : '';
  return `<div class="column-fact-groups">${supportingFacts(project)}${columnFacts(project)}</div>${last}`;
}

function projectCard(project) {
  const pending = project.empty ? 'Sem itens no projeto' : `${formatNumber(project.pending?.value || 0)} pendentes`;
  const removed = !project.empty && project.categories?.Removed
    ? `<p class="hint">Removidas: ${formatNumber(project.categories.Removed)}. Não entram no percentual.</p>`
    : '';
  const wip = project.wipAlerts?.length
    ? '<span class="situation situation-attention">Limite excedido</span>'
    : '';
  return `<article class="project-card">
    <span class="project-card-head">
      <button type="button" class="project-card-open" data-open-project="${escapeHtml(project.name)}">
        <span class="project-card-name">${escapeHtml(project.name)}</span>
        <span class="project-card-pending">${escapeHtml(pending)}</span>
      </button>
      <span class="project-card-marks">${wip}${situationBadge(project)}</span>
    </span>
    ${structureLine(project)}
    ${completionMeter(project)}
    ${cardFacts(project)}
    ${wipLine(project)}
    ${removed}
  </article>`;
}

function kpiCard(scope, spec, dataset) {
  const metric = scope[spec.key];
  const note = metricNote(metric);
  const interactive = metric?.availability === 'available';
  const tag = interactive ? 'button' : 'article';
  const type = interactive ? ' type="button"' : '';
  const attributes = interactive
    ? Object.entries({ indicator: spec.indicator, ...dataset })
      .filter(([, value]) => value)
      .map(([key, value]) => ` data-${key}="${escapeHtml(value)}"`)
      .join('')
    : '';
  const color = INDICATOR_COLOR[spec.key] || INDICATOR_COLOR[spec.indicator];
  const tone = color ? ` style="--c:${color}"` : '';
  return `<${tag}${type} class="metric${interactive ? ' metric-link' : ''} metric-${escapeHtml(metric?.availability || 'no_items')}"${tone}${attributes}><span>${escapeHtml(spec.label)}</span><strong>${escapeHtml(availabilityLabel(metric))}</strong><small>${escapeHtml(note)}</small></${tag}>`;
}

function columnTone(column) {
  if (String(column.name || '').toLocaleLowerCase('pt-BR').includes('bloque')) return 'resolved';
  return COLUMN_TONE[column.columnType] || 'progress';
}

function mappingLabel(mappings) {
  return (mappings || []).map((mapping) => `${mapping.type} → ${mapping.state}`).join(' · ');
}

function taskMeta(item) {
  const parts = [item.type, item.state, item.assignee].filter(Boolean);
  if (item.priority != null) parts.push(`Prioridade ${item.priority}`);
  if (item.changedDate) parts.push(formatDateTime(item.changedDate));
  return parts.join(' · ');
}

function taskCard(item) {
  const tags = item.tags?.length
    ? `<span class="tag-list">${item.tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}</span>`
    : '';
  const reason = item.reason ? `<span class="board-task-meta">${escapeHtml(item.reason)}</span>` : '';
  return `<button type="button" class="board-task" data-work-item="${escapeHtml(item.id)}"><span class="board-task-title">#${escapeHtml(item.id)} ${escapeHtml(item.title)}</span><span class="board-task-meta">${escapeHtml(taskMeta(item))}</span>${tags}${reason}</button>`;
}

function taskList(items) {
  if (!items.length) return '<p class="empty-note">Nenhuma tarefa nesta seleção.</p>';
  return `<div class="board-tasks">${items.map(taskCard).join('')}</div>`;
}

function limitLabel(column) {
  if (!Number.isInteger(column.itemLimit)) return '';
  if (column.itemLimit <= 0) return '<span class="board-limit">Sem limite de itens na coluna</span>';
  const over = column.count > column.itemLimit ? ' board-limit-over' : '';
  return `<span class="board-limit${over}">Limite ${formatNumber(column.itemLimit)}</span>`;
}

function boardKpiButton(label, metric, slice) {
  if (!metric || metric.availability !== 'available') {
    return `<article class="metric metric-${escapeHtml(metric?.availability || 'missing_field')}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(availabilityLabel(metric))}</strong><small>${escapeHtml(metric?.explanation || '')}</small></article>`;
  }
  const percent = metric.percent == null ? '' : ` · ${formatPercent(metric.percent)}`;
  return `<button type="button" class="metric metric-link" data-board-slice="${escapeHtml(slice)}"><span>${escapeHtml(label)}</span><strong>${formatNumber(metric.value)}</strong><small>${escapeHtml(`${percent}`.replace(/^ · /, ''))}</small></button>`;
}

function currentProjectRoute() {
  const raw = location.hash.replace(/^#/, '');
  if (!raw.startsWith('/projeto/')) return null;
  const parts = raw.split('/');
  try {
    const name = decodeURIComponent(parts[2] || '');
    const boardId = parts[3] ? decodeURIComponent(parts[3]) : '';
    return name ? { name, boardId } : null;
  } catch (error) {
    return null;
  }
}

function projectHash(name, boardId) {
  const base = `#/projeto/${encodeURIComponent(name)}`;
  return boardId ? `${base}/${encodeURIComponent(boardId)}` : base;
}

function goToProject(name, boardId = '') {
  const next = projectHash(name, boardId);
  if (location.hash === next) renderProjectPage();
  else location.hash = next;
}

const localFilters = new Map();

function filtersFor(key) {
  if (!localFilters.has(key)) {
    localFilters.set(key, { assignee: '', type: '', state: '', q: '' });
  }
  return localFilters.get(key);
}

function itemMatches(item, filters) {
  if (filters.assignee && item.assignee !== filters.assignee) return false;
  if (filters.type && item.type !== filters.type) return false;
  if (filters.state && item.state !== filters.state) return false;
  const query = filters.q.trim().toLowerCase();
  if (!query) return true;
  return `${item.id} ${item.title || ''}`.toLowerCase().includes(query);
}

function initials(name) {
  if (!name || name === 'Não atribuído') return '';
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : parts[0].slice(0, 2);
  return letters.toUpperCase();
}

function cardFieldsFor(board, item) {
  if (!Array.isArray(board.cardFields)) return null;
  const group = board.cardFields.find((entry) => entry?.type === item.type);
  return Array.isArray(group?.fields) ? group.fields : [];
}

function cardFieldValue(item, field) {
  if (field === 'System.Id') return item.id == null ? '' : `#${item.id}`;
  if (field === 'System.Title') return item.title || '';
  if (field === 'System.AssignedTo') return item.assignee && item.assignee !== 'Não atribuído' ? item.assignee : '';
  if (field === 'System.State') return item.state || '';
  if (field === 'System.WorkItemType') return item.type || '';
  if (field === 'System.Tags') return item.tags?.length ? item.tags : '';
  if (field === 'Microsoft.VSTS.Common.Priority') return item.priority == null ? '' : String(item.priority);
  if (field === 'Microsoft.VSTS.Scheduling.Effort') return item.effort == null || item.effort === '' ? '' : String(item.effort);
  if (field === 'Microsoft.VSTS.Scheduling.StoryPoints') return item.storyPoints == null ? '' : String(item.storyPoints);
  return '';
}

function trelloCard(board, item) {
  const configured = cardFieldsFor(board, item);
  const fields = configured === null
    ? ['System.Id', 'System.Title', 'System.WorkItemType', 'System.AssignedTo', 'System.State']
    : configured;
  const title = fields.includes('System.Title') ? (item.title || '') : (item.title || '');
  const showTitle = configured === null || fields.includes('System.Title') || !fields.length;
  const assignee = cardFieldValue(item, 'System.AssignedTo');
  const mark = initials(assignee);
  const tags = fields.includes('System.Tags') && item.tags?.length
    ? `<span class="trello-tags">${item.tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}</span>`
    : '';
  const meta = fields
    .filter((field) => !['System.Title', 'System.Tags', 'System.AssignedTo', 'System.Id'].includes(field))
    .map((field) => {
      const value = cardFieldValue(item, field);
      return value ? `<span>${escapeHtml(value)}</span>` : '';
    })
    .filter(Boolean)
    .join('');
  const id = fields.includes('System.Id') || configured === null
    ? `<span class="trello-id">#${escapeHtml(item.id)}</span>`
    : '';
  const person = assignee
    ? `<span class="trello-person">${mark ? `<span class="trello-avatar" aria-hidden="true">${escapeHtml(mark)}</span>` : ''}<span>${escapeHtml(assignee)}</span></span>`
    : '';
  const taskCount = Number(item.taskCount) || 0;
  const tasks = taskCount > 0
    ? `<span class="trello-tasks">${formatNumber(taskCount)} ${taskCount === 1 ? 'task' : 'tasks'}</span>`
    : '';
  return `<button type="button" class="trello-card" data-work-item="${escapeHtml(item.id)}">
    ${id}
    ${showTitle ? `<span class="trello-title">${escapeHtml(title || 'Sem título')}</span>` : ''}
    ${tasks}
    ${meta ? `<span class="trello-meta">${meta}</span>` : ''}
    ${tags}
    ${person}
  </button>`;
}

function columnCards(board, items) {
  if (!items.length) return '<p class="trello-empty">Nenhum cartão nesta seleção.</p>';
  return items.map((item) => trelloCard(board, item)).join('');
}

function splitBody(board, column, items) {
  if (!column.isSplit) return `<div class="trello-cards">${columnCards(board, items)}</div>`;
  const known = items.some((item) => item.columnDone != null);
  if (!known) {
    return `<p class="hint">Esta coluna está dividida, mas o campo de conclusão da coluna não veio nestes itens.</p><div class="trello-cards">${columnCards(board, items)}</div>`;
  }
  const doing = items.filter((item) => item.columnDone !== true);
  const done = items.filter((item) => item.columnDone === true);
  return `<div class="trello-split">
    <div><p class="trello-split-label">Nesta etapa</p><div class="trello-cards">${columnCards(board, doing)}</div></div>
    <div><p class="trello-split-label">Concluída na coluna</p><div class="trello-cards">${columnCards(board, done)}</div></div>
  </div>`;
}

function laneTint(column) {
  if (column.columnType === 'incoming') return 'proposed';
  if (column.columnType === 'outgoing') return 'done';
  const name = String(column.name || '').toLocaleLowerCase('pt-BR');
  if (name.includes('valid') || name.includes('resolv')) return 'resolved';
  if (name.includes('conclu') || name.includes('done') || name.includes('fech')) return 'done';
  if (name.includes('novo') || name.includes('backlog') || name.includes('proposed')) return 'proposed';
  return 'progress';
}

function columnMarkup(board, column, items, filtersActive) {
  const tint = laneTint(column);
  const over = Number.isInteger(column.itemLimit) && column.itemLimit > 0 && column.count > column.itemLimit;
  const limit = Number.isInteger(column.itemLimit) && column.itemLimit > 0
    ? `<span class="trello-wip n${over ? ' trello-wip-over' : ''}">${formatNumber(column.count)}/${formatNumber(column.itemLimit)}${over ? ' · acima do limite' : ''}</span>`
    : `<span class="trello-wip n">${formatNumber(column.count)}</span>`;
  const visible = filtersActive ? `<span class="hint">${formatNumber(items.length)} nesta seleção</span>` : '';
  const mapping = mappingLabel(column.mappings);
  return `<section class="trello-column lane tint-${tint}${over ? ' trello-column-over' : ''}${focusColumn === column.name ? ' trello-column-focus' : ''}" aria-label="${escapeHtml(column.name)}">
    <header class="trello-column-head lane-head">
      <span class="swatch" aria-hidden="true"></span>
      <span class="trello-column-name">${escapeHtml(column.name)}</span>
      ${limit}
      ${visible}
      ${mapping ? `<span class="hint">${escapeHtml(mapping)}</span>` : ''}
    </header>
    ${splitBody(board, column, items)}
  </section>`;
}

function laneRows(board) {
  return (board.rows || []).filter((row) => row?.name);
}

function trelloBoard(board, filters) {
  const filtersActive = Boolean(filters.assignee || filters.type || filters.state || filters.q.trim());
  const lanes = laneRows(board);
  const columnsOf = (laneName) => board.columns.map((column) => {
    const items = (column.items || []).filter((item) => itemMatches(item, filters) && (laneName == null || item.lane === laneName));
    return columnMarkup(board, column, items, filtersActive);
  }).join('');
  if (!lanes.length) {
    return `<div class="trello-scroll">${columnsOf(null)}</div>`;
  }
  const named = new Set(lanes.map((row) => row.name));
  const lanesMarkup = lanes.map((row) => `<section class="trello-lane"><h3>${escapeHtml(row.name)}</h3><div class="trello-scroll">${columnsOf(row.name)}</div></section>`).join('');
  const rest = board.columns.some((column) => (column.items || []).some((item) => itemMatches(item, filters) && !named.has(item.lane || '')));
  const restMarkup = rest
    ? `<section class="trello-lane"><h3>Sem raia correspondente</h3><p class="hint">Estes itens não trazem uma das raias configuradas.</p><div class="trello-scroll">${board.columns.map((column) => columnMarkup(board, column, (column.items || []).filter((item) => itemMatches(item, filters) && !named.has(item.lane || '')), filtersActive)).join('')}</div></section>`
    : '';
  return `${lanesMarkup}${restMarkup}`;
}

function boardFilterBar(board, filters) {
  const people = [...new Set(board.columns.flatMap((column) => (column.items || []).map((item) => item.assignee)).filter(Boolean))];
  const types = [...new Set(board.columns.flatMap((column) => (column.items || []).map((item) => item.type)).filter(Boolean))];
  const states = [...new Set(board.columns.flatMap((column) => (column.items || []).map((item) => item.state)).filter(Boolean))];
  const options = (values, selected, label) => `<option value="">${escapeHtml(label)}</option>${values.map((value) => `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(value)}</option>`).join('')}`;
  return `<form class="trello-filters" id="trello-filters">
    <label>Responsável <select data-board-filter="assignee">${options(people, filters.assignee, 'Todos')}</select></label>
    <label>Tipo <select data-board-filter="type">${options(types, filters.type, 'Todos')}</select></label>
    <label>Estado <select data-board-filter="state">${options(states, filters.state, 'Todos')}</select></label>
    <label>ID ou título <input data-board-filter="q" type="search" value="${escapeHtml(filters.q)}" maxlength="200"></label>
    <button type="button" class="btn btn-outline-secondary btn-sm" data-board-filter-clear="true">Limpar</button>
  </form>`;
}

function outsideCards(items) {
  const groups = new Map();
  items.forEach((item) => {
    const key = `${item.type} · ${item.state}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  return `<div class="project-grid">${[...groups.entries()].map(([label, group]) => `<article class="project-card project-card-static">
    <span class="project-card-head">
      <span>
        <span class="project-card-name">${escapeHtml(label)}</span>
        <span class="project-card-pending">${formatNumber(group.length)} itens · ${escapeHtml(t('notAColumn'))}</span>
      </span>
    </span>
    ${taskList(group)}
  </article>`).join('')}</div>`;
}

function itemsForSlice(board, slice) {
  if (!slice) return [];
  const items = board.columns.flatMap((column) => column.items || []);
  if (slice === 'kpi:total') return items;
  if (slice.startsWith('column:')) {
    const name = slice.slice('column:'.length);
    return board.columns.find((column) => column.name === name)?.items || [];
  }
  if (slice === 'kpi:unassigned') return items.filter((item) => item.assignee === 'Não atribuído' || item.assigneeKey === '__unassigned__');
  if (slice === 'kpi:stale') return items.filter((item) => item.stale === true);
  const names = {
    'kpi:inProgress': board.kpis?.inProgress?.columnNames || [],
    'kpi:completed': board.kpis?.completed?.columnNames || [],
    'kpi:blocked': board.kpis?.blocked?.columnNames || [],
    'kpi:review': board.kpis?.review?.columnNames || [],
    'kpi:testing': board.kpis?.testing?.columnNames || [],
  }[slice] || [];
  return items.filter((item) => names.includes(item.boardColumn));
}

function boardView(board) {
  const kpis = board.kpis || {};
  const shared = board.sharedStates?.length
    ? `<p class="hint">O mesmo estado segue em mais de uma coluna: ${escapeHtml(board.sharedStates.map((entry) => `${entry.type} em ${entry.state} (${entry.columns.join(', ')})`).join('; '))}.</p>`
    : '';
  const notes = [...(board.kpis?.notes || []), ...(board.notes || [])];
  const focused = boardSlice ? itemsForSlice(board, boardSlice) : [];
  const focusTitle = boardSlice.startsWith('column:')
    ? boardSlice.slice('column:'.length)
    : 'Seleção do indicador';
  const focus = boardSlice
    ? `<h3>Tarefas em ${escapeHtml(focusTitle)}</h3>${taskList(focused)}`
    : '';
  const unplaced = board.unplaced?.length
    ? `<h3>Sem coluna distinta</h3><p class="hint">${escapeHtml(t('sharedColumnHint'))}</p>${outsideCards(board.unplaced)}`
    : '';
  const last = kpis.lastActivity
    ? `<p class="hint">${escapeHtml(t('lastBoardMove', { when: formatDateTime(kpis.lastActivity) }))}</p>`
    : '';
  const field = board.columnField
    ? `<p class="hint">Coluna lida de ${escapeHtml(board.columnField)}.</p>`
    : '';
  const cards = Array.isArray(board.cardFields) && board.cardFields.length
    ? `<p class="hint">Campos do cartão: ${escapeHtml(board.cardFields.join(', '))}.</p>`
    : '';
  const ruleCount = board.rules && typeof board.rules === 'object' ? Object.keys(board.rules).length : null;
  const rules = ruleCount == null
    ? (board.rulesStatus == null ? '' : '<p class="hint">Regras de estilo não puderam ser lidas.</p>')
    : `<p class="hint">${escapeHtml(ruleCount ? t('styleRulesOn') : t('styleRulesOff'))}</p>`;
  const charts = Array.isArray(board.charts)
    ? (board.charts.length
      ? `<p class="hint">${escapeHtml(t('boardCharts', { names: board.charts.map((chart) => chart.name).filter(Boolean).join(', ') }))}</p>`
      : `<p class="hint">${escapeHtml(t('noBoardCharts'))}</p>`)
    : (board.chartsStatus == null ? '' : `<p class="hint">${escapeHtml(t('boardChartsUnread'))}</p>`);
  return `<h3>${escapeHtml(board.name)}</h3>
    <p class="hint">${escapeHtml(board.team)} · ${formatNumber(board.total)} ${escapeHtml(t('onBoardCount'))}</p>
    ${field}${cards}${rules}${charts}
    <button type="button" class="btn btn-outline-secondary btn-sm" data-board-back="true">${escapeHtml(t('backToBoards'))}</button>
    ${notes.length ? `<div class="attention-band">${notes.map((note) => `<p class="attention-item">${escapeHtml(note)}</p>`).join('')}</div>` : ''}
    <div class="metrics board-kpis">
      ${boardKpiButton(t('onBoard'), kpis.total, 'kpi:total')}
      ${boardKpiButton('Em andamento', kpis.inProgress, 'kpi:inProgress')}
      ${boardKpiButton('Na coluna de bloqueio', kpis.blocked, 'kpi:blocked')}
      ${boardKpiButton('Em revisão', kpis.review, 'kpi:review')}
      ${boardKpiButton('Em testes', kpis.testing, 'kpi:testing')}
      ${boardKpiButton(t('completedOnBoard'), kpis.completed, 'kpi:completed')}
      ${boardKpiButton('Sem responsável', kpis.unassigned, 'kpi:unassigned')}
      ${boardKpiButton('Sem movimentação', kpis.stale, 'kpi:stale')}
    </div>
    ${last}
    ${shared}
    ${focus}
    <div id="trello-canvas">${trelloBoard(board, filtersFor(board.id))}</div>
    ${unplaced}`;
}

function boardSection(project) {
  const boards = project.boards;
  if (!boards || boards.availability !== 'available') {
    return `<h3>${escapeHtml(t('boardsHeading'))}</h3><p class="empty-note">${escapeHtml(boards?.explanation || t('boardsUnread'))}</p>`;
  }
  const selected = boards.boards.find((board) => `${project.name}:${board.id}` === openBoardKey);
  if (selected) return boardView(selected);
  const cards = boards.boards.map((board) => `<button type="button" class="project-card" data-open-board="${escapeHtml(`${project.name}:${board.id}`)}">
    <span class="project-card-head">
      <span>
        <span class="project-card-name">${escapeHtml(board.name)}</span>
        <span class="project-card-pending">${escapeHtml(board.team)} · ${formatNumber(board.total)} ${escapeHtml(t('onBoardCount'))}</span>
      </span>
    </span>
    <span class="status-grid">${board.columns.map((column) => statusStat({
      label: column.name,
      hint: mappingLabel(column.mappings),
      tone: columnTone(column),
    }, formatNumber(column.count), null)).join('')}</span>
  </button>`).join('');
  const outside = boards.outside.length
    ? `<h3>${escapeHtml(t('outsideHeading'))}</h3><p class="hint">Estes itens não têm coluna em nenhum quadro lido. A coluna chamada Bloqueado não é o campo de bloqueio.</p>${outsideCards(boards.outside)}`
    : '';
  return `<h3>${escapeHtml(t('boardsHeading'))}</h3><p class="hint">${escapeHtml(boards.explanation)}</p><div class="project-grid">${cards}</div>${outside}`;
}

// Ícone e cor do status-stat para cada coluna de STATUS_COLUMNS (Backlog … Concluído).
const COLUMN_STAT_TONE = {
  1: 'proposed',
  2: 'proposed',
  3: 'progress',
  4: 'resolved',
  5: 'progress',
  6: 'progress',
  7: 'done',
};

function itemAssigneeKey(item) {
  return item.assigneeKey || '__unassigned__';
}

function readBoards(project) {
  return project.boards?.availability === 'available' ? (project.boards.boards || []) : [];
}

// Quadros do time (padrão Backlog … Concluído). Quadros de Epics e Features
// ficam de fora. Só quando nenhum projeto do recorte segue o padrão entram
// todos os quadros lidos, para não esconder o que o Azure devolveu.
function teamBoards(projects) {
  const boards = projects.flatMap(readBoards);
  const standard = boards.filter((board) => board.standard);
  return standard.length ? standard : boards;
}

// Colunas dos quadros do time, somadas pela chave do padrão (ou pelo nome).
// keep(item) escolhe os itens contados.
function boardColumnsOf(projects, keep = () => true) {
  const totals = new Map();
  teamBoards(projects).forEach((board) => {
    (board.columns || []).forEach((column) => {
      if (!column?.name) return;
      const key = column.standard ? `standard:${column.standard}` : `name:${column.name}`;
      const current = totals.get(key) || { name: column.name, standard: column.standard || null, count: 0, columnType: column.columnType || '' };
      current.count += (column.items || []).filter(keep).length;
      if (!current.columnType && column.columnType) current.columnType = column.columnType;
      totals.set(key, current);
    });
  });
  return [...totals.values()];
}

// Colunas do layout (Backlog … Concluído) primeiro; colunas com outros nomes
// continuam aparecendo depois, na ordem do quadro.
function columnStats(columns) {
  const known = statusColumns(columns).map((point) => ({ ...point, tone: COLUMN_STAT_TONE[point.tone] }));
  const others = columns
    .filter((column) => !column.standard)
    .map((column) => ({ label: column.name, count: Number(column.count) || 0, tone: laneTint(column) }));
  return known.concat(others);
}

function columnGrid(columns, hint) {
  const stats = columnStats(columns);
  if (!stats.length) return '<p class="empty-note">Sem colunas de quadro neste recorte.</p>';
  return `<div class="status-grid">${stats.map((point) => statusStat({
    label: point.label,
    hint,
    tone: point.tone || 'progress',
  }, formatNumber(point.count), null)).join('')}</div>`;
}

function personColumnFacts(person, dataset) {
  const projects = dataset.project
    ? (report?.projects || []).filter((project) => project.name === dataset.project)
    : (report?.projects || []);
  const columns = boardColumnsOf(projects, (item) => itemAssigneeKey(item) === person.key);
  return columnGrid(columns, 'Itens da pessoa nesta coluna dos quadros.');
}

function personCard(person, dataset) {
  return `<article class="project-card project-card-static">
    <button type="button" class="person-open" data-open-person="${escapeHtml(person.key)}"${dataset.project ? ` data-project="${escapeHtml(dataset.project)}"` : ''}>
      <span class="project-card-name">${escapeHtml(person.name)}</span>
      <span class="project-card-pending">${formatNumber(person.pending)} pendentes${person.projects != null ? ` · ${formatNumber(person.projects)} projetos` : ''}</span>
    </button>
    ${personColumnFacts(person, dataset)}
  </article>`;
}

function completedSpec(person) {
  if (report?.periodApplied) {
    return { key: 'completedInPeriod', label: 'Concluídas no período' };
  }
  return { key: 'completed', label: 'Concluídas no recorte' };
}

function renderPerson(person, projectName) {
  const title = document.getElementById('mgmt-modal-title');
  const body = document.getElementById('mgmt-modal-body');
  title.textContent = person.name;
  const back = projectName
    ? `<button type="button" class="btn btn-outline-secondary btn-sm" data-person-back="true">Voltar ao projeto</button>`
    : '';
  const dataset = { assignee: person.key };
  if (projectName) dataset.project = projectName;
  const completed = completedSpec(person);
  body.innerHTML = `
    ${back}
    <p class="hint">A quantidade mostra a distribuição das demandas. Ela não é nota de produtividade.</p>
    <h3>Colunas dos quadros</h3>
    ${personColumnFacts(person, dataset)}
    <div class="metrics" id="mgmt-kpis">
      ${kpiCard(person, { key: 'overdue', label: 'Atrasados', indicator: 'overdue' }, dataset)}
      ${kpiCard({ stale: { availability: person.stale == null ? 'no_items' : 'available', value: person.stale ?? null, percent: null, explanation: 'Pendentes sem alteração há 14 dias ou mais.' } }, { key: 'stale', label: 'Sem movimentação', indicator: 'stale' }, dataset)}
      ${kpiCard(person, { key: completed.key, label: completed.label, indicator: '' }, { ...dataset, category: 'Completed' })}
    </div>
    <h3>Por projeto</h3>
    ${shareList(person.projectShares, (point) => `<button type="button" class="btn btn-sm btn-outline-secondary" data-open-project="${escapeHtml(point.label)}">Abrir</button>`)}
    <h3>Por tipo</h3>
    ${shareList(person.byType?.points)}
    <h3>Por estado</h3>
    ${shareList(person.byState?.points)}
  `;
}

function renderModal(project) {
  const title = document.getElementById('mgmt-modal-title');
  const body = document.getElementById('mgmt-modal-body');
  title.textContent = project.name;
  const lines = project.interpretation?.length
    ? project.interpretation
    : (project.situationReasons || []);
  const people = project.assignees || [];
  const peopleMarkup = people.length
    ? `<div class="project-grid">${people.map((person) => personCard(person, { project: project.name })).join('')}</div>`
    : '<p class="empty-note">Nenhum responsável neste recorte.</p>';
  const file = catalog.some((entry) => entry.name === project.name)
    ? `<button type="button" class="btn btn-outline-secondary btn-sm" data-project-file="${escapeHtml(project.name)}">Ficha do projeto</button>`
    : '';
  body.innerHTML = `
    <div class="modal-project-head">
      ${situationBadge(project)}
      ${file}
    </div>
    ${lines.map((line) => `<p class="interpretation">${escapeHtml(line)}</p>`).join('')}
    ${projectFacts(project)}
    <h3>Colunas dos quadros</h3>
    ${project.empty
      ? '<p class="empty-note">Sem itens no projeto.</p>'
      : columnGrid(boardColumnsOf([project]), 'Itens do projeto nesta coluna dos quadros.')}
    <h3>Indicadores</h3>
    <div class="metrics" id="mgmt-kpis">
      ${MODAL_KPIS.map((spec) => kpiCard(project, spec, { project: project.name })).join('')}
    </div>
    <h3>Por tipo</h3>
    ${shareList(project.types?.points)}
    <h3>Por responsável</h3>
    <p class="hint">Cada card mostra os itens da pessoa nas colunas dos quadros do projeto. Não atribuído entra nesta lista.</p>
    ${peopleMarkup}
    ${boardSection(project)}
  `;
}

const ATTENTION_TAGS = {
  overdue: ['overdue', 'Atrasado'],
  blocked: ['blocked', 'Bloqueado'],
  stale: ['stale', 'Sem movimentação'],
  unassigned: ['unassigned', 'Sem responsável'],
  bugs: ['bugs', 'Bugs'],
  upcoming: ['upcoming', 'Prazo próximo'],
  pending: ['pending', 'Pendentes'],
};

const OVERVIEW_KPIS = [
  { key: 'Proposed', label: 'Não iniciadas', note: categoryLabel('Proposed'), color: 'var(--proposed)', category: 'Proposed' },
  { key: 'InProgress', label: 'Em andamento', note: categoryLabel('InProgress'), color: 'var(--progress)', category: 'InProgress' },
  { key: 'Resolved', label: 'Aguardando conclusão', note: categoryLabel('Resolved'), color: 'var(--resolved)', category: 'Resolved' },
  { key: 'pending', label: 'Pendentes', note: 'Atenção', color: 'var(--pending)', indicator: 'pending' },
];

// Padrão das colunas dos quadros do time. A chave vem do backend
// (column.standard, src/domain/boardColumns.js); tone é a cor --s1 … --s7.
const STATUS_COLUMNS = [
  { key: 'backlog', label: 'Backlog', tone: 1 },
  { key: 'todo', label: 'A Fazer', tone: 2 },
  { key: 'doing', label: 'Em Execução', tone: 3 },
  { key: 'blocked', label: 'Bloqueado', tone: 4 },
  { key: 'review', label: 'Revisão de Código', tone: 5 },
  { key: 'testing', label: 'Testes Funcionais', tone: 6 },
  { key: 'done', label: 'Concluído', tone: 7 },
];

// Totais das colunas dos quadros, na ordem do layout (Backlog … Concluído).
function statusColumns(columns = report?.boardColumns || []) {
  return STATUS_COLUMNS.map(({ key, label, tone }) => {
    const matches = columns.filter((column) => column.standard === key);
    if (!matches.length) return null;
    return {
      label,
      count: matches.reduce((sum, column) => sum + (Number(column.count) || 0), 0),
      tone,
    };
  }).filter(Boolean);
}

function statusKpi(point, total) {
  const share = total ? formatPercent((point.count / total) * 100) : '—';
  return `<article class="kpi" style="--c: var(--s${point.tone})"><div class="kpi-label"><span class="swatch" aria-hidden="true"></span>${escapeHtml(point.label)}</div><div class="kpi-value">${escapeHtml(formatNumber(point.count))}</div><div class="kpi-note"><b>${escapeHtml(share)}</b> · do total nos quadros</div></article>`;
}

function narrativeButton(entry) {
  const [tone, label] = ATTENTION_TAGS[entry.indicator] || ['sem-mov', 'Atenção'];
  const metric = entry.indicator ? report?.indicators?.[entry.indicator] : null;
  const count = metric?.availability === 'available' ? `<span class="count">${formatNumber(metric.value)}</span>` : '';
  const indicator = entry.indicator ? ` data-indicator="${escapeHtml(entry.indicator)}"` : '';
  const project = entry.project ? ` data-project="${escapeHtml(entry.project)}"` : '';
  const interactive = Boolean(entry.indicator || entry.project);
  const tag = interactive ? 'button' : 'p';
  const type = interactive ? ' type="button"' : '';
  return `<${tag}${type} class="attention-item${entry.attention ? ' attention-item-hot' : ''}"${indicator}${project}><span class="attention-tag ${tone}">${escapeHtml(label)}</span><span class="grow"><strong>${escapeHtml(entry.text)}</strong></span>${count}</${tag}>`;
}

function updateNavBadge() {
  const badge = document.getElementById('nav-badge-overview');
  if (!badge) return;
  const pending = report?.indicators?.pending;
  if (pending?.availability === 'available') {
    badge.hidden = false;
    badge.textContent = formatNumber(pending.value);
    return;
  }
  badge.hidden = true;
  badge.textContent = '';
}

function overviewKpi(spec) {
  const metric = spec.key === 'pending' ? report.indicators?.pending : report.categories?.[spec.key];
  const interactive = metric?.availability === 'available';
  const tag = interactive ? 'button' : 'article';
  const type = interactive ? ' type="button"' : '';
  const attributes = interactive
    ? (spec.indicator ? ` data-indicator="${escapeHtml(spec.indicator)}"` : ` data-category="${escapeHtml(spec.category)}"`)
    : '';
  const detail = spec.key === 'pending'
    ? (metric?.explanation || t('pendingSum'))
    : t('opensCategoryList');
  return `<${tag}${type} class="kpi"${attributes} style="--c:${spec.color}"><div class="kpi-label"><span class="swatch" aria-hidden="true"></span>${escapeHtml(spec.label)}</div><div class="kpi-value">${escapeHtml(availabilityLabel(metric))}</div><div class="kpi-note"><b>${escapeHtml(spec.note)}</b> · ${escapeHtml(detail)}</div></${tag}>`;
}

function drillChart(preset) {
  const values = currentFilters();
  if (!values) return;
  emit('open-work-items', {
    ...values,
    project: preset.project !== undefined ? preset.project : values.project,
    assignee: preset.assignee !== undefined ? preset.assignee : values.assignee,
    state: preset.state !== undefined ? preset.state : values.state,
    type: preset.type !== undefined ? preset.type : values.type,
    indicator: preset.indicator !== undefined ? preset.indicator : '',
    azureCategory: preset.azureCategory !== undefined ? preset.azureCategory : '',
  });
}

function renderOverview() {
  const body = document.getElementById('overview-body');
  if (!report) {
    destroyOverviewCharts();
    body.innerHTML = '';
    return;
  }
  const narratives = report.narratives || [];
  const alerts = narratives.filter((entry) => entry.attention);
  const notes = narratives.filter((entry) => !entry.attention);
  const pending = report.indicators?.pending;
  const completed = report.indicators?.completed;
  const projects = report.projects || [];
  if (!projects.length) {
    const syncNote = report.syncedAt
      ? ''
      : '<p class="empty-note">Nenhuma sincronização foi realizada. Os indicadores sem itens não são zero.</p>';
    destroyOverviewCharts();
    body.innerHTML = `<p class="hint">${escapeHtml(report.rules?.pendingDefinition || '')}</p><p class="empty-note">Nenhum projeto no recorte.</p>${syncNote}`;
    return;
  }
  const cards = `<div class="project-grid">${projects.map(projectCard).join('')}</div>`;
  const removed = report.categories?.Removed?.availability === 'available' && report.categories.Removed.value
    ? `<p class="hint">Removidas: ${formatNumber(report.categories.Removed.value)}. Ficam fora das pendentes e das concluídas.</p>`
    : '';
  const attention = alerts.length
    ? `<div class="attention">${alerts.map(narrativeButton).join('')}</div>`
    : '<p class="empty-note">Nenhuma situação pede decisão neste recorte.</p>';
  const reading = notes.length
    ? `<section class="section"><div class="section-head"><h3>Leitura do recorte</h3></div><div class="attention">${notes.map((entry) => `<p class="attention-item"><span class="grow"><strong>${escapeHtml(entry.text)}</strong></span></p>`).join('')}</div></section>`
    : '';
  const statuses = statusColumns();
  const statusTotal = statuses.reduce((sum, point) => sum + point.count, 0);
  const kpiCards = statuses.length
    ? statuses.map((point) => statusKpi(point, statusTotal)).join('')
    : OVERVIEW_KPIS.map(overviewKpi).join('');
  const mainHtml = `
    <section class="kpis" aria-label="Indicadores">${kpiCards}</section>
    <section class="section"><div class="section-head"><h3>Pede decisão agora</h3></div>${attention}</section>
  `;
  const afterHtml = `
    <section class="section"><div class="section-head"><h3>Onde está o trabalho</h3></div>${cards}${removed}</section>
    ${reading}
  `;
  let main = document.getElementById('overview-main');
  let after = document.getElementById('overview-after');
  if (!main || !document.getElementById('overview-chart-slot') || !after) {
    destroyOverviewCharts();
    body.innerHTML = '<div id="overview-main"></div><div id="overview-chart-slot"></div><div id="overview-after"></div>';
    main = document.getElementById('overview-main');
    after = document.getElementById('overview-after');
  }
  main.innerHTML = mainHtml;
  after.innerHTML = afterHtml;
  mountOverviewCharts(report.overviewCharts, drillChart, statuses);
}

function sortedPeople() {
  const people = [...(report?.assignees || [])];
  if (peopleSort === 'pending') {
    people.sort((left, right) => right.pending - left.pending
      || left.name.localeCompare(right.name, 'pt-BR', { sensitivity: 'base' }));
  } else {
    people.sort((left, right) => left.name.localeCompare(right.name, 'pt-BR', { sensitivity: 'base' }));
  }
  return people;
}

function renderPeople() {
  const body = document.getElementById('people-body');
  if (!report) {
    body.innerHTML = '';
    return;
  }
  const people = sortedPeople();
  const grid = people.length
    ? `<div class="project-grid">${people.map((person) => personCard(person, {})).join('')}</div>`
    : '<p class="empty-note">Nenhuma pessoa neste recorte.</p>';
  body.innerHTML = `
    <div class="people-toolbar">
      <label class="people-sort" for="people-sort">Ordenar por
        <select id="people-sort">
          <option value="name"${peopleSort === 'name' ? ' selected' : ''}>Nome</option>
          <option value="pending"${peopleSort === 'pending' ? ' selected' : ''}>Quantidade de pendentes</option>
        </select>
      </label>
      <p class="hint">A ordem ajuda a ver a distribuição. Não é ranking nem nota de produtividade.</p>
    </div>
    ${grid}
  `;
}

function cardFieldSummary(board) {
  if (!Array.isArray(board.cardFields)) return 'A configuração dos cartões não foi lida.';
  const names = [...new Set(board.cardFields.flatMap((entry) => entry?.fields || []))];
  return names.length ? `Cartão: ${names.join(', ')}.` : 'Nenhum campo de cartão configurado.';
}

function ruleSummary(board) {
  if (board.rules == null && board.rulesStatus == null) return '';
  if (board.rules == null) return 'Regras de estilo não puderam ser lidas.';
  const count = typeof board.rules === 'object' ? Object.keys(board.rules).length : 0;
  return count
    ? 'Há regras de estilo neste quadro. A tela não pinta essas regras.'
    : 'Nenhuma regra de estilo configurada.';
}

export function renderProjectPage() {
  const root = document.getElementById('project-page');
  if (!root) return;
  const route = currentProjectRoute();
  if (!route) return;
  if (!report) {
    root.innerHTML = '<p class="empty-note">Carregando o projeto…</p>';
    return;
  }
  const project = (report.projects || []).find((entry) => entry.name === route.name);
  if (!project) {
    root.innerHTML = `<p class="empty-note">O projeto ${escapeHtml(route.name)} não está neste recorte.</p><button type="button" class="btn btn-outline-secondary btn-sm" data-project-back="true">Voltar à visão geral</button>`;
    return;
  }
  const catalogProject = catalog.find((entry) => entry.name === project.name);
  const description = catalogProject?.description
    ? `<p>${escapeHtml(catalogProject.description)}</p>`
    : '';
  const boards = project.boards;
  const list = boards?.availability === 'available' ? boards.boards : [];
  const selected = route.boardId
    ? list.find((board) => board.id === route.boardId) || null
    : (list[0] || null);
  const missingBoard = route.boardId && !selected;
  const filters = selected ? filtersFor(`${project.name}:${selected.id}`) : { assignee: '', type: '', state: '', q: '' };
  const tabs = list.map((board) => {
    const backlog = board.backlog?.name
      ? ` · ${board.backlog.name}${board.backlog.workItemTypes?.length ? ` (${board.backlog.workItemTypes.join(', ')})` : ''}`
      : '';
    const current = selected && board.id === selected.id;
    return `<button type="button" role="tab" aria-selected="${current ? 'true' : 'false'}" data-select-board="${escapeHtml(board.id)}"><strong>${escapeHtml(board.name)}</strong><span>${escapeHtml(board.team || 'Equipe não informada')}${escapeHtml(backlog)}</span></button>`;
  }).join('');
  let boardBody = `<p class="empty-note">${escapeHtml(boards?.explanation || t('boardsUnread'))}</p>`;
  if (boards?.availability === 'available' && !list.length) {
    boardBody = `<p class="empty-note">${escapeHtml(boards.explanation || t('noBoards'))}</p>`;
  } else if (missingBoard) {
    boardBody = `<p class="empty-note">${escapeHtml(t('boardMissing'))}</p>`;
  } else if (selected) {
    const unplaced = selected.unplaced?.length
      ? `<h3>Sem coluna distinta</h3><p class="hint">${escapeHtml(t('columnUnread'))}</p>${outsideCards(selected.unplaced)}`
      : '';
    boardBody = `
      ${boardFilterBar(selected, filters)}
      <p class="hint">${escapeHtml([selected.columnField ? `Coluna lida de ${selected.columnField}.` : '', cardFieldSummary(selected), ruleSummary(selected)].filter(Boolean).join(' '))}</p>
      <div id="trello-canvas">${trelloBoard(selected, filters)}</div>
      ${unplaced}`;
  }
  const people = project.assignees || [];
  root.innerHTML = `
    <header class="project-page-head page-head">
      <button type="button" class="btn btn-outline-secondary btn-sm" data-project-back="true">Voltar à visão geral</button>
      <div>
        <h1>${escapeHtml(project.name)}</h1>
        ${description}
        ${structureLine(project)}
      </div>
      ${situationBadge(project)}
    </header>
    ${completionMeter(project)}
    ${cardFacts(project)}
    <div class="metrics" id="mgmt-kpis">
      ${MODAL_KPIS.map((spec) => kpiCard(project, spec, { project: project.name })).join('')}
    </div>
    <div class="board-switch" role="tablist" aria-label="${escapeHtml(t('boardsOfProject'))}">${tabs}</div>
    ${boardBody}
    <h2>Responsáveis</h2>
    ${people.length ? `<div class="project-grid">${people.map((person) => personCard(person, { project: project.name })).join('')}</div>` : '<p class="empty-note">Nenhum responsável neste recorte.</p>'}
  `;
  if (focusColumn) {
    const target = [...root.querySelectorAll('.trello-column')].find((column) => column.getAttribute('aria-label') === focusColumn);
    target?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
}

function renderOpenDetail() {
  if (!report) return;
  if (openPersonKey) {
    const person = (report.assignees || []).find((entry) => entry.key === openPersonKey)
      || report.projects.flatMap((project) => project.assignees || []).find((entry) => entry.key === openPersonKey);
    if (person) {
      renderPerson(person, openProjectName);
      return;
    }
  }
}

function render() {
  updateNavBadge();
  renderOverview();
  renderPeople();
  if (currentProjectRoute()) renderProjectPage();
  renderOpenDetail();
}

function currentFilters() {
  const current = readFilters();
  if (current.error) return null;
  return current.values;
}

function showManagementModal() {
  window.bootstrap.Modal.getOrCreateInstance(document.getElementById('mgmt-modal')).show();
}

function openProject(name) {
  focusColumn = '';
  goToProject(name);
}

function findPerson(key) {
  return (report?.assignees || []).find((entry) => entry.key === key)
    || (report?.projects || []).flatMap((project) => project.assignees || []).find((entry) => entry.key === key);
}

function openPerson(key, projectName) {
  const person = findPerson(key);
  if (!person) return;
  openPersonKey = key;
  if (projectName) openProjectName = projectName;
  renderPerson(person, openProjectName);
  showManagementModal();
}

function openList(dataset) {
  const values = currentFilters();
  if (!values) return;
  emit('open-work-items', {
    ...values,
    project: dataset.project || values.project,
    assignee: dataset.assignee || values.assignee,
    indicator: dataset.indicator || '',
    azureCategory: dataset.category || '',
  });
  window.bootstrap.Modal.getInstance(document.getElementById('mgmt-modal'))?.hide();
}

export async function refreshManagement() {
  const alert = document.getElementById('overview-alert');
  const values = currentFilters();
  if (!values) return;
  const params = new URLSearchParams();
  ['project', 'assignee', 'state', 'type', 'dateField', 'from', 'to', 'priority'].forEach((key) => {
    if (values[key]) params.set(key, values[key]);
  });
  try {
    const [payload, projectsPayload] = await Promise.all([
      api(`/api/management?${params.toString()}`),
      api('/api/projects'),
    ]);
    report = payload.data;
    catalog = projectsPayload.data || [];
    showAlert(alert, 'info', report.syncedAt ? '' : 'Nenhuma sincronização foi realizada. Os indicadores sem itens não são zero.');
    render();
  } catch (error) {
    showAlert(alert, 'danger', error.message);
  }
}

export function initManagement() {
  document.addEventListener('click', (event) => {
    const task = event.target.closest('button[data-work-item]');
    if (task) {
      openWorkItem(task.dataset.workItem);
      return;
    }
    const slice = event.target.closest('[data-board-slice]');
    if (slice) {
      boardSlice = boardSlice === slice.dataset.boardSlice ? '' : slice.dataset.boardSlice;
      render();
      return;
    }
    const board = event.target.closest('button[data-open-board]');
    if (board) {
      openBoardKey = board.dataset.openBoard;
      boardSlice = '';
      render();
      return;
    }
    if (event.target.closest('[data-board-back]')) {
      openBoardKey = '';
      boardSlice = '';
      render();
      return;
    }
    if (event.target.closest('[data-person-back]')) {
      openPersonKey = '';
      window.bootstrap.Modal.getInstance(document.getElementById('mgmt-modal'))?.hide();
      return;
    }
    const file = event.target.closest('[data-project-file]');
    if (file) {
      const catalogProject = catalog.find((entry) => entry.name === file.dataset.projectFile);
      if (catalogProject) openProjectFile(catalogProject);
      return;
    }
    const columnFact = event.target.closest('[data-board-column]');
    if (columnFact) {
      focusColumn = columnFact.dataset.boardColumn || '';
      goToProject(columnFact.dataset.project, columnFact.dataset.boardId || '');
      return;
    }
    const wip = event.target.closest('[data-wip-column]');
    if (wip) {
      const key = wip.dataset.wipBoard || '';
      const boardId = key.slice(key.indexOf(':') + 1);
      focusColumn = wip.dataset.wipColumn || '';
      goToProject(wip.dataset.wipProject, boardId);
      return;
    }
    const selectBoard = event.target.closest('[data-select-board]');
    if (selectBoard) {
      const route = currentProjectRoute();
      if (!route) return;
      focusColumn = '';
      goToProject(route.name, selectBoard.dataset.selectBoard);
      return;
    }
    if (event.target.closest('[data-project-back]')) {
      location.hash = '#/visao-geral';
      return;
    }
    if (event.target.closest('[data-board-filter-clear]')) {
      const route = currentProjectRoute();
      const project = report?.projects?.find((entry) => entry.name === route?.name);
      const board = project?.boards?.boards?.find((entry) => entry.id === (route?.boardId || project?.boards?.boards?.[0]?.id));
      if (board) {
        localFilters.set(`${project.name}:${board.id}`, { assignee: '', type: '', state: '', q: '' });
        renderProjectPage();
      }
      return;
    }
    const list = event.target.closest('[data-list]');
    if (list) {
      openList({ project: list.dataset.project });
      return;
    }
    const opener = event.target.closest('button[data-indicator], button[data-category]');
    if (opener) {
      openList(opener.dataset);
      return;
    }
    const person = event.target.closest('[data-open-person]');
    if (person) {
      openPerson(person.dataset.openPerson, person.dataset.project || '');
      return;
    }
    const card = event.target.closest('[data-open-project]');
    if (card) openProject(card.dataset.openProject);
  });

  document.getElementById('people-body').addEventListener('change', (event) => {
    if (event.target.id !== 'people-sort') return;
    peopleSort = event.target.value;
    renderPeople();
  });

  document.getElementById('project-page').addEventListener('submit', (event) => {
    if (event.target.id === 'trello-filters') event.preventDefault();
  });
  document.getElementById('project-page').addEventListener('change', (event) => {
    const field = event.target.closest('[data-board-filter]');
    if (!field || field.dataset.boardFilter === 'q') return;
    const route = currentProjectRoute();
    if (!route) return;
    const project = report?.projects?.find((entry) => entry.name === route.name);
    const boardId = route.boardId || project?.boards?.boards?.[0]?.id;
    if (!project || !boardId) return;
    const filters = filtersFor(`${project.name}:${boardId}`);
    filters[field.dataset.boardFilter] = field.value;
    renderProjectPage();
  });
  document.getElementById('project-page').addEventListener('input', (event) => {
    const field = event.target.closest('[data-board-filter="q"]');
    if (!field) return;
    const route = currentProjectRoute();
    if (!route) return;
    const project = report?.projects?.find((entry) => entry.name === route.name);
    const boardId = route.boardId || project?.boards?.boards?.[0]?.id;
    if (!project || !boardId) return;
    filtersFor(`${project.name}:${boardId}`).q = field.value;
    const canvas = document.getElementById('trello-canvas');
    const board = project.boards?.boards?.find((entry) => entry.id === boardId);
    if (canvas && board) canvas.innerHTML = trelloBoard(board, filtersFor(`${project.name}:${boardId}`));
  });

  document.getElementById('mgmt-modal').addEventListener('hidden.bs.modal', () => {
    openPersonKey = '';
  });
}
