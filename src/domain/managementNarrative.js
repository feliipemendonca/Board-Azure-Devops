const { text } = require('../i18n');
const { RULES, crossesThreshold } = require('./managementRules');

function countText(count, singular, plural) {
  if (count === 1) return singular;
  return plural.replaceAll('{n}', String(count));
}

function interpretProject(project) {
  if (project.empty) return ['Sem itens no projeto.'];
  const lines = [];
  const stale = project.stale;
  const unassigned = project.unassigned;
  const overdue = project.overdue;

  if (stale?.availability === 'available' && stale.value > 0) {
    lines.push(`Existem atividades sem atualização há mais de ${RULES.staleDays} dias. Verifique se continuam em andamento ou se precisam de uma nova definição.`);
  }
  if (unassigned?.availability === 'available' && unassigned.value > 0) {
    lines.push(countText(
      unassigned.value,
      '1 atividade pendente está sem responsável. É necessário verificar a distribuição das responsabilidades.',
      '{n} atividades pendentes estão sem responsável. É necessário verificar a distribuição das responsabilidades.',
    ));
  }
  if (overdue?.availability === 'missing_field') {
    lines.push('O prazo não veio nesta sincronização. Atraso fica indisponível e não é zero.');
  } else if (overdue?.availability === 'insufficient') {
    lines.push(text('scheduleEmpty'));
  } else if (overdue?.availability === 'available' && overdue.value > 0) {
    lines.push(countText(
      overdue.value,
      '1 atividade pendente está com prazo vencido. Confira se a data ainda vale ou se a atividade precisa de uma nova definição.',
      '{n} atividades pendentes estão com prazo vencido. Confira se a data ainda vale ou se a atividade precisa de uma nova definição.',
    ));
  }
  if (!lines.length) {
    lines.push('Nenhum limiar de atenção foi atingido neste recorte.');
  }
  return lines;
}

function buildNarratives({
  indicators = {},
  attention = {},
  outside = {},
  closedAvailability = 'no_items',
  completedWithDate = null,
  hasItems = false,
}) {
  const narratives = [];
  const pending = indicators.pending?.availability === 'available' ? indicators.pending.value : 0;

  function add(entry) {
    narratives.push(entry);
  }

  const unassigned = indicators.unassigned;
  if (unassigned?.availability === 'available'
    && crossesThreshold(unassigned.value, pending, RULES.attention.unassigned)) {
    add({
      id: 'unassigned',
      attention: true,
      indicator: 'unassigned',
      text: countText(
        unassigned.value,
        '1 atividade pendente está sem responsável. É necessário verificar a distribuição das responsabilidades.',
        '{n} atividades pendentes estão sem responsável. É necessário verificar a distribuição das responsabilidades.',
      ),
    });
  }

  const stale = indicators.stale;
  if (stale?.availability === 'available' && crossesThreshold(stale.value, pending, RULES.attention.stale)) {
    add({
      id: 'stale',
      attention: true,
      indicator: 'stale',
      text: countText(
        stale.value,
        `1 atividade está sem movimentação há pelo menos ${RULES.staleDays} dias. Avalie se ainda está em execução.`,
        `{n} atividades estão sem movimentação há pelo menos ${RULES.staleDays} dias. Avalie se ainda estão em execução.`,
      ),
    });
  }

  const overdue = indicators.overdue;
  if (overdue?.availability === 'available' && overdue.value >= RULES.critical.overdueMin && overdue.value > 0) {
    add({
      id: 'overdue',
      attention: true,
      indicator: 'overdue',
      text: countText(
        overdue.value,
        '1 atividade pendente está com prazo vencido. Confira se a data ainda vale ou se a atividade precisa de uma nova definição.',
        '{n} atividades pendentes estão com prazo vencido. Confira se a data ainda vale ou se a atividade precisa de uma nova definição.',
      ),
    });
  }

  const bugs = indicators.bugs;
  if (bugs?.availability === 'available' && crossesThreshold(bugs.value, pending, RULES.attention.bugs)) {
    add({
      id: 'bugs',
      attention: true,
      indicator: 'bugs',
      text: countText(
        bugs.value,
        '1 bug pendente pede verificação. Issue não entra nesta conta.',
        '{n} bugs pendentes pedem verificação. Issue não entra nesta conta.',
      ),
    });
  }

  const blocked = indicators.blocked;
  if (blocked?.availability === 'available' && crossesThreshold(blocked.value, pending, RULES.attention.blocked)) {
    add({
      id: 'blocked',
      attention: true,
      indicator: 'blocked',
      text: countText(
        blocked.value,
        '1 atividade pendente está com o campo de bloqueio afirmativo. Falta de movimentação não entra aqui.',
        '{n} atividades pendentes estão com o campo de bloqueio afirmativo. Falta de movimentação não entra aqui.',
      ),
    });
  }

  const concentrated = attention.concentration?.items || [];
  if (concentrated.length) {
    const names = concentrated.map((item) => item.name);
    const listed = names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
    add({
      id: 'concentration',
      attention: true,
      indicator: 'pending',
      project: names.length === 1 ? names[0] : '',
      text: `As pendências estão concentradas em ${listed}. Isso não classifica o projeto como crítico. Vale acompanhar a distribuição.`,
    });
  }

  if (outside?.availability === 'available' && outside.value > 0) {
    add({
      id: 'outside',
      attention: false,
      indicator: '',
      text: text('outsideNarrative'),
    });
  }

  if (overdue?.availability === 'missing_field' || overdue?.availability === 'insufficient') {
    add({
      id: 'schedule-missing',
      attention: false,
      indicator: '',
      text: overdue.availability === 'insufficient'
        ? text('scheduleEmpty')
        : 'O prazo não veio nesta sincronização. Atraso fica indisponível e não é zero.',
    });
  }

  if (hasItems) {
    const pendingText = indicators.pending?.availability === 'available'
      ? countText(
        indicators.pending.value,
        '1 atividade está pendente agora.',
        '{n} atividades estão pendentes agora.',
      )
      : 'O recorte não tem atividades pendentes para ler.';
    let closedText = 'A sincronização não guarda o estoque passado, então não dá para afirmar se o trabalho está acumulando ao longo das semanas.';
    if (closedAvailability === 'missing_field') {
      closedText = text('closedDatePeriodUnknown');
    } else if (closedAvailability === 'available' && completedWithDate != null) {
      closedText = countText(
        completedWithDate,
        '1 atividade concluída tem data de conclusão. A sincronização não guarda o estoque passado, então isso não mostra acumulação ao longo das semanas.',
        '{n} atividades concluídas têm data de conclusão. A sincronização não guarda o estoque passado, então isso não mostra acumulação ao longo das semanas.',
      );
    }
    add({
      id: 'snapshot',
      attention: false,
      indicator: '',
      text: `${pendingText} ${closedText}`,
    });
  }

  return narratives;
}

module.exports = {
  buildNarratives,
  interpretProject,
};
