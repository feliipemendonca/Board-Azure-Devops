const { toDateKey } = require('./dates');
const { categoryLabel, text } = require('../i18n');
const { UNASSIGNED_KEY } = require('./workItemMapper');

const CATEGORY_ORDER = ['Proposed', 'InProgress', 'Resolved', 'Completed', 'Removed'];
const PENDING_CATEGORIES = ['Proposed', 'InProgress', 'Resolved'];

const CATEGORY_LABELS = {
  Proposed: categoryLabel('Proposed'),
  InProgress: categoryLabel('InProgress'),
  Resolved: categoryLabel('Resolved'),
  Completed: categoryLabel('Completed'),
  Removed: categoryLabel('Removed'),
};

const RULES = {
  pendingCategories: PENDING_CATEGORIES,
  pendingDefinition: text('pendingDefinition'),
  staleDays: 14,
  upcomingDays: 14,
  recentActivityDays: 7,
  attention: {
    unassigned: { minCount: 3, minPercent: 25 },
    stale: { minCount: 3, minPercent: 25 },
    bugs: { minCount: 2 },
    blocked: { minCount: 1 },
  },
  critical: { overdueMin: 1 },
  concentration: { minPending: 10, minPercent: 40 },
  completionRatioNote: text('completionRatioNote'),
};

const INDICATOR_NAMES = ['pending', 'unassigned', 'stale', 'overdue', 'upcoming', 'bugs', 'blocked', 'impeded'];

const EMPTY_COVERAGE = {
  dueDate: false,
  targetDate: false,
  closedDate: false,
  blocked: false,
};

function indicator(availability, value, extra = {}) {
  const available = availability === 'available';
  return {
    availability,
    value: available ? value : null,
    percent: available ? (extra.percent ?? null) : null,
    explanation: extra.explanation ?? null,
  };
}

function percentOf(count, total) {
  if (!total) return null;
  return Math.round((count / total) * 1000) / 10;
}

function shiftDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daySpan(fromKey, toKey) {
  const from = Date.parse(`${fromKey}T00:00:00Z`);
  const to = Date.parse(`${toKey}T00:00:00Z`);
  return Math.round((to - from) / 86400000);
}

function coverageFor(fieldCoverage, project) {
  return fieldCoverage?.[project] || EMPTY_COVERAGE;
}

function scheduleOf(item, fieldCoverage) {
  const coverage = coverageFor(fieldCoverage, item.project);
  if (!coverage.dueDate && !coverage.targetDate) {
    return { availability: 'missing_field', date: null };
  }
  if (coverage.dueDate && item.dueDate) {
    return { availability: 'available', date: toDateKey(item.dueDate) };
  }
  if (coverage.targetDate && item.targetDate) {
    return { availability: 'available', date: toDateKey(item.targetDate) };
  }
  return { availability: 'available', date: null };
}

// Bloqueio vem do quadro: o item está na coluna Bloqueado do quadro do time
// (context.placement, de boardPlacement). O processo da organização não tem
// campo de bloqueio; o estado das Issues é só To Do, Doing ou Done.
function inBlockedColumn(placement) {
  return placement?.standard === 'blocked';
}

// Escopo dos indicadores: o quadro do time (colunas padrão). Num projeto que tem
// quadro do time, Epics e Features (quadros de portfólio) e itens sem quadro ficam
// fora; Task nunca entra. Projeto sem quadro do time usa a categoria do estado.
function teamColumnOf(placement) {
  return placement?.standardBoard && placement.standard ? placement.standard : null;
}

function signalsFor(item, context) {
  const offTeamBoard = Boolean(context.teamBoard) && !context.placement?.standardBoard;
  if (item.type === 'Task' || offTeamBoard) {
    return {
      counted: false,
      category: null,
      pending: false,
      unassigned: false,
      stale: false,
      overdue: false,
      upcoming: false,
      bug: false,
      blocked: false,
      impeded: false,
      scheduleAvailability: 'available',
      blockedField: false,
      changedKey: toDateKey(item.changedDate),
      age: null,
      scheduleDate: null,
    };
  }
  const category = CATEGORY_ORDER.includes(item.azureStateCategory) ? item.azureStateCategory : null;
  const column = teamColumnOf(context.placement);
  const pending = column ? column !== 'done' : PENDING_CATEGORIES.includes(category);
  const schedule = scheduleOf(item, context.fieldCoverage);
  const changedKey = toDateKey(item.changedDate);
  const age = changedKey ? daySpan(changedKey, context.today) : null;
  const coverage = coverageFor(context.fieldCoverage, item.project);
  const upcomingLimit = shiftDateKey(context.today, RULES.upcomingDays);
  let timing = 'none';
  if (pending && schedule.availability === 'available' && schedule.date) {
    if (schedule.date < context.today) timing = 'overdue';
    else if (schedule.date <= upcomingLimit) timing = 'upcoming';
  }

  return {
    counted: true,
    category,
    pending,
    unassigned: pending && item.assigneeKey === UNASSIGNED_KEY,
    stale: pending && age !== null && age >= RULES.staleDays,
    overdue: timing === 'overdue',
    upcoming: timing === 'upcoming',
    bug: pending && item.type === 'Bug',
    blocked: pending && inBlockedColumn(context.placement),
    impeded: item.type === 'Issue' && inBlockedColumn(context.placement),
    scheduleAvailability: pending ? schedule.availability : 'available',
    blockedField: Boolean(context.placement?.standardBoard),
    changedKey,
    age,
    scheduleDate: schedule.date,
  };
}

function matchesIndicator(signal, name) {
  if (name === 'pending') return signal.pending;
  if (name === 'unassigned') return signal.unassigned;
  if (name === 'stale') return signal.stale;
  if (name === 'overdue') return signal.overdue;
  if (name === 'upcoming') return signal.upcoming;
  if (name === 'bugs') return signal.bug;
  if (name === 'blocked') return signal.blocked;
  if (name === 'impeded') return signal.impeded;
  return false;
}

function crossesThreshold(count, pending, rule) {
  if (count < rule.minCount) return false;
  if (rule.minPercent == null) return true;
  if (!pending) return false;
  return (count / pending) * 100 >= rule.minPercent;
}

module.exports = {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  EMPTY_COVERAGE,
  INDICATOR_NAMES,
  PENDING_CATEGORIES,
  RULES,
  coverageFor,
  crossesThreshold,
  daySpan,
  indicator,
  matchesIndicator,
  percentOf,
  shiftDateKey,
  signalsFor,
};
