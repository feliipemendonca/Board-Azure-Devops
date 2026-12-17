import { api } from './api.js';
import { openWorkItem } from './details.js';
import { refreshKanban } from './kanban.js';
import { readFilters, setFilterValues } from './session-filters.js';
import {
  TABLE_LANGUAGE,
  escapeHtml,
  formatDateTime,
  safeAzureUrl,
  showAlert,
} from './format.js';
import { t } from './i18n.js';

// Índices das colunas da tabela. A coluna do quadro não é ordenável (null).
const SORT_FIELDS = ['id', 'title', 'type', 'state', null, 'project', 'assignee', 'priority', 'sprint', 'createdDate', 'changedDate'];
let table;
let mode = 'table';

function displayPriority(value) {
  return value == null ? '—' : escapeHtml(value);
}

function ensureTable() {
  if (table || !window.jQuery?.fn?.DataTable) return;

  table = window.jQuery('#work-items-table').DataTable({
    serverSide: true,
    processing: true,
    searching: true,
    searchDelay: 400,
    autoWidth: false,
    scrollX: true,
    pageLength: 25,
    lengthMenu: [10, 25, 50, 100],
    order: [[10, 'desc']],
    language: TABLE_LANGUAGE,
    initComplete() {
      this.api().columns.adjust();
    },
    ajax(data, callback) {
      const current = readFilters();
      if (current.error) {
        callback({ draw: data.draw, recordsTotal: 0, recordsFiltered: 0, data: [] });
        return;
      }

      const params = new URLSearchParams({
        page: String(Math.floor(data.start / data.length) + 1),
        pageSize: String(data.length || 25),
        sort: SORT_FIELDS[data.order?.[0]?.column] || 'changedDate',
        order: data.order?.[0]?.dir || 'desc',
        dateField: current.values.dateField,
      });

      ['project', 'assignee', 'state', 'type', 'from', 'to', 'priority', 'indicator', 'azureCategory'].forEach((key) => {
        if (current.values[key]) params.set(key, current.values[key]);
      });
      if (data.search?.value) params.set('q', data.search.value);

      api(`/api/work-items?${params.toString()}`)
        .then((payload) => {
          showAlert(document.getElementById('work-item-alert'), 'info', payload.totalUnfiltered ? '' : t('noWorkItemLoaded'));
          callback({
            draw: data.draw,
            recordsTotal: payload.totalUnfiltered,
            recordsFiltered: payload.pagination.total,
            data: payload.data,
          });
        })
        .catch((error) => {
          showAlert(document.getElementById('work-item-alert'), 'danger', error.message);
          callback({ draw: data.draw, recordsTotal: 0, recordsFiltered: 0, data: [] });
        });
    },
    columns: [
      { title: 'ID', data: 'id' },
      { title: 'Título', data: 'title', render: (value) => escapeHtml(value) },
      { title: 'Tipo', data: 'type', render: (value) => escapeHtml(value) },
      { title: 'Estado', data: 'state', render: (value) => escapeHtml(value) },
      {
        title: 'Coluna do quadro',
        data: 'boardColumnName',
        orderable: false,
        render: (value, _type, row) => (value
          ? `<span title="${escapeHtml(row.boardName || '')}">${escapeHtml(value)}</span>`
          : `<span class="text-secondary">${escapeHtml(t('outsideHeading'))}</span>`),
      },
      { title: 'Projeto', data: 'project', render: (value) => escapeHtml(value) },
      { title: 'Responsável', data: 'assignee', render: (value) => escapeHtml(value) },
      { title: 'Prioridade', data: 'priority', render: displayPriority },
      { title: 'Iteração', data: 'sprint', render: (value) => escapeHtml(value || 'Sem iteração') },
      { title: 'Criado em', data: 'createdDate', render: (value) => escapeHtml(formatDateTime(value)) },
      { title: 'Alterado em', data: 'changedDate', render: (value) => escapeHtml(formatDateTime(value)) },
      {
        title: 'Ações',
        data: null,
        orderable: false,
        searchable: false,
        render: (_value, _type, row) => {
          const url = safeAzureUrl(row.url);
          const link = url
            ? `<a class="btn btn-sm btn-outline-primary" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Abrir</a>`
            : '';
          return `<div class="d-flex gap-1"><button type="button" class="btn btn-sm btn-outline-secondary" data-item-id="${escapeHtml(row.id)}">Detalhes</button>${link}</div>`;
        },
      },
    ],
  });

  window.jQuery('#work-items-table').on('click', '[data-item-id]', (event) => {
    openWorkItem(event.currentTarget.dataset.itemId);
  });
}

function applyMode() {
  const tableWrap = document.getElementById('activity-table-wrap');
  const board = document.getElementById('kanban-board');
  const levels = document.getElementById('kanban-levels');
  const tableButton = document.getElementById('activity-table');
  const stateButton = document.getElementById('activity-state');
  const tableMode = mode === 'table';
  tableWrap.hidden = !tableMode;
  board.hidden = tableMode;
  levels.hidden = tableMode || !levels.childElementCount;
  tableButton.setAttribute('aria-pressed', String(tableMode));
  stateButton.setAttribute('aria-pressed', String(!tableMode));
}

export function initWorkItems() {
  document.getElementById('activity-table').addEventListener('click', () => {
    mode = 'table';
    applyMode();
    refreshWorkItems();
  });
  document.getElementById('activity-state').addEventListener('click', () => {
    mode = 'state';
    applyMode();
    refreshWorkItems();
  });
  document.getElementById('activity-q').addEventListener('input', () => {
    if (mode === 'state') refreshKanban();
  });
}

export function focusProject(name) {
  mode = 'table';
  applyMode();
  setFilterValues({ project: name });
}

export function focusWorkItems(preset) {
  mode = 'table';
  applyMode();
  setFilterValues(preset);
}

export function refreshWorkItems() {
  applyMode();
  if (mode === 'state') return refreshKanban();
  if (!window.jQuery?.fn?.DataTable) {
    showAlert(document.getElementById('work-item-alert'), 'danger', 'Não foi possível carregar o DataTables. Verifique o acesso à internet e recarregue a página.');
    return;
  }
  if (!table) {
    ensureTable();
    return;
  }
  table.ajax.reload();
  table.columns.adjust();
}
