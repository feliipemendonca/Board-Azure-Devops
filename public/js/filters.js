import { escapeHtml } from './format.js';
import { categoryLabel, t } from './i18n.js';

const FALLBACK_DATES = [
  { value: 'System.ChangedDate', label: 'Última alteração' },
  { value: 'System.CreatedDate', label: 'Criação' },
  { value: 'Microsoft.VSTS.Common.ClosedDate', label: 'Conclusão' },
];

function options(values, selected, map) {
  const items = ['<option value="">Todos</option>'];
  values.forEach((value) => {
    const entry = map ? map(value) : { value, label: value };
    const current = entry.value === selected ? ' selected' : '';
    items.push(`<option value="${escapeHtml(entry.value)}"${current}>${escapeHtml(entry.label)}</option>`);
  });
  return items.join('');
}

export function mountFilters(container, { prefix, includeSearch, includePriority, onChange }) {
  let preferredProject = '';
  const inquiry = { indicator: '', azureCategory: '' };

  container.innerHTML = `
    <form class="filter-bar" id="${prefix}-form" novalidate>
      <div class="filter-grid">
        <div>
          <label class="form-label" for="${prefix}-project">Projeto</label>
          <select class="form-select" id="${prefix}-project" data-filter="project"></select>
        </div>
        <div>
          <label class="form-label" for="${prefix}-assignee">Responsável</label>
          <select class="form-select" id="${prefix}-assignee" data-filter="assignee"></select>
        </div>
        <div>
          <label class="form-label" for="${prefix}-state">Estado</label>
          <select class="form-select" id="${prefix}-state" data-filter="state"></select>
        </div>
        <div>
          <label class="form-label" for="${prefix}-type">Tipo</label>
          <select class="form-select" id="${prefix}-type" data-filter="type"></select>
        </div>
        <div>
          <label class="form-label" for="${prefix}-date">Campo de data</label>
          <select class="form-select" id="${prefix}-date" data-filter="dateField"></select>
        </div>
        <div>
          <label class="form-label" for="${prefix}-from">De</label>
          <input class="form-control" id="${prefix}-from" data-filter="from" type="date">
        </div>
        <div>
          <label class="form-label" for="${prefix}-to">Até</label>
          <input class="form-control" id="${prefix}-to" data-filter="to" type="date">
        </div>
        ${includePriority ? `
          <div>
            <label class="form-label" for="${prefix}-priority">Prioridade</label>
            <select class="form-select" id="${prefix}-priority" data-filter="priority"></select>
          </div>` : ''}
        ${includeSearch ? `
          <div>
            <label class="form-label" for="${prefix}-q">Pesquisa</label>
            <input class="form-control" id="${prefix}-q" data-filter="q" type="search" maxlength="200">
          </div>` : ''}
        <div class="filter-actions">
          <button class="btn btn-primary" type="submit">Aplicar filtros</button>
          <button class="btn btn-outline-secondary" type="button" data-action="clear">Limpar</button>
        </div>
      </div>
      <p class="hint mb-0" data-role="filter-error" hidden></p>
    </form>
  `;

  const form = container.querySelector('form');
  const error = form.querySelector('[data-role="filter-error"]');

  function field(name) {
    return form.querySelector(`[data-filter="${name}"]`);
  }

  function fill(meta = {}) {
    const current = read(false).values;
    field('project').innerHTML = options(meta.projects || [], preferredProject || current.project);
    field('assignee').innerHTML = options(
      meta.assignees || [],
      current.assignee,
      (entry) => ({ value: entry.key, label: entry.label }),
    );
    field('state').innerHTML = options(meta.states || [], current.state);
    field('type').innerHTML = options(meta.types || [], current.type);
    if (includePriority) {
      const priorities = (meta.priorities || []).map((value) => ({ value: String(value), label: String(value) }));
      priorities.push({ value: 'none', label: 'Sem prioridade' });
      field('priority').innerHTML = options(priorities, current.priority, (entry) => entry);
    }
    const dates = meta.dateFields?.length ? meta.dateFields : FALLBACK_DATES;
    field('dateField').innerHTML = dates.map((entry) => {
      const selected = (current.dateField || 'System.ChangedDate') === entry.value ? ' selected' : '';
      return `<option value="${escapeHtml(entry.value)}"${selected}>${escapeHtml(entry.label)}</option>`;
    }).join('');
    if (preferredProject) field('project').value = preferredProject;
  }

  function read(validate = true) {
    const values = {
      project: field('project').value,
      assignee: field('assignee').value,
      state: field('state').value,
      type: field('type').value,
      dateField: field('dateField').value || 'System.ChangedDate',
      from: field('from').value,
      to: field('to').value,
    };
    if (includePriority) values.priority = field('priority').value;
    if (includeSearch) values.q = field('q').value.trim();
    values.indicator = inquiry.indicator;
    values.azureCategory = inquiry.azureCategory;

    if (validate && values.from && values.to && values.from > values.to) {
      error.hidden = false;
      error.textContent = 'A data inicial não pode ser posterior à data final.';
      return { error: true, values };
    }

    error.hidden = true;
    return { error: false, values };
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    onChange();
  });
  form.addEventListener('change', onChange);
  form.querySelector('[data-action="clear"]').addEventListener('click', () => {
    preferredProject = '';
    ['project', 'assignee', 'state', 'type', 'from', 'to'].forEach((name) => {
      field(name).value = '';
    });
    if (includeSearch) field('q').value = '';
    if (includePriority) field('priority').value = '';
    field('dateField').value = 'System.ChangedDate';
    inquiry.indicator = '';
    inquiry.azureCategory = '';
    renderInquiry();
    onChange();
  });

  fill();

  function renderInquiry() {
    let note = form.querySelector('[data-role="inquiry"]');
    if (!note) {
      note = document.createElement('p');
      note.dataset.role = 'inquiry';
      note.className = 'hint mb-0';
      form.append(note);
    }
    const labels = {
      pending: 'Pendentes',
      unassigned: 'Sem responsável',
      stale: 'Sem movimentação',
      overdue: 'Atrasados',
      upcoming: 'Entregas próximas',
      bugs: 'Bugs em aberto',
      blocked: 'Bloqueados',
      impeded: 'Issues impedidas',
    };
    const parts = [];
    if (inquiry.indicator) parts.push(labels[inquiry.indicator] || inquiry.indicator);
    if (inquiry.azureCategory) parts.push(categoryLabel(inquiry.azureCategory));
    note.hidden = parts.length === 0;
    note.textContent = parts.length ? t('filterCut', { parts: parts.join(', ') }) : '';
    if (inquiry.indicator && labels[inquiry.indicator]) note.dataset.status = inquiry.indicator;
    else delete note.dataset.status;
    note.className = parts.length ? 'hint mb-0 filter-chip' : 'hint mb-0';
  }

  function ensureOption(select, value) {
    if (!value || select.tagName !== 'SELECT') return;
    if ([...select.options].some((option) => option.value === value)) return;
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.append(option);
  }

  function setValues(values = {}) {
    ['project', 'assignee', 'state', 'type'].forEach((name) => {
      if (values[name]) ensureOption(field(name), values[name]);
    });
    ['project', 'assignee', 'state', 'type', 'from', 'to'].forEach((name) => {
      if (values[name] !== undefined) field(name).value = values[name] || '';
    });
    if (values.dateField) field('dateField').value = values.dateField;
    if (includePriority && values.priority !== undefined) field('priority').value = values.priority || '';
    if (values.project !== undefined) preferredProject = values.project || '';
    if (values.indicator !== undefined) inquiry.indicator = values.indicator || '';
    if (values.azureCategory !== undefined) inquiry.azureCategory = values.azureCategory || '';
    renderInquiry();
  }

  return {
    fill,
    read,
    setProject(name) {
      preferredProject = name || '';
      field('project').value = preferredProject;
    },
    setValues,
  };
}
