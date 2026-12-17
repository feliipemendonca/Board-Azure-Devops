import { api } from './api.js';
import { emit } from './bus.js';
import { openProject } from './details.js';
import {
  TABLE_LANGUAGE,
  escapeHtml,
  formatDateTime,
  formatNumber,
  projectStateLabel,
  safeAzureUrl,
  showAlert,
  visibilityLabel,
} from './format.js';
import { t } from './i18n.js';

let table;
let projects = [];

function actions(project) {
  const url = safeAzureUrl(project.webUrl);
  const link = url
    ? `<a class="btn btn-sm btn-outline-primary" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Abrir</a>`
    : '';
  return `
    <div class="d-flex flex-wrap gap-1">
      <button type="button" class="btn btn-sm btn-outline-secondary" data-project-detail="${escapeHtml(project.id)}">Detalhes</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-project-open="${escapeHtml(project.name)}">${escapeHtml(t('workItems'))}</button>
      ${link}
    </div>`;
}

function ensureTable() {
  if (table || !window.jQuery?.fn?.DataTable) return;
  table = window.jQuery('#projects-table').DataTable({
    data: [],
    columns: [
      { title: 'Nome', data: 'name', render: (value) => escapeHtml(value) },
      {
        title: 'Descrição',
        data: 'description',
        render: (value) => escapeHtml(value || '—'),
      },
      {
        title: 'Estado',
        data: 'state',
        render: (_value, _type, row) => `<span title="${escapeHtml(row.state || '')}">${escapeHtml(row.stateLabel)}</span>`,
      },
      {
        title: 'Visibilidade',
        data: 'visibility',
        render: (_value, _type, row) => escapeHtml(row.visibilityLabel),
      },
      {
        title: 'Atualização',
        data: 'lastUpdateTime',
        render: (value) => escapeHtml(formatDateTime(value)),
      },
      { title: t('workItems'), data: 'workItemCount', render: (value) => formatNumber(value) },
      { title: 'Abertas', data: 'openCount', render: (value) => formatNumber(value) },
      { title: 'Concluídas', data: 'completedCount', render: (value) => formatNumber(value) },
      { title: 'Ações', data: null, orderable: false, searchable: false, render: (_value, _type, row) => actions(row) },
    ],
    order: [[0, 'asc']],
    pageLength: 25,
    autoWidth: false,
    scrollX: true,
    language: TABLE_LANGUAGE,
  });

  window.jQuery('#projects-table').on('click', '[data-project-detail]', (event) => {
    const project = projects.find((entry) => entry.id === event.currentTarget.dataset.projectDetail);
    if (project) openProject(project);
  });
  window.jQuery('#projects-table').on('click', '[data-project-open]', (event) => {
    emit('open-project', event.currentTarget.dataset.projectOpen);
  });
}

export async function refreshProjects() {
  const alert = document.getElementById('projects-alert');
  if (!window.jQuery?.fn?.DataTable) {
    showAlert(alert, 'danger', 'Não foi possível carregar o DataTables. Verifique o acesso à internet e recarregue a página.');
    return;
  }

  try {
    const payload = await api('/api/projects');
    projects = payload.data.map((project) => ({
      ...project,
      stateLabel: projectStateLabel(project.state),
      visibilityLabel: visibilityLabel(project.visibility),
    }));
    showAlert(alert, 'info', projects.length ? '' : 'Nenhum projeto carregado. Execute a sincronização para consultar a organização.');
    ensureTable();
    table.clear();
    table.rows.add(projects);
    table.draw();
    table.columns.adjust();
  } catch (error) {
    showAlert(alert, 'danger', error.message);
  }
}
