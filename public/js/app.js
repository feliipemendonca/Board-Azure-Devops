import { api } from './api.js';
import { on } from './bus.js';
import { formatDateTime, showAlert } from './format.js';
import { mountFilters } from './filters.js';
import { fillFilters, registerFilters, setFilterValues } from './session-filters.js';
import { initManagement, refreshManagement, renderProjectPage } from './management.js';
import { focusProject, focusWorkItems, initWorkItems, refreshWorkItems } from './work-items.js';
import { initKanban } from './kanban.js';
import { applyHeaderStatus, initSync, loadSyncStatus, setPatConfigured } from './sync.js';

const tabs = ['overview', 'people', 'work-items', 'sync'];
const managementTabs = ['overview', 'people'];
const tabHash = {
  overview: '#/visao-geral',
  people: '#/pessoas',
  'work-items': '#/atividades',
  sync: '#/sincronizacao',
};
let filtersOpen = false;
let routeReady = false;

const SECTION_LABELS = {
  overview: 'Visão geral',
  people: 'Pessoas',
  'work-items': 'Atividades',
  sync: 'Sincronização',
  project: 'Projeto',
};

function greeting() {
  const hour = Number(new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hourCycle: 'h23',
    timeZone: 'America/Fortaleza',
  }).format(new Date()));
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function setChrome(name) {
  const section = document.getElementById('topbar-section');
  const title = document.getElementById('topbar-title');
  if (section) section.textContent = SECTION_LABELS[name] || 'Visão geral';
  if (!title) return;
  if (name === 'overview') title.textContent = `${greeting()} — aqui está o que pede atenção`;
  else if (name === 'people') title.textContent = 'Distribuição por responsável';
  else if (name === 'work-items') title.textContent = 'Itens do recorte atual';
  else if (name === 'sync') title.textContent = 'Leitura na API do Azure DevOps';
  else title.textContent = 'Quadro do projeto';
}

function orgInitials(name) {
  const clean = String(name || '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1
    ? `${parts[0][0]}${parts[parts.length - 1][0]}`
    : clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 2);
  return (letters || 'AD').toUpperCase();
}
const refreshers = {
  overview: refreshManagement,
  people: refreshManagement,
  'work-items': refreshWorkItems,
  sync: loadSyncStatus,
};

let active = 'overview';
const dirty = {
  overview: true,
  people: true,
  'work-items': true,
  sync: true,
};

function updateClock(value) {
  document.getElementById('last-sync').textContent = formatDateTime(value);
}

function markContentDirty() {
  tabs.forEach((tab) => {
    if (tab !== 'sync') dirty[tab] = true;
  });
}

function filtersAreActive() {
  const form = document.getElementById('global-form');
  if (!form) return false;
  const value = (field) => form.querySelector(`[data-filter="${field}"]`)?.value || '';
  const inquiry = form.querySelector('[data-role="inquiry"]');
  return Boolean(
    value('project') || value('assignee') || value('state') || value('type')
    || value('from') || value('to') || value('priority')
    || (inquiry && !inquiry.hidden),
  );
}

function syncInquiryChip(panelHidden) {
  const source = document.querySelector('#global-form [data-role="inquiry"]');
  const chip = document.getElementById('filter-inquiry');
  if (!chip || !source) return;
  const status = source.dataset.status || '';
  if (source.hidden) {
    source.dataset.inquiryText = '';
    source.textContent = '';
    delete source.dataset.status;
    chip.textContent = '';
    delete chip.dataset.status;
    chip.hidden = true;
    return;
  }
  const text = source.textContent || source.dataset.inquiryText || '';
  source.dataset.inquiryText = text;
  if (panelHidden && text) {
    chip.textContent = text;
    if (status) chip.dataset.status = status;
    else delete chip.dataset.status;
    chip.hidden = false;
    source.textContent = '';
    return;
  }
  source.textContent = text;
  chip.textContent = '';
  delete chip.dataset.status;
  chip.hidden = true;
}

function syncFilterChrome(name) {
  const disclosure = document.getElementById('filter-disclosure');
  const panel = document.getElementById('global-filters');
  const toggle = document.getElementById('filter-toggle');
  if (disclosure) disclosure.hidden = true;
  if (name === 'sync') {
    panel.hidden = true;
    toggle.hidden = true;
    const chip = document.getElementById('filter-inquiry');
    if (chip) chip.hidden = true;
    return;
  }
  toggle.hidden = false;
  panel.hidden = !filtersOpen;
  toggle.setAttribute('aria-expanded', String(filtersOpen));
  toggle.textContent = filtersOpen ? 'Ocultar filtros' : (filtersAreActive() ? 'Filtros ativos' : 'Filtros');
  syncInquiryChip(panel.hidden);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value || '');
  } catch (error) {
    return '';
  }
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '');
  if (raw.startsWith('/projeto/')) {
    const [, , name, boardId] = raw.split('/');
    return { kind: 'project', name: decodePart(name), boardId: decodePart(boardId) };
  }
  const tab = tabs.find((name) => tabHash[name] === `#${raw}`);
  return { kind: 'tab', name: tab || 'overview' };
}

function showProjectShell() {
  active = 'project';
  setChrome('project');
  syncFilterChrome('project');
  tabs.forEach((tab) => {
    const selected = tab === 'overview';
    const button = document.getElementById(`tab-${tab}`);
    const panel = document.getElementById(`panel-${tab}`);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    panel.setAttribute('hidden', '');
  });
  document.getElementById('panel-project').hidden = false;
}

async function applyRoute() {
  if (location.hash === '#/projetos') {
    location.hash = '#/visao-geral';
    return;
  }
  const route = parseHash();
  if (route.kind === 'project' && route.name) {
    showProjectShell();
    if (managementTabs.some((tab) => dirty[tab])) {
      managementTabs.forEach((tab) => {
        dirty[tab] = false;
      });
      await refreshManagement();
      return;
    }
    renderProjectPage();
    return;
  }
  document.getElementById('panel-project').hidden = true;
  await showTab(route.name, { fromRoute: true });
}

async function showTab(name, options = {}) {
  if (!tabs.includes(name)) return;
  if (!options.fromRoute && location.hash !== tabHash[name]) {
    location.hash = tabHash[name];
    return;
  }
  active = name;
  setChrome(name);
  syncFilterChrome(name);
  document.getElementById('panel-project').hidden = true;
  tabs.forEach((tab) => {
    const selected = tab === name;
    const button = document.getElementById(`tab-${tab}`);
    const panel = document.getElementById(`panel-${tab}`);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    if (selected) panel.removeAttribute('hidden');
    else panel.setAttribute('hidden', '');
  });

  if (managementTabs.includes(name)) {
    if (managementTabs.some((tab) => dirty[tab])) {
      managementTabs.forEach((tab) => {
        dirty[tab] = false;
      });
      await refreshManagement();
    }
    return;
  }

  if (dirty[name]) {
    dirty[name] = false;
    await refreshers[name]();
  }
}

async function publishFilters() {
  const payload = await api('/api/filters');
  fillFilters(payload.data);
  updateClock(payload.data.syncedAt);
}

async function boot() {
  const filters = mountFilters(document.getElementById('global-filters'), {
    prefix: 'global',
    includeSearch: false,
    includePriority: true,
    onChange() {
      if (!routeReady) return;
      markContentDirty();
      if (active === 'project') {
        managementTabs.forEach((tab) => {
          dirty[tab] = false;
        });
        refreshManagement();
        return;
      }
      showTab(active);
    },
  });
  registerFilters(filters);
  document.getElementById('filter-toggle').addEventListener('click', () => {
    filtersOpen = !filtersOpen;
    syncFilterChrome(active);
    if (filtersOpen) document.getElementById('global-project')?.focus();
  });
  document.getElementById('topbar-sync').addEventListener('click', () => {
    const start = document.getElementById('sync-start');
    if (start && !start.disabled) start.click();
    showTab('sync');
  });
  initManagement();
  initWorkItems();
  initKanban();
  initSync();

  tabs.forEach((tab) => {
    document.getElementById(`tab-${tab}`).addEventListener('click', () => {
      showTab(tab);
    });
  });
  window.addEventListener('hashchange', applyRoute);

  document.querySelector('[role="tablist"]').addEventListener('keydown', (event) => {
    const current = tabs.indexOf(active);
    let next = current;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    if (next === current) return;
    event.preventDefault();
    const name = tabs[next];
    showTab(name);
    document.getElementById(`tab-${name}`).focus();
  });

  on('open-project', (projectName) => {
    focusProject(projectName);
    dirty['work-items'] = true;
    showTab('work-items');
  });

  on('open-work-items', (preset) => {
    focusWorkItems(preset);
    dirty.overview = true;
    dirty.people = true;
    dirty['work-items'] = true;
    showTab('work-items');
  });

  on('data-changed', async (status) => {
    markContentDirty();
    updateClock(status?.lastSyncAt);
    try {
      await publishFilters();
    } catch (error) {
      console.error(error);
    }
    if (active !== 'sync') {
      await showTab(active);
    }
  });

  try {
    const health = await api('/api/health');
    const organization = health.data.organization;
    document.getElementById('organization-name').textContent = organization;
    const avatar = document.getElementById('org-avatar');
    if (avatar) {
      avatar.textContent = orgInitials(organization);
      avatar.setAttribute('aria-label', `Organização ${organization}`);
    }
    updateClock(health.data.lastSyncAt);
    setPatConfigured(health.data.patConfigured);
    applyHeaderStatus({ state: health.data.syncState, lastSyncAt: health.data.lastSyncAt });
  } catch (error) {
    showAlert(document.getElementById('overview-alert'), 'danger', error.message);
  }

  try {
    await publishFilters();
  } catch (error) {
    console.error(error);
  }

  await loadSyncStatus();
  dirty.sync = false;
  if (location.hash) await applyRoute();
  else await showTab('overview');
  routeReady = true;
}

boot();
