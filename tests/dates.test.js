const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { toDateKey, isIsoDate, TIME_ZONE } = require('../src/domain/dates');

describe('datas em America/Fortaleza', () => {
  test('usa o fuso da organização', () => {
    assert.equal(TIME_ZONE, 'America/Fortaleza');
  });

  test('converte o instante UTC para a data local', () => {
    assert.equal(toDateKey('2026-01-01T02:30:00Z'), '2025-12-31');
    assert.equal(toDateKey('2026-01-01T03:00:00Z'), '2026-01-01');
  });

  test('rejeita datas inexistentes', () => {
    assert.equal(isIsoDate('2026-02-31'), false);
    assert.equal(isIsoDate('2026-12-10'), true);
    assert.equal(isIsoDate('10/12/2026'), false);
  });
});
