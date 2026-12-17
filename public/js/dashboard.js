import { api } from './api.js';
import { escapeHtml, formatNumber, showAlert } from './format.js';
import { categoryLabel, t } from './i18n.js';

const SERIES_COLORS = ['var(--progress)', 'var(--done)', 'var(--proposed)', 'var(--resolved)', 'var(--removed)'];

function seriesColor(index) {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

function bars(series) {
  if (!series.length) return '<p class="empty-note">Sem dados para este gráfico.</p>';
  const max = Math.max(...series.map((entry) => entry.count), 1);
  return `<div class="bars">${series.map((entry, index) => `
    <div class="bar-row">
      <span class="lbl">${escapeHtml(entry.label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(entry.count / max) * 100}%;background:${seriesColor(index)}"></span></span>
      <strong>${formatNumber(entry.count)}</strong>
    </div>`).join('')}</div>`;
}

function donut(series) {
  const total = series.reduce((sum, entry) => sum + entry.count, 0);
  if (!total) return '<p class="empty-note">Sem dados para este gráfico.</p>';
  let cursor = 0;
  const stops = series.filter((entry) => entry.count > 0).map((entry) => {
    const start = (cursor / total) * 100;
    cursor += entry.count;
    const end = (cursor / total) * 100;
    return `${seriesColor(series.indexOf(entry))} ${start}% ${end}%`;
  });
  const legend = series.map((entry, index) => `
    <li><span class="sw" style="background:${seriesColor(index)}"></span>${escapeHtml(entry.label)} <strong>${formatNumber(entry.count)}</strong></li>`).join('');
  return `
    <div class="donut-wrap">
      <div class="donut" style="background:conic-gradient(${stops.join(',')})" aria-hidden="true">
        <div><span><strong>${formatNumber(total)}</strong><small>itens</small></span></div>
      </div>
      <ul class="legend">${legend}</ul>
    </div>`;
}

function metricValue(metric) {
  if (!metric || metric.availability === 'no_items') return 'Sem itens';
  if (metric.availability === 'missing_field') return 'Indisponível';
  if (metric.availability === 'insufficient') return 'Sem dados suficientes';
  return formatNumber(metric.value);
}

function metric(label, value, note) {
  return `<article class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`;
}

export async function refreshDashboard() {
  const alert = document.getElementById('dashboard-alert');
  try {
    const { data } = await api('/api/dashboard');
    showAlert(
      alert,
      'info',
      data.syncedAt
        ? ''
        : 'Nenhuma sincronização foi realizada.',
    );

    const categories = data.categories || {};
    document.getElementById('dashboard-metrics').innerHTML = [
      ...['Proposed', 'InProgress', 'Resolved', 'Completed', 'Removed'].map((category) => metric(
        categoryLabel(category),
        metricValue(categories[category]),
        categoryLabel(category),
      )),
      metric(
        'Pendentes',
        metricValue(data.pending),
        data.pending?.explanation || data.pendingDefinition || t('pendingSum'),
      ),
    ].join('');

    const removedNote = data.totals.removed
      ? `<p class="hint">${escapeHtml(t('removedChart', { count: formatNumber(data.totals.removed) }))}</p>`
      : '';
    const unknownNote = data.totals.unknown
      ? `<p class="hint">${formatNumber(data.totals.unknown)} itens ficaram sem categoria oficial e não entram nessas contagens.</p>`
      : '';

    document.getElementById('dashboard-charts').innerHTML = `
      <section class="section charts">
        <article class="chart-card">
          <h4>Por status</h4>
          ${donut(data.byState)}
          ${removedNote}
          ${unknownNote}
        </article>
        <article class="chart-card">
          <h4>Por projeto</h4>
          ${bars(data.byProject)}
        </article>
        <article class="chart-card chart-span">
          <h4>Por tipo</h4>
          ${bars(data.byType)}
        </article>
      </section>
    `;
  } catch (error) {
    showAlert(alert, 'danger', error.message);
  }
}
