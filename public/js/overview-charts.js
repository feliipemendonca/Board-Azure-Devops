import { escapeHtml, formatNumber } from './format.js';

const FONT = 'Inter, "Segoe UI", sans-serif';
const ASSIGNED = '#3B82F6';
const EMPTY = '#CBD5E1';
const UNASSIGNED = '#7C3AED';
const IMPEDED = '#DC2626';
const CLEAR = '#059669';
const UNKNOWN = '#55627A';
const PROJECT = '#2563EB';

let signature = '';
let instances = [];

function percentLabel(value) {
  if (value == null) return '—';
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value)}%`;
}

function metric(value, label) {
  const shown = value == null ? '—' : formatNumber(value);
  return `<p><strong>${escapeHtml(shown)}</strong><span>${escapeHtml(label)}</span></p>`;
}

function reduceMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function baseChart(height) {
  return {
    fontFamily: FONT,
    toolbar: { show: false },
    animations: { enabled: !reduceMotion() },
    parentHeightOffset: 0,
    height,
    redrawOnParentResize: true,
  };
}

function releaseCharts() {
  instances.forEach((chart) => {
    chart.destroy();
  });
  instances = [];
}

export function destroyOverviewCharts() {
  releaseCharts();
  signature = '';
}

function card(title, stats, body, note) {
  return `<article class="chart-card"><h4>${escapeHtml(title)}</h4><div class="chart-stats">${stats}</div>${body}${note ? `<p class="hint">${escapeHtml(note)}</p>` : ''}</article>`;
}

function emptyBody(message) {
  return `<p class="empty-note">${escapeHtml(message)}</p>`;
}

function fallbackList(points, detail) {
  if (!points.length) return emptyBody('Sem dados para este gráfico.');
  return `<ul class="chart-fallback">${points.map((point) => `<li class="${point.empty ? 'is-empty' : ''}"><span>${escapeHtml(point.label)}</span><strong>${escapeHtml(detail(point))}</strong></li>`).join('')}</ul>`;
}

function mount(id, options) {
  const element = document.getElementById(id);
  if (!element || !window.ApexCharts) return;
  const chart = new window.ApexCharts(element, options);
  instances.push(chart);
  chart.render();
}

function barOptions(points, colorOf, seriesName, tooltip, onPoint) {
  return {
    chart: {
      type: 'bar',
      ...baseChart(Math.min(520, Math.max(220, points.length * 36 + 56))),
      events: {
        dataPointSelection(_event, _chart, config) {
          const point = points[config.dataPointIndex];
          if (point) onPoint(point);
        },
      },
    },
    series: [{ name: seriesName, data: points.map((point) => point.count) }],
    plotOptions: {
      bar: {
        horizontal: true,
        borderRadius: 4,
        barHeight: '68%',
        distributed: true,
        dataLabels: { position: 'top' },
      },
    },
    colors: points.map(colorOf),
    legend: { show: false },
    dataLabels: {
      enabled: true,
      offsetX: 8,
      textAnchor: 'start',
      formatter: (value) => formatNumber(value),
      style: { fontSize: '12px', fontWeight: 700, colors: ['#0B1730'] },
      dropShadow: { enabled: false },
    },
    xaxis: {
      categories: points.map((point) => point.label),
      labels: { style: { colors: '#55627A', fontSize: '12px' } },
    },
    yaxis: {
      labels: {
        style: {
          colors: points.map((point) => (point.empty ? '#8A97AD' : point.unassigned ? '#7C3AED' : '#0B1730')),
          fontSize: '12px',
          fontWeight: 600,
        },
        maxWidth: 168,
      },
    },
    grid: { borderColor: '#E2E8F4', strokeDashArray: 4 },
    tooltip: {
      y: {
        formatter: (value, opts) => tooltip(points[opts.dataPointIndex], value),
      },
    },
    states: { hover: { filter: { type: 'darken', value: 0.88 } } },
  };
}

function donutOptions(points, colors, tooltip, onPoint) {
  const total = points.reduce((sum, point) => sum + point.count, 0);
  return {
    chart: {
      type: 'donut',
      ...baseChart(300),
      events: {
        dataPointSelection(_event, _chart, config) {
          const point = points[config.dataPointIndex];
          if (point) onPoint(point);
        },
      },
    },
    series: points.map((point) => point.count),
    labels: points.map((point) => point.label),
    colors,
    legend: { position: 'bottom', fontSize: '13px', labels: { colors: '#0B1730' } },
    dataLabels: {
      enabled: true,
      formatter: (value) => percentLabel(value),
      dropShadow: { enabled: false },
    },
    plotOptions: {
      pie: {
        donut: {
          size: '68%',
          labels: {
            show: true,
            total: {
              show: true,
              label: 'Issues',
              color: '#55627A',
              formatter: () => formatNumber(total),
            },
            value: { color: '#0B1730', fontSize: '22px', fontWeight: 800 },
          },
        },
      },
    },
    stroke: { width: 2, colors: ['#FFFFFF'] },
    tooltip: {
      y: {
        formatter: (value, opts) => tooltip(points[opts.dataPointIndex], value),
      },
    },
  };
}

function plot(id, points, fallback) {
  if (!points.length) return emptyBody('Sem dados para este gráfico.');
  if (!window.ApexCharts) return fallback;
  return `<div id="${id}" class="chart-plot"></div>`;
}

function assigneeColor(point) {
  if (point.unassigned) return UNASSIGNED;
  if (point.empty) return EMPTY;
  return ASSIGNED;
}

function statusCard(points, { interactive, label }) {
  if (!points.length) return card('Issues por status', metric(0, label), emptyBody('Sem dados para este gráfico.'), '');
  const total = points.reduce((sum, point) => sum + point.count, 0);
  const top = Math.max(...points.map((point) => point.count), 1);
  const stack = points.filter((point) => point.count > 0).map((point) => (
    `<span style="--c:var(--s${point.tone});flex:${point.count}" title="${escapeHtml(point.label)}: ${escapeHtml(formatNumber(point.count))}"></span>`
  )).join('');
  const rows = points.map((point, index) => {
    const share = total ? (point.count / total) * 100 : 0;
    const style = `--c:var(--s${point.tone});--w:${((point.count / top) * 100).toFixed(1)}%`;
    const inner = `<span class="sw" aria-hidden="true"></span><span class="lbl">${escapeHtml(point.label)}</span><span class="track"><i></i></span><strong>${escapeHtml(formatNumber(point.count))}</strong><em>${escapeHtml(percentLabel(share))}</em>`;
    return interactive
      ? `<li><button type="button" class="status-row" data-status-index="${index}" style="${style}">${inner}</button></li>`
      : `<li><div class="status-row" style="${style}">${inner}</div></li>`;
  }).join('');
  return `<article class="chart-card chart-status"><h4>Issues por status</h4><div class="chart-stats">${metric(total, label)}</div><div id="chart-state" class="chart-plot"><div class="stack" role="img" aria-label="Distribuição proporcional por status">${stack}</div><ul class="status-rows">${rows}</ul></div></article>`;
}

export function mountOverviewCharts(model, onSelect, statuses = []) {
  const slot = document.getElementById('overview-chart-slot');
  if (!slot) return;
  const next = JSON.stringify({ model: model || null, statuses });
  const alive = instances.length > 0 && instances.every((chart) => chart.el && slot.contains(chart.el));
  if (alive && next === signature) return;

  releaseCharts();
  signature = next;
  if (!model) {
    slot.innerHTML = '';
    return;
  }

  const people = model.byAssignee?.points || [];
  const states = model.byState?.points || [];
  const blocks = model.impediments || {};
  const projects = model.pendingByProject?.points || [];
  const zeros = people.filter((point) => point.empty).length;
  const statusPoints = statuses.length
    ? statuses
    : states.map((point, index) => ({ label: point.label, count: point.count, tone: (index % 7) + 1 }));
  const blockSlices = [];
  if (blocks.impeded > 0) blockSlices.push({ label: 'Impedidas', count: blocks.impeded, tone: 'impeded' });
  if (blocks.clear > 0) blockSlices.push({ label: 'Em outras colunas do quadro', count: blocks.clear, tone: 'clear' });
  if (blocks.unknown > 0) blockSlices.push({ label: 'Fora do quadro do time', count: blocks.unknown, tone: 'unknown' });
  const blockColors = { impeded: IMPEDED, clear: CLEAR, unknown: UNKNOWN };
  const assigneeNote = [
    'Quantidade de Issues atribuídas a cada pessoa. Não é avaliação de produtividade.',
    model.byAssignee?.rosterExplanation,
  ].filter(Boolean).join(' ');
  const projectNote = projects.length === 8
    ? `${model.pendingByProject?.hint || 'Pendentes no recorte.'} Mostra os oito projetos com mais pendentes.`
    : (model.pendingByProject?.hint || 'Pendentes no recorte.');

  slot.innerHTML = `<section class="section overview-chart-grid" aria-label="Gráficos do recorte">
    ${card(
      'Issues por usuário',
      `${metric(model.byAssignee?.total || 0, 'Issues')}${zeros ? metric(zeros, zeros === 1 ? 'pessoa sem Issue' : 'pessoas sem Issue') : ''}`,
      plot('chart-assignee', people, fallbackList(people, (point) => `${formatNumber(point.count)} Issues`)),
      assigneeNote,
    )}
    ${statusCard(statusPoints, { interactive: !statuses.length, label: statuses.length ? 'itens nos indicadores' : 'Issues' })}
    ${card(
      'Issues impedidas',
      `${metric(blocks.impeded, 'na coluna Bloqueado')}${metric(blocks.clear, 'em outras colunas')}<p><strong>${escapeHtml(percentLabel(blocks.percent))}</strong><span>de impedimentos</span></p>`,
      plot('chart-blocked', blockSlices, fallbackList(blockSlices, (point) => formatNumber(point.count))),
      blocks.explanation || '',
    )}
    ${card(
      'Pendentes por projeto',
      metric(projects.reduce((sum, point) => sum + point.count, 0), projects.length === 8 ? 'pendentes nos oito' : 'pendentes'),
      plot('chart-project', projects, fallbackList(projects, (point) => `${formatNumber(point.count)} pendentes`)),
      projectNote,
    )}
  </section>`;

  if (!statuses.length) {
    slot.querySelectorAll('.chart-status button[data-status-index]').forEach((button) => {
      button.addEventListener('click', () => {
        const point = states[Number(button.dataset.statusIndex)];
        if (!point || point.label === 'Não informado') return;
        onSelect({ state: point.label, type: 'Issue', indicator: '', azureCategory: '' });
      });
    });
  }

  if (!window.ApexCharts) return;

  if (people.length) {
    mount('chart-assignee', barOptions(
      people,
      assigneeColor,
      'Issues',
      (point) => (point.empty
        ? '0 Issues. Nenhuma Issue atribuída.'
        : `${formatNumber(point.count)} Issues${point.unassigned ? ' sem responsável' : ''}`),
      (point) => onSelect({
        assignee: point.key,
        type: 'Issue',
        indicator: '',
        azureCategory: '',
      }),
    ));
  }
  if (blockSlices.length) {
    mount('chart-blocked', donutOptions(
      blockSlices,
      blockSlices.map((point) => blockColors[point.tone]),
      (point) => {
        const source = blocks.source ? ` Origem: ${blocks.source}.` : '';
        return `${formatNumber(point.count)} Issues. ${blocks.explanation || ''}${source}`;
      },
      (point) => {
        if (point.tone !== 'impeded') return;
        onSelect({
          type: 'Issue',
          indicator: 'impeded',
          state: '',
          assignee: '',
          azureCategory: '',
        });
      },
    ));
  }
  if (projects.length) {
    mount('chart-project', barOptions(
      projects,
      () => PROJECT,
      'Pendentes',
      (point) => `${formatNumber(point.count)} pendentes`,
      (point) => onSelect({
        project: point.label,
        indicator: 'pending',
        azureCategory: '',
      }),
    ));
  }
}
