const OFFICIAL_CATEGORIES = ['Proposed', 'InProgress', 'Resolved', 'Completed', 'Removed'];

const OPEN_CATEGORIES = new Set(['Proposed', 'InProgress', 'Resolved']);

function classifyByCategory(category) {
  if (category === 'Completed') return 'completed';
  if (category === 'Removed') return 'removed';
  if (OPEN_CATEGORIES.has(category)) return 'open';
  return 'unknown';
}

function categoryRank(category) {
  const index = OFFICIAL_CATEGORIES.indexOf(category);
  return index === -1 ? OFFICIAL_CATEGORIES.length : index;
}

function compareStates(left, right, categories = new Map()) {
  const leftRank = categoryRank(categories.get(left));
  const rightRank = categoryRank(categories.get(right));
  if (leftRank !== rightRank) return leftRank - rightRank;
  return String(left || '').localeCompare(String(right || ''), 'pt-BR', { sensitivity: 'base' });
}

function stateKey(type, state) {
  return `${type}\0${state}`;
}

module.exports = {
  OFFICIAL_CATEGORIES,
  classifyByCategory,
  categoryRank,
  compareStates,
  stateKey,
};
