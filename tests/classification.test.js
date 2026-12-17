const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { classifyByCategory, compareStates } = require('../src/domain/workItemClassification');

describe('classificação pela categoria oficial', () => {
  test('conta Proposed, InProgress e Resolved como abertas', () => {
    assert.equal(classifyByCategory('Proposed'), 'open');
    assert.equal(classifyByCategory('InProgress'), 'open');
    assert.equal(classifyByCategory('Resolved'), 'open');
  });

  test('separa Completed e Removed', () => {
    assert.equal(classifyByCategory('Completed'), 'completed');
    assert.equal(classifyByCategory('Removed'), 'removed');
  });

  test('não adivinha a categoria a partir do nome do status', () => {
    assert.equal(classifyByCategory(null), 'unknown');
    assert.equal(classifyByCategory(''), 'unknown');
    assert.equal(classifyByCategory('Done'), 'unknown');
    assert.equal(classifyByCategory('Closed'), 'unknown');
  });

  test('ordena as colunas pela categoria oficial e depois pelo nome', () => {
    const categories = new Map([
      ['Closed', 'Completed'],
      ['Active', 'InProgress'],
      ['New', 'Proposed'],
      ['Em homologação', null],
    ]);
    const states = ['Closed', 'Em homologação', 'New', 'Active'];
    states.sort((left, right) => compareStates(left, right, categories));
    assert.deepEqual(states, ['New', 'Active', 'Closed', 'Em homologação']);
  });
});
