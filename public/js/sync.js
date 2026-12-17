import { api } from './api.js';
import { emit } from './bus.js';
import { escapeHtml, formatDateTime, formatNumber, showAlert } from './format.js';
import { t } from './i18n.js';

const STATE_LABELS = {
  idle: 'Sem sincronização',
  running: 'Sincronizando',
  success: 'Sincronizado',
  partial: 'Concluída com erros',
  error: 'Falhou',
};

let timer;
let patConfigured = true;

function fact(label, value) {
  return `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`;
}

export function applyHeaderStatus(status) {
  const pill = document.getElementById('sync-pill');
  const state = status?.state || 'idle';
  pill.dataset.state = state;
  const label = STATE_LABELS[state] || state;
  const text = document.getElementById('sync-pill-label');
  if (text) text.textContent = label;
  else pill.textContent = label;
  const dot = document.getElementById('sync-dot');
  if (dot) dot.classList.toggle('pulse', state === 'running' || state === 'success');
  document.getElementById('last-sync').textContent = formatDateTime(status?.lastSyncAt);
}

function render(status) {
  applyHeaderStatus(status);
  document.getElementById('sync-message').textContent = status.message || '';

  document.getElementById('sync-facts').innerHTML = [
    fact('Início', escapeHtml(formatDateTime(status.startedAt))),
    fact('Fim', escapeHtml(formatDateTime(status.finishedAt))),
    fact('Projeto atual', escapeHtml(status.currentProject || '—')),
  ].join('');

  document.getElementById('sync-metrics').innerHTML = [
    ['Projetos encontrados', status.projectsDiscovered],
    ['Projetos processados', status.projectsProcessed],
    [t('workItemsFound'), status.workItemsFound],
    [t('workItemsLoaded'), status.workItemsLoaded],
  ].map(([label, value]) => `<article class="metric"><span>${escapeHtml(label)}</span><strong>${formatNumber(value)}</strong></article>`).join('');

  const errors = status.errors || [];
  document.getElementById('sync-errors').innerHTML = errors.length
    ? `<div class="table-responsive"><table class="table table-sm"><thead><tr><th>Projeto</th><th>Estado</th><th>Mensagem</th></tr></thead><tbody>
        ${errors.map((error) => `<tr><td>${escapeHtml(error.project || '—')}</td><td>${escapeHtml(error.status || '—')}</td><td>${escapeHtml(error.message)}${error.details ? `<div class="text-secondary">${escapeHtml(error.details)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>`
    : '<p class="empty-note">Nenhum erro registrado.</p>';

  document.getElementById('sync-diagnostics').innerHTML = status.diagnostics
    ? `<dl class="facts">
        ${fact('Organização', escapeHtml(status.diagnostics.organization || '—'))}
        ${fact('API', escapeHtml(status.diagnostics.apiVersion || '—'))}
        ${fact('Lote', escapeHtml(status.diagnostics.batchSize || '—'))}
        ${fact('Página WIQL', escapeHtml(status.diagnostics.wiqlPageSize || '—'))}
        ${fact('Requisições', escapeHtml(status.diagnostics.requestCount ?? '—'))}
        ${fact('Duração', status.diagnostics.durationMs == null ? '—' : `${formatNumber(status.diagnostics.durationMs)} ms`)}
        ${fact('Campos', escapeHtml(status.diagnostics.fieldMode || '—'))}
        ${fact('Campos removidos', escapeHtml((status.diagnostics.droppedFields || []).join(', ') || '—'))}
        ${fact('Itens omitidos', escapeHtml(status.diagnostics.missingCount ?? 0))}
      </dl>`
    : '<p class="empty-note">O diagnóstico aparece depois da primeira tentativa.</p>';

  document.getElementById('sync-start').disabled = status.state === 'running';
}

async function refreshStatus() {
  const { data } = await api('/api/sync');
  render(data);
  return data;
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const status = await refreshStatus();
      if (status.state === 'running') {
        schedule();
        return;
      }
      if (status.state === 'success' || status.state === 'partial') emit('data-changed', status);
    } catch (error) {
      showAlert(document.getElementById('sync-alert'), 'danger', error.message);
    }
  }, 2000);
}

export function initSync() {
  const button = document.getElementById('sync-start');
  button.addEventListener('click', async () => {
    showAlert(document.getElementById('sync-alert'), 'info', '');
    if (!patConfigured) {
      showAlert(document.getElementById('sync-alert'), 'warning', 'Configure AZURE_DEVOPS_PAT no arquivo .env e reinicie o servidor antes de sincronizar.');
    }
    button.disabled = true;
    try {
      const payload = await api('/api/sync', { method: 'POST' });
      render(payload.data);
      schedule();
    } catch (error) {
      button.disabled = false;
      showAlert(document.getElementById('sync-alert'), 'danger', error.message);
    }
  });
}

export async function loadSyncStatus() {
  try {
    const status = await refreshStatus();
    if (status.state === 'running') schedule();
  } catch (error) {
    showAlert(document.getElementById('sync-alert'), 'danger', error.message);
  }
}

export function setPatConfigured(value) {
  patConfigured = value;
  if (!value) {
    showAlert(document.getElementById('sync-alert'), 'warning', 'O Personal Access Token ainda não foi configurado no servidor.');
  }
}
