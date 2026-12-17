import { api } from './api.js';
import { openWorkItem } from './details.js';
import { readFilters } from './session-filters.js';
import { escapeHtml, formatNumber, showAlert } from './format.js';
import { t } from './i18n.js';

// Nível escolhido (quadro do time, Epics, Features…). Some quando o recorte muda
// e o nível deixa de existir.
let currentLevel = 'team';
let lastBoard = null;

function card(item) {
  const priority = item.priority == null ? 'Sem prioridade' : `Prioridade ${item.priority}`;
  const where = [item.project || '—', item.boardName].filter(Boolean).join(' · ');
  const reason = item.outsideReason ? `<p class="hint">${escapeHtml(item.outsideReason)}</p>` : '';
  return `
    <button type="button" class="kanban-card task" data-item-id="${escapeHtml(item.id)}">
      <span class="kind task-id">${escapeHtml(item.type || 'Sem tipo')}</span>
      <strong class="task-title">${escapeHtml(item.title || 'Sem título')}</strong>
      <p>${escapeHtml(where)}</p>
      <p>${escapeHtml(item.state || 'Sem estado')}</p>
      <p>${escapeHtml(item.assignee || 'Não atribuído')}</p>
      <p>${escapeHtml(priority)}</p>
      ${reason}
    </button>`;
}

// Mesma leitura de cor das colunas do kanban do projeto (tipo da coluna no Azure).
function columnTint(entry) {
  if (entry.outside) return 'removed';
  if (entry.columnType === 'incoming') return 'proposed';
  if (entry.columnType === 'outgoing') return 'done';
  if (/bloque/i.test(entry.name || '')) return 'resolved';
  return 'progress';
}

function column(entry) {
  const tint = columnTint(entry);
  const truncated = entry.truncated
    ? `<p class="hint">Exibindo ${formatNumber(entry.items.length)} de ${formatNumber(entry.total)}. Use os filtros para refinar.</p>`
    : '';
  return `
    <section class="kanban-column lane tint-${tint}" aria-label="${escapeHtml(entry.name)}">
      <header class="lane-head"${entry.names?.length > 1 ? ` title="No Azure: ${escapeHtml(entry.names.join(', '))}"` : ''}>
        <span class="swatch" aria-hidden="true"></span>
        <h2>${escapeHtml(entry.name)}</h2>
        <p class="n">${formatNumber(entry.total)}</p>
      </header>
      ${truncated}
      <div class="kanban-column-body">
        ${entry.items.map(card).join('') || '<p class="empty-note">Nenhum item.</p>'}
      </div>
    </section>`;
}

async function loadKanban() {
  const alert = document.getElementById('kanban-alert');
  const current = readFilters();
  if (current.error) return;

  const params = new URLSearchParams({ format: 'kanban', dateField: current.values.dateField });
  ['project', 'assignee', 'state', 'type', 'from', 'to', 'priority'].forEach((key) => {
    if (current.values[key]) params.set(key, current.values[key]);
  });
  const search = document.getElementById('activity-q')?.value?.trim();
  if (search) params.set('q', search);

  try {
    const payload = await api(`/api/work-items?${params.toString()}`);
    lastBoard = payload.data;
    showAlert(alert, 'info', lastBoard.total ? '' : t('noWorkItemOnBoard'));
    renderBoard();
  } catch (error) {
    showAlert(alert, 'danger', error.message);
  }
}

function levelTab(level) {
  const selected = level.key === currentLevel;
  return `<button type="button" role="tab" aria-selected="${selected ? 'true' : 'false'}" data-kanban-level="${escapeHtml(level.key)}"><strong>${escapeHtml(level.label)}</strong><span>${escapeHtml(formatNumber(level.total))} ${level.total === 1 ? 'item' : 'itens'}</span></button>`;
}

function renderBoard() {
  const levels = lastBoard?.levels || [];
  if (!levels.some((level) => level.key === currentLevel)) currentLevel = levels[0]?.key || 'team';
  const level = levels.find((entry) => entry.key === currentLevel);
  const tabs = document.getElementById('kanban-levels');
  const board = document.getElementById('kanban-board');
  tabs.innerHTML = levels.length > 1 ? levels.map(levelTab).join('') : '';
  tabs.hidden = board.hidden || levels.length < 2;
  board.innerHTML = level?.columns?.length
    ? level.columns.map(column).join('')
    : '<p class="empty-note">Nenhuma coluna de quadro para exibir.</p>';
}

export function initKanban() {
  document.getElementById('kanban-board').addEventListener('click', (event) => {
    const button = event.target.closest('[data-item-id]');
    if (button) openWorkItem(button.dataset.itemId);
  });
  document.getElementById('kanban-levels').addEventListener('click', (event) => {
    const button = event.target.closest('[data-kanban-level]');
    if (!button) return;
    currentLevel = button.dataset.kanbanLevel;
    renderBoard();
  });
}

export function refreshKanban() {
  return loadKanban();
}
