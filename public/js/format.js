const TIME_ZONE = 'America/Fortaleza';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatNumber(value) {
  return new Intl.NumberFormat('pt-BR').format(Number(value) || 0);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TIME_ZONE,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

export function showAlert(container, type, message) {
  if (!container) return;
  if (!message) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = `<div class="alert alert-${type}" role="alert">${escapeHtml(message)}</div>`;
}

export function safeAzureUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'dev.azure.com') return '';
    return url.toString();
  } catch {
    return '';
  }
}

export function projectStateLabel(state) {
  const labels = {
    wellFormed: 'Ativo',
    createPending: 'Criação pendente',
    deleting: 'Em exclusão',
    new: 'Novo',
    unchanged: 'Inalterado',
  };
  return labels[state] || state || '—';
}

export function visibilityLabel(value) {
  const labels = { private: 'Privado', public: 'Público' };
  return labels[value] || value || '—';
}

export function categoryLabel(category) {
  if (category === 'completed') return 'Concluída';
  if (category === 'removed') return 'Removida';
  if (category === 'open') return 'Aberta';
  return 'Sem categoria oficial';
}

export const TABLE_LANGUAGE = {
  emptyTable: 'Nenhum registro encontrado.',
  info: 'Mostrando _START_ a _END_ de _TOTAL_',
  infoEmpty: 'Nenhum registro',
  infoFiltered: '(filtrado de _MAX_)',
  lengthMenu: 'Mostrar _MENU_',
  loadingRecords: 'Carregando…',
  processing: 'Processando…',
  search: 'Pesquisar:',
  zeroRecords: 'Nenhum resultado para a pesquisa.',
  paginate: {
    first: 'Primeira',
    last: 'Última',
    next: 'Próxima',
    previous: 'Anterior',
  },
};
